import { expect, it } from "vitest";
import { readFileSync, existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";

/** BANC CYCLE 5 — PARITÉ CONTINUE AVEC LES ENSEIGNANTS DU MARCHÉ.
 *  Vérifie l'infrastructure réelle : références z-ai/TTS/vidéo + Agnès,
 *  ingestion progressive HF avec décompte réel, réseaux numpy entraînés,
 *  poids de qualité avec objectif et paliers, reprise depuis checkpoint. */
const D = "/home/z/my-project/download/cycle5-parite";

it("cycle 5 : références, ingestion HF réelle, réseaux entraînés, poids de qualité, reprise", { timeout: 300_000 }, () => {
  // ── références enseignantes complètes
  const refs = JSON.parse(readFileSync(`${D}/references-enseignants.json`, "utf8"));
  expect(refs.images.length).toBe(3);
  expect(refs.audio.length).toBe(3);
  expect(refs.video).not.toBeNull();
  expect(refs.paires_agnes).toBeGreaterThanOrEqual(20);
  expect(Object.keys(refs.poids_qualite)).toContain("image");
  expect(refs.poids_qualite.objectif_parite_initial).toBeGreaterThan(0.5);

  // ── ingestion progressive : décompte réel non nul sur image ET audio
  execFileSync("python3", ["-I", "scripts/ingestion-hf-gen3.py", "--domaine", "statut"], { cwd: "/home/z/my-project/gen3ia", timeout: 120_000 });
  const etat = JSON.parse(readFileSync(`${D}/pool/etat.json`, "utf8"));
  expect(etat.image_reels).toBeGreaterThan(0);
  expect(etat.audio_reels).toBeGreaterThan(0);
  expect(Object.keys(etat.sources).length).toBeGreaterThan(0);
  expect(etat.kaggle).toContain("credentials Kaggle absentes");

  // ── réseaux entraînés : checkpoints présents avec steps positifs
  expect(existsSync(`${D}/checkpoint-c5.npz`)).toBe(true);
  expect(statSync(`${D}/checkpoint-c5.npz`).size).toBeGreaterThan(10_000);
  const chk = JSON.parse(readFileSync(`${D}/checkpoint-etat.json`, "utf8"));
  expect(chk.steps_image).toBeGreaterThan(0);
  expect(chk.steps_audio).toBeGreaterThan(0);
  expect(chk.reels_entraines).toBeGreaterThan(0);

  // ── poids de qualité : créations scorées avec palier progressif
  expect(chk.historique_scores.length).toBeGreaterThan(0);
  for (const s of chk.historique_scores.slice(-3)) {
    expect(s.image).toBeGreaterThanOrEqual(0);
    expect(s.global).toBeGreaterThanOrEqual(0);
    expect(s.objectif).toBeGreaterThan(0.5);
  }
  // la meilleure création native est gardée
  expect(existsSync(`${D}/creations/meilleur-image.png`)).toBe(true);

  // ── journal d'entraînement JSONL
  const lignes = readFileSync(`${D}/journal-entrainement.jsonl`, "utf8").trim().split("\n");
  expect(lignes.length).toBeGreaterThan(10);
  const derniere = JSON.parse(lignes[lignes.length - 1]);
  expect(derniere.lot).toBeGreaterThan(0);
  expect(derniere).toHaveProperty("reels");

  // ── reprise réelle : les poids se rechargent depuis le checkpoint
  const out = execFileSync("python3", ["-I", "scripts/test-reprise-checkpoint.py"], { cwd: "/home/z/my-project/gen3ia", timeout: 120_000 }).toString();
  expect(out).toContain("REPRISE OK");
});
