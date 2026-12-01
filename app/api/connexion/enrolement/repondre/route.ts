import { NextResponse } from "next/server";
import { z } from "zod";

import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { dechiffrerRegle } from "@/lib/connexion-cognitive/regle";
import { genererScene } from "@/lib/connexion-cognitive/moteur-scene";
import { selectionnerObjets } from "@/lib/connexion-cognitive/selection";
import { storeConnexionCognitive } from "@/lib/connexion-cognitive/store";

/**
 * CONNEXION COGNITIVE — ENRÔLEMENT, ÉTAPE 3 : réponse à une scène d'entraînement.
 *
 * POST /api/connexion/enrolement/repondre { enrolementId, index, clics }
 *
 * Le serveur résout la scène EN MIROIR (même graine) et vérifie la
 * séquence (clic leurre ignoré si la scène portait le signal LPN) et
 * la durée d'appui. Chaque scène réussie enregistre la durée d'appui :
 * 3 à 5 scènes calibreront la MARGE DE TOLÉRANCE NATURELLE de
 * l'utilisateur (Phase 1 — ancrage mémoire procédurale).
 */

const schemaClic = z.object({
  objetId: z.number().int().min(0).max(6),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  tMs: z.number().min(0).max(120_000),
  dureeAppuiMs: z.number().min(20).max(5000),
});

const schema = z.object({
  enrolementId: z.string().min(4),
  index: z.number().int().min(0).max(3),
  clics: z.array(schemaClic).min(2).max(4),
});

/** La scène 3 porte le signal LPN (cohérent avec /enrolement/scene). */
const INDEX_SCENE_LPN = 3;

export async function POST(request: Request): Promise<NextResponse> {
  const limite = await enforceRateLimit(`conn-cog-rep:${clientIp(request)}`, { limit: 60, windowMs: 600_000 });
  if (!limite.allowed) return NextResponse.json({ erreur: "trop de demandes" }, { status: 429 });
  try {
    const corps = schema.parse(await request.json());
    const store = storeConnexionCognitive();
    const enrolement = await store.enrolementParId(corps.enrolementId);
    if (!enrolement) return NextResponse.json({ erreur: "enrôlement introuvable ou expiré" }, { status: 404 });

    const regle = dechiffrerRegle(enrolement.regleChiffree, enrolement.id);
    const lpnActif = corps.index === INDEX_SCENE_LPN;
    const scene = genererScene(enrolement.grainesScenes[corps.index], { modeAdversaire: "convergence", lpnActif, rotationActive: false }, {
      criterePrincipal: regle.principal.attribut,
      sensCible: regle.principal.sens,
      solvable: (objets) => {
        const sel = selectionnerObjets(objets, regle);
        return sel !== null && sel.second !== sel.premier;
      },
    });
    const attendus = selectionnerObjets(scene.objets, regle);
    if (!attendus) return NextResponse.json({ erreur: "scène insolvable" }, { status: 500 });

    // Séquence : leure ignoré si LPN actif (le serveur sait où il est —
    // à l'enrôlement, la convention de BASE : après le premier clic).
    let clicsReels = [...corps.clics];
    if (lpnActif && clicsReels.length >= 3) {
      const iLeurre = enrolement.positionLeurre === "apres_premier" ? 1 : clicsReels.length - 2;
      clicsReels = clicsReels.filter((_, i) => i !== iLeurre);
    }
    const sequenceOk =
      clicsReels.length >= 2 && clicsReels[0].objetId === attendus.premier && clicsReels[1].objetId === attendus.second;

    if (!sequenceOk) {
      return NextResponse.json({ ok: false, motif: "séquence incorrecte — observez les attributs et rejouez la scène" }, { status: 200 });
    }

    // Calibration : durée d'appui du clic visé par le modificateur gestuel.
    const cible = regle.gestuel.objet === "premier" ? clicsReels[0] : clicsReels[1];
    const durees = [...enrolement.dureesAppuiMs, cible.dureeAppuiMs];
    const reussies = enrolement.reussies + 1;
    await store.enregistrerEnrolement({ ...enrolement, reussies, dureesAppuiMs: durees });

    return NextResponse.json({ ok: true, reussies, requis: 3, reste: Math.max(0, 4 - reussies) });
  } catch (err) {
    return NextResponse.json({ erreur: "réponse d'enrôlement invalide", detail: String(err) }, { status: 400 });
  }
}
