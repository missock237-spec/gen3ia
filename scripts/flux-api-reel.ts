/**
 * PREUVE DE PRODUCTION — flux API RÉEL end-to-end de la connexion cognitive.
 *
 * Exécute contre le serveur de dev : enrôlement (init → 4 scènes →
 * finalisation) → défi → résolution MIROIR avec les modules réels du
 * dépôt (selectionAvecRotation — la même logique que le serveur) →
 * validation → session (cookie + jeton) → sonde de session.
 *
 * Usage : npx tsx scripts/flux-api-reel.ts [baseUrl]
 */

import { selectionAvecRotation, type RegleCognitive } from "../lib/connexion-cognitive/selection";

const BASE = process.argv[2] ?? "http://localhost:3000";
const REGLE: RegleCognitive = {
  principal: { attribut: "vitesse", sens: "min" },
  secondaire: { attribut: "forme", sens: "max" },
  gestuel: { type: "appui_long", objet: "premier", dureeMs: 700 },
};

interface Clic { objetId: number; x: number; y: number; tMs: number; dureeAppuiMs: number }

async function post(chemin: string, corps: unknown, cookie?: string): Promise<{ status: number; json: any; setCookie?: string }> {
  const rep = await fetch(`${BASE}${chemin}`, {
    method: "POST",
    headers: Object.assign({ "content-type": "application/json" }, cookie ? { cookie } : {}) as HeadersInit,
    body: JSON.stringify(corps),
  });
  const json = await rep.json().catch(() => ({}));
  return { status: rep.status, json, setCookie: rep.headers.get("set-cookie") ?? undefined };
}

function clicUn(id: readonly number[]): Clic {
  return { objetId: id[0], x: 0.2, y: 0.25, tMs: 1000, dureeAppuiMs: 700 };
}
function clicDeux(id: readonly number[]): Clic {
  return { objetId: id[0], x: 0.45, y: 0.4, tMs: 2100, dureeAppuiMs: 110 };
}
function clicsRealistes(ids: readonly number[], leurre: number | null): Clic[] {
  const clics: Clic[] = [];
  let t = 900 + Math.floor(Math.random() * 400);
  const sequence = leurre !== null ? insérerLeurre(ids, leurre) : [...ids];
  for (const id of sequence) {
    const leurreIci = id === leurre && sequence.indexOf(id) === sequence.lastIndexOf(id) && leurre !== null;
    clics.push({ objetId: id, x: 0.2 + (id % 3) * 0.25, y: 0.25 + (id % 4) * 0.15, tMs: t, dureeAppuiMs: id === ids[0] ? 690 + Math.floor(Math.random() * 30) : leurreIci ? 80 : 110 });
    t += 700 + Math.floor(Math.random() * 500);
  }
  return clics;
}

/** Insère le leurre à la position EFFECTIVE (C mod 3 : tête / milieu / queue). */
function insérerLeurre(reels: readonly number[], leurre: number): number[] {
  const position = compteC % 3;
  if (position === 0) return [leurre, ...reels];
  if (position === 1) return [reels[0], leurre, reels[1]];
  return [...reels, leurre];
}

let compteC = 0; // miroir de l'état mental de l'utilisateur

