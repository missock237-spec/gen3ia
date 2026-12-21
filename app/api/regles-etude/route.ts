import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { requireUser } from "@/lib/security/authenticated-request";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { errorStatus } from "@/lib/security/http-errors";
import { getNeuralRuntime } from "@/lib/neural/runtime";
import type { RegleEtude } from "@/lib/gen3/science/regles-etude";

/**
 * API DES RÈGLES D'ÉTUDE (session 21 — demande propriétaire : apprendre des
 * règles d'étude DEPUIS L'INTERFACE WEB).
 *
 * GET  /api/regles-etude — le registre complet du compartiment sciences :
 *      lois du monde gen3 (réelles, vérifiées) + règles apprises des
 *      utilisateurs, avec leurs cas de vérification (audit honnête).
 *
 * POST /api/regles-etude — APPRENDRE une règle d'étude à gen3 : la règle est
 *      refusée si sa formule ne compile pas dans le compilateur sûr du Monde
 *      ou si UN SEUL cas de vérification échoue — jamais acceptée « sur
 *      parole ». Une règle acceptée est IMMÉDIATEMENT utilisable dans le chat
 *      (routage dynamique par mots + nombres) pour dériver des réponses.
 *
 * HONNÊTETÉ : le registre vit dans le process du runtime (règles persistantes
 * le temps du process — pas de base de données) ; la GET le dit.
 *
 * GARDE : utilisateur requis + rate limit par utilisateur — comme le chat.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SchemaVerification = z.object({
  entree: z.record(z.string(), z.number().finite()),
  attendu: z.number().finite(),
});

const SchemaRegle = z.object({
  id: z.string().min(2).max(60).regex(/^[a-z0-9-]+$/, "identifiant : lettres minuscules, chiffres et tirets"),
  nom: z.string().min(3).max(120),
  domaine: z.enum(["mecanique", "thermodynamique", "electricite", "mathematiques", "personnalisee"]).default("personnalisee"),
  entrees: z.array(z.string().min(1).max(20)).min(1).max(4),
  sortie: z.string().min(1).max(40),
  unite: z.string().min(1).max(20),
  formule: z.string().min(3).max(400),
  verifications: z.array(SchemaVerification).min(1).max(10),
});

/** Projection sérialisable d'une règle (la fonction évaluateur ne voyage pas). */
function projeter(r: RegleEtude) {
  return {
    id: r.id,
    nom: r.nom,
    domaine: r.domaine,
    entrees: r.entrees,
    sortie: r.sortie,
    unite: r.unite,
    formule: r.formule,
    source: r.source,
    verifications: r.verifications,
  };
}

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    const limite = await enforceRateLimit("regles-etude-get", { limit: 60, windowMs: 60_000 });
    if (!limite.allowed) {
      return NextResponse.json({ error: "Trop de consultations." }, { status: 429 });
    }
    const { compartiments } = getNeuralRuntime();
    const regles = compartiments.sciences.listerRegles();
    return NextResponse.json({
      regles: regles.map(projeter),
      total: regles.length,
      monde: regles.filter((r) => r.source === "monde-gen3").length,
      utilisateur: regles.filter((r) => r.source === "utilisateur").length,
      persistance: "process du runtime — les règles apprises vivent le temps du process",
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erreur inconnue." },
      { status: errorStatus(error, 500) },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const limite = await enforceRateLimit(`regles-etude-post:${user.uid}`, { limit: 20, windowMs: 60_000 });
    if (!limite.allowed) {
      return NextResponse.json(
        { error: "Trop de requêtes rapprochées. Réessayez dans quelques instants." },
        { status: 429, headers: { "retry-after": String(Math.ceil((limite.retryAfterMs ?? 60_000) / 1000)) } },
      );
    }
    const corps = SchemaRegle.safeParse(await request.json());
    if (!corps.success) {
      return NextResponse.json(
        { error: "Corps invalide : { id, nom, domaine?, entrees, sortie, unite, formule, verifications[{entree, attendu}] }.", issues: corps.error.flatten() },
        { status: 400 },
      );
    }
    const { compartiments } = getNeuralRuntime();
    const resultat = compartiments.sciences.apprendreRegle(corps.data);
    return NextResponse.json({
      ...resultat,
      // Immédiatement utilisable : la règle acceptée est déjà dans le registre
      // consulté par le chat (routage dynamique mots + nombres).
      utilisable: resultat.acceptee,
      registre: compartiments.sciences.listerRegles().length,
    }, { status: resultat.acceptee ? 201 : 422 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erreur inconnue." },
      { status: errorStatus(error, 500) },
    );
  }
}
