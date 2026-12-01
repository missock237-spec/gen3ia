import { NextRequest, NextResponse } from "next/server";

import { requireUser } from "@/lib/security/authenticated-request";
import { errorStatus } from "@/lib/security/http-errors";

import { getGakae, executerCycleGakae } from "@/lib/autonomous";
import { mesurerRessources, LIMITE_RAM_MO } from "@/lib/autonomous/resources/controleur-ressources";
import { benchmarkerOndes } from "@/lib/autonomous/ondes/indexation-decouvertes";
import { CHEMIN_RAPPORTS } from "@/lib/autonomous/core/orchestrator";
import { readFile } from "node:fs/promises";

/**
 * SUPERVISION G-AKAE (Partie VIII) — état 100 % réel :
 * état du cœur, objectifs, lacunes, connaissances par catégorie,
 * expériences, ressources, historique des cycles (JSONL), benchmark ondes.
 * Contrôles POST : pause | reprise | arret | cycle | budget.
 */
export const dynamic = "force-dynamic";

const QUESTIONS_TEST_ONDES = [
  { question: "énergie de l'oscillateur amorti", domaineAttendu: "physique" },
  { question: "identité algébrique du carré", domaineAttendu: "mathematiques" },
  { question: "transfert analogique entre domaines", domaineAttendu: "langage" },
];

export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    const gakae = await getGakae();

    // Historique des cycles réels (JSONL — 20 derniers).
    const rapportsBruts = await readFile(CHEMIN_RAPPORTS, "utf8").catch(() => "");
    const cycles = rapportsBruts
      .split("\n")
      .filter(Boolean)
      .slice(-20)
      .map((ligne) => {
        try {
          return JSON.parse(ligne) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    // Benchmark ondes vs symbolique sur l'état actuel des connaissances.
    const connaissances = gakae.memoire.lister({ inclureRejetees: true });
    const benchOndes = benchmarkerOndes(connaissances, QUESTIONS_TEST_ONDES);

    const mesure = mesurerRessources();
    const exps = gakae.historiqueExperiences.lister();

    return NextResponse.json({
      coeur: gakae.orchestrateur.etatSupervision(),
      modules: gakae.modules.map((m) => ({ id: m.id, nom: m.nom })),
      connaissances: gakae.memoire.stats(),
      fileRestante: gakae.file.taille,
      fileSnapshot: gakae.file.snapshot().slice(0, 12),
      experiences: {
        total: exps.length,
        terminees: exps.filter((e) => e.statut === "terminee").length,
        verdicts: exps.map((e) => ({ id: e.id, protocole: e.protocole, graine: e.graine, conclusion: e.rapport?.conclusion ?? null, reproductible: e.rapport?.reproductible ?? false })),
      },
      ressources: {
        ramMo: mesure.ramUtiliseeMo,
        limiteMo: LIMITE_RAM_MO,
        ramProcente: mesure.ramProcente,
        charge1min: mesure.charge1min,
        gpu: mesure.gpuDisponible,
      },
      cycles,
      benchmarkOndes: benchOndes,
    });
  } catch (erreur) {
    return NextResponse.json({ erreur: errorStatus(erreur) }, { status: errorStatus(erreur) });
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireUser(request);
    const gakae = await getGakae();
    const body = (await request.json().catch(() => ({}))) as { action?: string; budgetMs?: number; memMo?: number; operations?: number };

    switch (body.action) {
      case "pause":
        gakae.orchestrateur.pause();
        return NextResponse.json({ ok: true, etat: gakae.orchestrateur.etatSupervision() });
      case "reprise":
        gakae.orchestrateur.reprise();
        return NextResponse.json({ ok: true, etat: gakae.orchestrateur.etatSupervision() });
      case "arret":
        gakae.orchestrateur.arreter();
        return NextResponse.json({ ok: true, etat: gakae.orchestrateur.etatSupervision() });
      case "budget":
        if (body.budgetMs && body.memMo && body.operations) {
          gakae.orchestrateur.definirBudget({ ms: body.budgetMs, memMo: body.memMo, operations: body.operations });
        }
        return NextResponse.json({ ok: true, etat: gakae.orchestrateur.etatSupervision() });
      case "cycle": {
        const rapport = await executerCycleGakae();
        return NextResponse.json({ ok: true, rapport, etat: gakae.orchestrateur.etatSupervision() });
      }
      default:
        return NextResponse.json({ erreur: "action inconnue (pause|reprise|arret|cycle|budget)" }, { status: 400 });
    }
  } catch (erreur) {
    return NextResponse.json({ erreur: errorStatus(erreur) }, { status: errorStatus(erreur) });
  }
}
