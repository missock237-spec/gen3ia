import { NextRequest, NextResponse } from "next/server";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorStatus } from "@/lib/security/http-errors";

import { getNeuralRuntime } from "@/lib/neural/runtime";
import { getDernierJob } from "@/lib/neural/training/job";
import type { EffecteurCortexV2 } from "@/lib/neural/core/v2/effecteur-cortex";

/** Bloc télémétrie Cortex v2 (données réelles) pour la réponse API. */
function etatCortexV2PourApi(cortexV2: EffecteurCortexV2) {
  const etat = cortexV2.etatPourApi();
  return {
    ...etat,
    neuronesTotaux:
      etat.cortex.colonnes + etat.champ.taille + 100,
  };
}

/**
 * ÉTAT DU SYSTÈME NEURONAL GEN3 — instantané complet, données 100 % réelles :
 * configuration du cerveau, statistiques synaptiques, santé du noyau,
 * pools résonants enregistrés, catalogue du Tool OS, historique
 * d'entraînement et dernier job d'entraînement.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);

    const runtime = getNeuralRuntime();
    const stats = runtime.reseau.getStats();

    return NextResponse.json({
      moteurNeuralActif: true,
      modele: "gen3-snn-v1",
      architecture: "gen3-cortex-v2",
      creeLe: runtime.creeLe,
      cerveau: {
        nbNeurones: stats.nbNeurones,
        nbSynapses: stats.nbSynapses,
        poids: {
          moyen: stats.poidsMoyen,
          min: stats.poidsMin,
          max: stats.poidsMax,
        },
      },
      cortexV2: runtime.cortexV2 ? etatCortexV2PourApi(runtime.cortexV2) : null,
      // ÉTAPE B — superviseur central BRANCHÉ (session 16) : la boucle
      // cognitive tourne à chaque échange ; son historique borné est exposé.
      superviseur: {
        toursMemorises: runtime.superviseur.hippocampus.getHistory().length,
        dernierTour: (() => {
          const tour = runtime.superviseur.hippocampus.getHistory().at(-1);
          return tour ? { utilisateur: tour.user.slice(0, 120), reponse: tour.system.slice(0, 120) } : null;
        })(),
      },
      sante: { ...runtime.noyau.metriquesSante },
      horlogeVirtuelle: runtime.noyau.time,
      poolsSortie: Object.fromEntries(runtime.espace.outputPools),
      poolsEntree: Object.fromEntries(runtime.espace.inputPools),
      outils: Array.from(runtime.toolOs.registreOutils.entries()).map(
        ([nom, outil]) => ({
          nom,
          description: outil.description,
          utilisations: outil.utilisations,
          succesHistorique: outil.succesHistorique,
          // MÉTABOLISME DES EFFECTEURS : coût réel mesuré par outil (ms).
          coutCumulMs: outil.coutCumulMs,
          coutDernierMs: outil.coutDernierMs,
        }),
      ),
      competences: Array.from(
        runtime.moteurCompetences.catalogueSkills.entries(),
      ).map(([nom, meta]) => ({ nom, ...meta })),
      // COUCHE RPIA BRANCHÉE AU FLUX DU CHAT — état réel de la couche d'ondes
      // (1 nœud par neurone) : temps global d'interférence accumulé et taille.
      rpia: {
        taille: runtime.coucheRPIA.taille,
        pasTotaux: runtime.coucheRPIA.pasTotaux,
        noeuds: runtime.coucheRPIA.noeuds().length,
        brancheAuChat: true,
      },
      historiqueEntrainement: runtime.historiqueEntrainement,
      dernierJobEntrainement: getDernierJob(),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Erreur inconnue." },
      { status: errorStatus(error, 500) },
    );
  }
}
