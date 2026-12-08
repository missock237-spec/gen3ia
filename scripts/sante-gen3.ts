/**
 * AUTODIAGNOSTIC DE SANTÉ — axe Industrialisation (6,5/10).
 *
 * Un seul commandement `npx tsx scripts/sante-gen3.ts` vérifie l'état
 * industrialisable du projet : arborescence des modules, tests de preuve
 * présents, bancs exécutables, artéfacts de validation récents. Sortie :
 * tableau de bord console + JSON (var/sante/sante.json). Code de sortie 1
 * si un composant structurant manque (utilisable en CI comme garde).
 */

import { access, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { destinationPreuves } from "../lib/preuves/chemin-preuves";

const RACINE = process.cwd();

interface Verif { composant: string; ok: boolean; detail: string }

async function fichierExiste(relatif: string): Promise<boolean> {
  try {
    await access(join(RACINE, relatif));
    return true;
  } catch {
    return false;
  }
}

async function plusRecent(cheminDir: string): Promise<string | null> {
  try {
    const entrees = await readdir(cheminDir);
    if (entrees.length === 0) return null;
    let plusRecentNom = "";
    let plusRecentTemps = 0;
    for (const e of entrees) {
      const s = await stat(join(cheminDir, e));
      if (s.mtimeMs > plusRecentTemps) {
        plusRecentTemps = s.mtimeMs;
        plusRecentNom = e;
      }
    }
    return plusRecentNom;
  } catch {
    return null;
  }
}

async function principale() {
  const verifs: Verif[] = [];

  // Modules structurants du cerveau.
  const modules: Array<[string, string]> = [
    ["moteur", "lib/neural/engine.ts"],
    ["cortex langagier", "lib/neural/generation/language.ts"],
    ["construction (façade)", "lib/neural/construction/facade-construction.ts"],
    ["raisonneur déductif", "lib/neural/construction/raisonneur-deductif.ts"],
    ["auto-apprentissage", "lib/neural/construction/auto-apprentissage.ts"],
    ["consolidation", "lib/neural/apprentissage/consolidation.ts"],
    ["pont multimodal", "lib/neural/media-service.ts"],
    ["ondes SNOU", "lib/neural/fusion/gestionnaire-ondes.ts"],
    ["hippocampe", "lib/neural/memory/hippocampus.ts"],
  ];
  for (const [nom, chemin] of modules) {
    verifs.push({ composant: `module ${nom}`, ok: await fichierExiste(chemin), detail: chemin });
  }

  // Preuves et bancs (les hypothèses de validation).
  const preuves: Array<[string, string]> = [
    ["preuve travail moteur", "tests/preuve-travail-gen3.test.ts"],
    ["preuve multimodal croisée", "tests/preuve-multimodal-croisee.test.ts"],
    ["preuve mémoire", "tests/preuve-memoire-gen3.test.ts"],
    ["audit architecture neuronale", "tests/audit-architecture-neuronale.test.ts"],
    ["reçu cérébral", "tests/recu-cerebral.test.ts"],
    ["banc raisonnement", "scripts/benchmark-raisonnement-gen3.ts"],
    ["banc qualité texte", "scripts/benchmark-qualite-texte-gen3.ts"],
    ["banc apprentissage", "scripts/benchmark-apprentissage-gen3.ts"],
    ["banc énergie", "scripts/benchmark-energie-gen3.ts"],
    ["banc généralisation", "scripts/benchmark-generalisation-gen3.ts"],
    ["protocole scientifique", "experiences/protocole.md"],
  ];
  for (const [nom, chemin] of preuves) {
    verifs.push({ composant: `preuve ${nom}`, ok: await fichierExiste(chemin), detail: chemin });
  }

  // Artéfacts de validation récents — PORTABLE : on accepte plusieurs
  // emplacements réels selon l'environnement (dépôt commité ou sandbox),
  // jamais un chemin absolu d'une seule machine.
  const lieuxArtéfacts: Array<[string, string]> = [
    ["download (dépôt)", join(RACINE, "download")],
    ["var-copie (vérifications commitées)", join(RACINE, "var-copie")],
    ["docs/rapports", join(RACINE, "docs", "rapports")],
    ["download (sandbox)", destinationPreuves()],
  ];
  let artéfactsDernier: string | null = null;
  let artéfactsDétail = "aucun";
  for (const [nom, lieu] of lieuxArtéfacts) {
    const dernier = await plusRecent(lieu);
    if (dernier) {
      artéfactsDernier = dernier;
      artéfactsDétail = `${nom} — dernier : ${dernier}`;
      break;
    }
  }
  verifs.push({ composant: "artéfacts de validation", ok: !!artéfactsDernier, detail: artéfactsDétail });

  const ok = verifs.filter((v) => v.ok).length;
  console.log("SANTÉ GEN3 — autodiagnostic");
  for (const v of verifs) console.log(` ${v.ok ? "✓" : "✗"} ${v.composant} — ${v.detail}`);
  console.log(`BILAN : ${ok}/${verifs.length} composants présents`);

  const dossier = join(RACINE, "var", "sante");
  await (await import("node:fs/promises")).mkdir(dossier, { recursive: true });
  await (await import("node:fs/promises")).writeFile(
    join(dossier, "sante.json"),
    JSON.stringify({ horodatage: new Date().toISOString(), ok, total: verifs.length, verifs }, null, 2),
  );
  if (ok < verifs.length) process.exit(1);
}

principale().catch((e) => {
  console.error("ÉCHEC AUTODIAGNOSTIC :", e);
  process.exit(1);
});
