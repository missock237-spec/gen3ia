import { NextResponse } from "next/server";
import { z } from "zod";

import { clientIp, enforceRateLimit } from "@/lib/security/rate-limit";
import { dechiffrerRegle } from "@/lib/connexion-cognitive/regle";
import { genererScene } from "@/lib/connexion-cognitive/moteur-scene";
import { selectionnerObjets } from "@/lib/connexion-cognitive/selection";
import { storeConnexionCognitive } from "@/lib/connexion-cognitive/store";

/**
 * CONNEXION COGNITIVE — ENRÔLEMENT, ÉTAPE 2 : scène d'entraînement.
 *
 * POST /api/connexion/enrolement/scene { enrolementId, index (0-3) }
 *
 * La scène est générée côté serveur avec la règle du compte (déjà
 * chiffrée — déchiffrée en mémoire le temps de la résolution) pour
 * GARANTIR sa solvabilité. La scène 3 (index 3) porte le signal LPN :
 * l'utilisateur apprend la convention du clic leurre (Phase 3).
 * Les réponses attendues ne quittent jamais le serveur.
 */

const schema = z.object({
  enrolementId: z.string().min(4),
  index: z.number().int().min(0).max(3),
});

/** La 4e scène d'entraînement enseigne le signal LPN (1 sur 4 ici, 1 sur 3 en production). */
export const INDEX_SCENE_LPN = 3;

export async function POST(request: Request): Promise<NextResponse> {
  const limite = await enforceRateLimit(`conn-cog-scene:${clientIp(request)}`, { limit: 30, windowMs: 600_000 });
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
    return NextResponse.json({ ok: true, scene, index: corps.index });
  } catch (err) {
    return NextResponse.json({ erreur: "scène d'entraînement indisponible", detail: String(err) }, { status: 400 });
  }
}
