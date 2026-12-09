import { NextRequest, NextResponse } from "next/server";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorBody, errorStatus, errorCode } from "@/lib/security/http-errors";
import {
  PersonnaliteOverrideSchema,
  ecrirePersonnaliteUtilisateur,
  fusionnerPersonnalite,
  lirePersonnaliteUtilisateur,
} from "@/lib/domain/conversations/personnalite";

/**
 * Personnalité de gen3 — vue et personnalisation PAR UTILISATEUR.
 *
 * GET  /api/settings/personnalite → { personnalite: effective, personnalisee }
 *      `personnalite` est la personnalité EFFECTIVE (défaut fusionné avec
 *      l'override de l'utilisateur) ; `personnalisee` dit si l'utilisateur a
 *      au moins un réglage propre (l'UI distingue « par défaut » du custom).
 * PUT  /api/settings/personnalite → état personnalisé VALIDÉ (schéma strict :
 *      toute clé inconnue ou valeur hors bornes est rejetée 400). Le corps
 *      définit l'état personnalisé COMPLET de l'utilisateur : un champ absent
 *      REVIENT au défaut (et un objet vide `{}` réinitialise tout). Stocké
 *      isolément dans Firestore `userSettings/{uid}` (champ `personnalite`).
 *
 * La personnalité PAR DÉFAUT (Personnalité Gen3 : honnêteté, pragmatisme,
 * clarté, énergie calme) s'applique à tout utilisateur sans réglage. Les
 * règles de plateforme (honnêteté anti-hallucination, formats, médias réels)
 * ne sont PAS personnalisables — l'API ne les expose même pas.
 */

export const runtime = "nodejs";

/** Réponse GET/PUT : personnalité effective + indicateur de personnalisation. */
interface ReponsePersonnalite {
  personnalite: {
    nomAssistant: string;
    ton: string;
    longueur: string;
    emoji: boolean;
    surnomUtilisateur?: string;
    instructionsPersonnalisees?: string;
  };
  personnalisee: boolean;
}

async function reponseEffective(uid: string): Promise<ReponsePersonnalite> {
  const effective = await lirePersonnaliteUtilisateur(uid);
  const parDefaut = fusionnerPersonnalite(null);
  const personnalisee =
    effective.nomAssistant !== parDefaut.nomAssistant ||
    effective.ton !== parDefaut.ton ||
    effective.longueur !== parDefaut.longueur ||
    effective.emoji !== parDefaut.emoji ||
    Boolean(effective.surnomUtilisateur) ||
    Boolean(effective.instructionsPersonnalisees);
  return { personnalite: effective, personnalisee };
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    return NextResponse.json(await reponseEffective(user.uid));
  } catch (error) {
    return NextResponse.json(errorBody(error), { status: errorStatus(error), headers: { "x-gen3ia-error-code": errorCode(error) } });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const parse = PersonnaliteOverrideSchema.safeParse(await request.json().catch(() => null));
    if (!parse.success) {
      return NextResponse.json(
        { error: { code: "personnalite-invalide", message: `réglages invalides : ${parse.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` } },
        { status: 400 },
      );
    }
    await ecrirePersonnaliteUtilisateur(user.uid, parse.data);
    return NextResponse.json(await reponseEffective(user.uid));
  } catch (error) {
    return NextResponse.json(errorBody(error), { status: errorStatus(error), headers: { "x-gen3ia-error-code": errorCode(error) } });
  }
}