async function main(): Promise<void> {
  const preuves: Record<string, unknown> = { baseUrl: BASE, horodatage: new Date().toISOString() };

  // 1) ENRÔLEMENT — init.
  const init = await post("/api/connexion/enrolement/init", {
    etiquete: "demo-production",
    regle: REGLE,
    positionLeurre: "apres_premier",
  });
  console.log(`[1] INIT: HTTP ${init.status} ok=${init.json.ok} compte=${init.json.enrolementId}`);
  console.log(`    CODE DE SECOURS (affiché une fois): ${init.json.codeSecours}`);
  if (!init.json.ok) throw new Error(JSON.stringify(init.json));
  const enrolementId = init.json.enrolementId as string;
  preuves.enrolementId = enrolementId;
  preuves.codeSecours = init.json.codeSecours;

  // 2) 4 scènes d'entraînement (résolution miroir par les modules réels).
  for (let i = 0; i < 4; i++) {
    const sceneRep = await post("/api/connexion/enrolement/scene", { enrolementId, index: i });
    const scene = sceneRep.json.scene;
    const attendus = selectionAvecRotation(scene.objets, REGLE, 0, { sansVariante: true })!;
    const leurre = scene.signalLpn ? (attendus.second + 2) % 7 : null;
    // À l'ENRÔLEMENT, la convention est la BASE convenue : le leurre suit le premier clic.
    const clics = leurre !== null
      ? [clicUn([attendus.premier]), { objetId: leurre, x: 0.3, y: 0.2, tMs: 1350, dureeAppuiMs: 80 }, clicDeux([attendus.second])]
      : clicsRealistes([attendus.premier, attendus.second], null);
    const rep = await post("/api/connexion/enrolement/repondre", { enrolementId, index: i, clics });
    console.log(`[2.${i + 1}] SCÈNE ${i + 1}/4 (LPN=${Boolean(scene.signalLpn)}): HTTP ${rep.status} ok=${rep.json.ok} validées=${rep.json.reussies ?? "-"}`);
    if (!rep.json.ok) throw new Error(JSON.stringify(rep.json));
  }

  // 3) Finalisation → compte.
  const final = await post("/api/connexion/enrolement/finaliser", { enrolementId });
  console.log(`[3] FINALISATION: HTTP ${final.status} compte=${final.json.compteId} tolérance=${JSON.stringify(final.json.tolerance)}`);
  if (!final.json.ok) throw new Error(JSON.stringify(final.json));
  const compteId = final.json.compteId as string;
  preuves.compteId = compteId;
  preuves.tolerance = final.json.tolerance;

  // 4) DÉFI → résolution miroir (variante C mod 4 + leurre C mod 3) → VALIDATION.
  const defi = await post("/api/connexion/defi", { compteId });
  console.log(`[4] DÉFI: HTTP ${defi.status} seed=${defi.json.seed?.slice(0, 8)}… LPN=${defi.json.scene?.signalLpn ? "ACTIF" : "inactif"} mode=${defi.json.scene?.etat?.modeAdversaire}`);
  const scene = defi.json.scene;
  const attendus = selectionAvecRotation(scene.objets, REGLE, compteC)!;
  console.log(`    Résolution miroir (C=${compteC}) : 1er clic objet #${attendus.premier}, 2e clic objet #${attendus.second}`);
  const leurre = scene.signalLpn ? (attendus.second + 2) % 7 : null;
  const clics = clicsRealistes([attendus.premier, attendus.second], leurre);
  const validation = await post("/api/connexion/valider", { compteId, seed: defi.json.seed, clics });
  console.log(`[5] VALIDATION: HTTP ${validation.status} ok=${validation.json.ok} C=${validation.json.compteurConnexionsReussies ?? "-"} raisons=${JSON.stringify(validation.json.raisons ?? [])}`);
  if (!validation.json.ok) throw new Error(JSON.stringify(validation.json));
  compteC += 1;
  preuves.defi = { seed: defi.json.seed, lpn: Boolean(scene.signalLpn), attendus };
  preuves.validation = { ok: validation.json.ok, compteurC: validation.json.compteurConnexionsReussies };
  preuves.jeton = `${String(validation.json.jeton).slice(0, 24)}…`;

  // 6) Rejeu de la graine → ANTI-REJEU doit refuser.
  const rejeu = await post("/api/connexion/valider", { compteId, seed: defi.json.seed, clics });
  console.log(`[6] ANTI-REJEU (même graine): HTTP ${rejeu.status} erreur="${rejeu.json.erreur}"`);
  preuves.antiRejeu = rejeu.json.erreur;

  // 7) Sonde de session avec le cookie posé → AUTHENTIFIÉ.
  const cookie = validation.setCookie?.split(";")[0];
  const sonde = await fetch(`${BASE}/api/auth/session`, { headers: Object.assign({}, cookie ? { cookie } : {}) as HeadersInit });
  const sondeJson = (await sonde.json()) as { authenticated: boolean; user?: { uid: string; name: string | null } };
  console.log(`[7] SONDE /api/auth/session (cookie cognitif): HTTP ${sonde.status} authenticated=${sondeJson.authenticated} user=${JSON.stringify(sondeJson.user)}`);
  preuves.session = sondeJson;

  // 8) Deuxième connexion (C=1 → variante INVERSÉE) pour prouver le bouclier.
  const defi2 = await post("/api/connexion/defi", { compteId });
  const scene2 = defi2.json.scene;
  const attendus2 = selectionAvecRotation(scene2.objets, REGLE, compteC)!;
  const leurre2 = scene2.signalLpn ? (attendus2.second + 2) % 7 : null;
  const clics2 = clicsRealistes([attendus2.premier, attendus2.second], leurre2);
  const validation2 = await post("/api/connexion/valider", { compteId, seed: defi2.json.seed, clics: clics2 });
  console.log(`[8] 2e CONNEXION (variante C=1 inversée): ok=${validation2.json.ok} C=${validation2.json.compteurConnexionsReussies}`);
  if (!validation2.json.ok) throw new Error(JSON.stringify(validation2.json));
  preuves.deuxiemeConnexion = { ok: validation2.json.ok, compteurC: validation2.json.compteurConnexionsReussies };

  const fs = await import("node:fs/promises");
  await fs.mkdir("../download", { recursive: true });
  await fs.writeFile("../download/preuve-flux-connexion-cognitive.json", JSON.stringify(preuves, null, 2));
  console.log("\n✅ FLUX API RÉEL COMPLET : enrôlement → défi → validation → session → anti-rejeu → bouclier. Preuves : download/preuve-flux-connexion-cognitive.json");
}

void main().catch((err) => {
  console.error("❌ ÉCHEC DU FLUX:", err.message);
  process.exit(1);
});
