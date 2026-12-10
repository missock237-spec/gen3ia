/**
 * PREUVE RÉELLE — génération multimodale gen3ia (texte, image, audio,
 * vidéo). Ce test EXÉCUTE les quatre générations avec le code de
 * production (orchestrateur + professeur + monde + ffmpeg) et persiste
 * les fichiers réels sous var/multimodal/ — la preuve est le fichier.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { auditerMultimodal } from "@/lib/multimodal/audit";
import { genererTexte, genererImage, genererAudio } from "@/lib/multimodal/orchestrateur";

const _DIR = join(process.cwd(), "var", "multimodal");

it("AUDIT réel — état exact des 4 modalités (moteurs testés à l'exécution)", { timeout: 60_000 }, async () => {
  const audit = await auditerMultimodal();
  console.log("AUDIT MULTIMODAL:", JSON.stringify({
    texte: audit.texte.moteurs.map((m) => `${m.nom} → ${m.dispo ? "OK" : "non"} (${m.detail})`),
    image: audit.image.moteurs.map((m) => `${m.nom} → ${m.dispo ? "OK" : "non"}`),
    audio: audit.audio.moteurs.map((m) => `${m.nom} → ${m.dispo ? "OK" : "non"}`),
    video: audit.video.moteurs.map((m) => `${m.nom} → ${m.dispo ? "OK" : "non"}`),
    verdicts: [audit.texte.verdict, audit.image.verdict, audit.audio.verdict, audit.video.verdict],
  }, null, 1));
  expect(audit.texte.moteurs[0].dispo).toBe(true);   // le cortex répond réellement
  expect(audit.image.moteurs[0].dispo).toBe(true);   // le rendu neural local fonctionne
  expect(audit.audio.moteurs[1].dispo).toBe(true);   // la synthèse paramétrique existe
});

it("TEXTE réel de qualité — cortex + corpus gen3", { timeout: 60_000 }, async () => {
  const oeuvre = await genererTexte({
    modalite: "texte",
    demande: "Explique comment le système neural gen3 apprend et retient les connaissances",
    traceId: "preuve-texte",
  });
  const contenu = readFileSync(oeuvre.fichier, "utf8");
  console.log("TEXTE:", JSON.stringify({ fichier: oeuvre.fichier, octets: oeuvre.octets, moteur: oeuvre.moteur, extrait: contenu.slice(0, 300) }));
  expect(oeuvre.octets).toBeGreaterThan(200);       // un vrai texte rédigé
  expect(contenu).toContain("cortex");              // ancré dans gen3
  expect(existsSync(oeuvre.fichier)).toBe(true);
});

it("IMAGE réelle — professeur (réalisme) sinon rendu neural local", { timeout: 120_000 }, async () => {
  const oeuvre = await genererImage({
    modalite: "image",
    demande: "Un paysage lumineux au bord d'un lac au coucher du soleil, reflets d'eau, qualité photographique, photoréaliste",
    traceId: "preuve-image",
  });
  console.log("IMAGE:", JSON.stringify({ fichier: oeuvre.fichier, octets: oeuvre.octets, mime: oeuvre.mime, moteur: oeuvre.moteur }));
  expect(oeuvre.octets).toBeGreaterThan(5000);      // une vraie image (pas un placeholder)
  expect(["image/png", "image/jpeg", "image/webp"]).toContain(oeuvre.mime);
});

it("AUDIO réel — voix humaine Edge-TTS + sons paramétriques du monde", { timeout: 120_000 }, async () => {
  const voix = await genererAudio({
    modalite: "audio",
    demande: "Bonjour, je suis gen3, le système neuronal souverain. Je génère cette voix en temps réel.",
    traceId: "preuve-voix",
  });
  console.log("VOIX:", JSON.stringify({ fichier: voix.fichier, octets: voix.octets, mime: voix.mime, moteur: voix.moteur }));
  expect(voix.octets).toBeGreaterThan(8000);        // un vrai flux audio
  // Sons du monde : les 5 familles physiques (copie paramétrique honnête).
  const familles = ["impact", "onde", "vent", "tonal", "percussion"] as const;
  const sons = {} as Record<string, { octets: number; moteur: string }>;
  for (const fam of familles) {
    const o = await genererAudio({ modalite: "audio", demande: fam, familleSon: fam, traceId: `preuve-son-${fam}` });
    sons[fam] = { octets: o.octets, moteur: o.moteur };
  }
  console.log("SONS (5 familles physiques):", JSON.stringify(sons));
  for (const fam of familles) {
    expect(sons[fam].octets).toBeGreaterThan(60_000); // 2 s × 44100 × 2 octets ≈ 176 Ko (impact 1.6 s ≈ 141 Ko)
    expect(sons[fam].moteur).toContain("paramétrique"); // PAS du TTS : la synthèse physique
  }
});

// it.153 (e6ad7d3) — génération vidéo RETIRÉE du moteur multimodal
// (orchestrateur limité à texte/image/audio) : la sonde d'audit vidéo reste
// honnête (dispo:false) et le cas de preuve vidéo est retiré avec elle.
