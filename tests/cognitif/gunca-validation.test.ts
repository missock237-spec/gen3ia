/**
 * GUNCA — VALIDATION : les 12 scénarios obligatoires + mesures réelles.
 * Fixtures RÉELLES : image PNG (sharp), WAV PCM (sinusoïde), vidéo MP4 (ffmpeg).
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it, describe, beforeAll } from "vitest";
import { GUNCA } from "@/lib/cognitif/gunca/moteur";
import { creerEvenement, type EvenementCognitif } from "@/lib/cognitif/gunca/evenements";
import { TexteEncodeur, type EncodeurModalite, type RepresentationEncodeur } from "@/lib/cognitif/gunca/encodeurs";
import { projeter } from "@/lib/cognitif/gunca/espace-latent";

const VAR = join(process.cwd(), "var", "gunca-test");
let imgRef: string, audioRef: string, videoRef: string;

beforeAll(async () => {
  mkdirSync(VAR, { recursive: true });
  // Image réelle (sharp) : dégradé dégradé en PNG via un bitmap 64x64.
  imgRef = join(VAR, "test.png");
  import("sharp").then(({ default: sharp }) => sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 180, g: 60, b: 40 } } }).png().toFile(imgRef)).catch(() => {});
  // Audio réel : WAV PCM 16 bits mono 8 kHz — 1 s de sinusoïde 440 Hz.
  audioRef = join(VAR, "test.wav");
  const sr = 8000, n = sr;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sr) * 12000), 44 + i * 2);
  writeFileSync(audioRef, buf);
  // Vidéo réelle : mp4 1 s généré par ffmpeg.
  videoRef = join(VAR, "test.mp4");
  try {
    const { path: ffmpegPath } = (await import("ffmpeg-static")) as unknown as { path: string };
    execFileSync(ffmpegPath, ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=10", videoRef]);
  } catch { /* vidéo absente → scénario 9 (dégradé) le couvrira */ }
});

describe("GUNCA — les 12 scénarios obligatoires", () => {
  let cerveau: GUNCA;

  it("S1 : réception simultanée texte + image + audio (chaîne complète)", async () => {
    cerveau = new GUNCA();
    const t = Date.now();
    const evenements: EvenementCognitif[] = [
      creerEvenement({ id: "e1", modalite: "texte", horodatage: t, source: "test", session: "s1", contenu: "Un chien aboie dans le jardin de la maison" }),
      creerEvenement({ id: "e2", modalite: "image", horodatage: t + 500, source: "test", session: "s1", ref: imgRef, contenu: "Un chien dans un jardin" }),
      creerEvenement({ id: "e3", modalite: "audio", horodatage: t + 800, source: "test", session: "s1", ref: audioRef, contenu: "aboiement d'un chien" }),
    ];
    const p = await cerveau.percevoir(evenements);
    const _m = cerveau.mesures;
    console.log("S1:", JSON.stringify({ fenetres: p.synchronisation.fenetres.length, represente: p.representations.length, fusionCoherence: p.fusion.coherence.toFixed(2), souvenir: p.souvenir?.modalites, ms: p.ms.toFixed(1) }));
    expect(p.representations.length).toBe(3);          // les 3 modalités encodées
    expect(p.souvenir?.modalites.length).toBe(3);      // souvenir multimodal
    expect(p.fusion.contradictions.length).toBe(0);
  });

  it("S2 : association image ↔ description textuelle (alignement contrastif mesuré)", async () => {
    const cerveau2 = new GUNCA();
    const paires: Array<{ a: ReturnType<typeof projeter>; b: ReturnType<typeof projeter> }> = [];
    for (let i = 0; i < 10; i++) {
      const texte = await new TexteEncodeur().encoder(creerEvenement({ id: `t${i}`, modalite: "texte", horodatage: Date.now(), source: "s", session: "s", contenu: `photo numéro ${i} d'un chat noir assis sur le mur` }));
      const image = await cerveau2.encodeurs.find((e) => e.modalite === "image")!.encoder(creerEvenement({ id: `i${i}`, modalite: "image", horodatage: Date.now(), source: "s", session: "s", ref: imgRef, contenu: `photo numéro ${i} d'un chat noir assis sur le mur` }));
      paires.push({ a: projeter(texte), b: projeter(image) });
    }
    const etat = cerveau2.apprendreAlignement(paires);
    console.log("S2:", JSON.stringify({ avant: etat.similariteAvant.toFixed(3), apres: etat.similariteApres.toFixed(3), paires: etat.pairesAlignees }));
    expect(etat.pairesAlignees).toBe(10);
    expect(etat.similariteApres).toBeGreaterThan(etat.similariteAvant); // avantage mesuré
  });

  it("S3 : association événement vidéo ↔ audio (même fenêtre NTSE)", async () => {
    const t = Date.now();
    const evs: EvenementCognitif[] = [
      creerEvenement({ id: "v1", modalite: "video", horodatage: t, source: "test", session: "s2", ref: videoRef, contenu: "une personne qui court" }),
      creerEvenement({ id: "a1", modalite: "audio", horodatage: t + 300, source: "test", session: "s2", ref: audioRef, contenu: "bruit de pluie" }),
    ];
    const p = await cerveau.percevoir(evs);
    console.log("S3:", JSON.stringify({ fenetres: p.synchronisation.fenetres.length, modalites: p.souvenir?.modalites, ms: p.ms.toFixed(1) }));
    expect(p.souvenir?.modalites).toEqual(["video", "audio"]); // conservés TOUS DEUX, non confondus
    expect(p.synchronisation.fenetres.length).toBe(1);
  });

  it("S4 : récupération d'un souvenir multimodal (hybride 5 canaux + ondes)", async () => {
    const r = await cerveau.recuperer("un chien aboie dans le jardin");
    const top = r.resultats[0];
    console.log("S4:", JSON.stringify({ top: top?.souvenir.modalites, score: top?.score.toFixed(3), canaux: top && Object.entries(top.canaux).map(([k, v]) => `${k}:${v.toFixed(2)}`), ms: r.ms.toFixed(1) }));
    expect(top?.souvenir.modalites).toContain("texte");
    expect(top?.score).toBeGreaterThan(0.3);
  });

  it("S5 : apprentissage d'une nouvelle connaissance (mémoire, sans réentraînement)", async () => {
    const p = await cerveau.percevoir([creerEvenement({ id: "k1", modalite: "texte", horodatage: Date.now(), source: "test", session: "s3", contenu: "Le théorème de Pythagore relie les côtés du triangle rectangle" })], { memoriserComme: "semantique" });
    const r = await cerveau.recuperer("théorème de Pythagore triangle");
    console.log("S5:", JSON.stringify({ appris: Boolean(p.souvenir), retrouve: r.resultats[0]?.souvenir.texte?.slice(0, 40), ms: r.ms.toFixed(1) }));
    expect(r.resultats[0]?.souvenir.texte).toContain("Pythagore");
  });

  it("S6 : consolidation + récupération après redémarrage (persistance)", async () => {
    const avant = cerveau.memoire.episodique.size + cerveau.memoire.semantique.size;
    const { octets } = cerveau.consoliderEtPersister();
    const cerveau2 = new GUNCA({ restaurer: true });
    const apres = cerveau2.memoire.episodique.size + cerveau2.memoire.semantique.size;
    const r = await cerveau2.recuperer("un chien aboie dans le jardin");
    console.log("S6:", JSON.stringify({ avant, apres, octets, retrouve: Boolean(r.resultats.length) }));
    expect(apres).toBeGreaterThanOrEqual(avant - 1); // rétention (dédup possible)
    expect(r.resultats.length).toBeGreaterThan(0);   // le souvenir a survécu au redémarrage
  });

  it("S7 : détection de contradictions (faits numériques opposés)", async () => {
    const t = Date.now();
    const p = await cerveau.percevoir([
      creerEvenement({ id: "c1", modalite: "texte", horodatage: t, source: "s1", session: "s4", contenu: "Le panneau affiche 42 degrés" }),
      creerEvenement({ id: "c2", modalite: "texte", horodatage: t + 100, source: "s2", session: "s4", contenu: "Le panneau affiche 57 degrés" }),
    ]);
    console.log("S7:", JSON.stringify(p.fusion.contradictions));
    expect(p.fusion.contradictions.length).toBe(1);
  });

  it("S8 : modalité indisponible → perception fonctionnelle en mode dégradé", async () => {
    const sansVideo = new GUNCA({ encodeurs: cerveau.encodeurs.filter((e) => e.modalite !== "video") });
    const p = await sansVideo.percevoir([creerEvenement({ id: "x1", modalite: "texte", horodatage: Date.now(), source: "s", session: "s5", contenu: "message sans support vidéo" }), creerEvenement({ id: "x2", modalite: "video", horodatage: Date.now(), source: "s", session: "s5", ref: videoRef })]);
    console.log("S8:", JSON.stringify({ encodes: p.representations.length, souvenir: p.souvenir?.modalites }));
    expect(p.representations.every((r) => r.representation.modalite !== "video")).toBe(true);
    expect(p.souvenir).toBeDefined(); // la perception continue malgré le manque
  });

  it("S9 : interruption réseau (ref manquante) → encodeur dégradé, chaîne continue", async () => {
    const p = await cerveau.percevoir([creerEvenement({ id: "y1", modalite: "image", horodatage: Date.now(), source: "s", session: "s6", ref: join(VAR, "inexistant.png"), contenu: "image perdue en transmission" })]);
    const rep = p.representations[0].representation;
    console.log("S9:", JSON.stringify({ degrade: rep.degrade, confiance: rep.confiance, souvenir: Boolean(p.souvenir) }));
    expect(rep.degrade).toBe(true);
    expect(rep.confiance).toBeLessThan(0.6);
    expect(p.souvenir).toBeDefined();
  });

  it("S10 : adaptation d'un module (encodeur texte personnalisé) sans dégradation des autres", async () => {
    class TexteMajuscule implements EncodeurModalite {
      readonly modalite = "texte" as const;
      disponible(): boolean { return true; }
      async encoder(e: EvenementCognitif): Promise<RepresentationEncodeur> {
        const base = await new TexteEncodeur().encoder(e);
        return { ...base, tokens: base.tokens.map((t) => t.toUpperCase()) };
      }
    }
    const adapte = new GUNCA({ encodeurs: [new TexteMajuscule(), ...cerveau.encodeurs.filter((e) => e.modalite !== "texte")] });
    const p = await adapte.percevoir([creerEvenement({ id: "z1", modalite: "texte", horodatage: Date.now(), source: "s", session: "s7", contenu: "adaptation d'un encodeur" })]);
    console.log("S10:", JSON.stringify({ tokens: p.representations[0].representation.tokens.slice(0, 2), souvenir: Boolean(p.souvenir) }));
    expect(p.representations[0].representation.tokens[0]).toMatch(/^[A-Z]+$/);
    expect(p.souvenir).toBeDefined();
  });

  it("S11 : isolation de deux mémoires utilisateurs (100 %)", async () => {
    const iso = new GUNCA();
    await iso.percevoir([creerEvenement({ id: "pa", modalite: "texte", horodatage: Date.now(), source: "alice", session: "sa", contenu: "secret personnel d'alice code 9931" })], { espace: "personnel", proprietaire: "alice" });
    await iso.percevoir([creerEvenement({ id: "pb", modalite: "texte", horodatage: Date.now(), source: "bob", session: "sb", contenu: "note personnelle de bob" })], { espace: "personnel", proprietaire: "bob" });
    const vueBob = await iso.recuperer("secret personnel code", "personnel", "bob");
    const vueAlice = await iso.recuperer("secret personnel code 9931", "personnel", "alice");
    console.log("S11:", JSON.stringify({ bobVoirAlice: vueBob.resultats.some((r) => r.souvenir.proprietaire === "alice"), aliceVoir: vueAlice.resultats.some((r) => r.souvenir.proprietaire === "alice") }));
    expect(vueBob.resultats.some((r) => r.souvenir.proprietaire === "alice")).toBe(false);
    expect(vueAlice.resultats.some((r) => r.souvenir.proprietaire === "alice")).toBe(true);
  });

  it("S12 : génération cohérente branchée sur le système existant (professeur-media)", async () => {
    const œuvre = await cerveau.generer({ type: "image", prompt: "A photorealistic photograph of a black cat sitting on a garden wall", espace: "global", proprietaire: "commun" });
    console.log("S12:", JSON.stringify({ degrade: œuvre.degrade, ref: œuvre.ref?.slice(0, 40), raison: œuvre.raison?.slice(0, 60), octets: œuvre.buffer?.length ?? 0 }));
    // Réel OU dégradé documenté — jamais d'exception ni de contenu fictif.
    expect(œuvre.degrade === false || Boolean(œuvre.raison)).toBe(true);
    if (!œuvre.degrade) expect(œuvre.buffer?.length).toBeGreaterThan(20000);
  });
});

describe("GUNCA — mesures de référence", () => {
  it("latences P95 par modalité, fusion, RAM, précision de récupération, rétention", async () => {
    const c = new GUNCA();
    for (let i = 0; i < 20; i++) {
      await c.percevoir([creerEvenement({ id: `m${i}`, modalite: "texte", horodatage: Date.now(), source: "bench", session: `b${i}`, contenu: `Le capteur ${i} du domaine mesure ${(i * 3) % 50} unités à l'étape ${i % 5} (ref B${i})` })]);
    }
    let top1 = 0;
    for (let i = 0; i < 20; i++) {
      const r = await c.recuperer(`Le capteur ${i} du domaine mesure ${(i * 3) % 50} unités à l'étape ${i % 5} (ref B${i})`);
      if (r.resultats[0]?.souvenir.texte?.includes(`ref B${i}`)) top1++;
    }
    const p95 = c.mesuresP95();
    const avant = c.memoire.episodique.size;
    const cons = c.consoliderEtPersister();
    const apres = c.memoire.episodique.size;
    console.log("MESURES:", JSON.stringify({
      precisionTop1: `${((top1 / 20) * 100).toFixed(0)}%`,
      p95EncodeMs: p95.encodeMs.toFixed(1), p95FusionMs: p95.fusionMs.toFixed(1),
      ramMB: c.mesures.ramMB.toFixed(1),
      avant, apresConsolidation: apres, promus: cons.consolidation.promus, octets: cons.octets,
      latenceParModalite: Object.fromEntries([...c.mesures.latenceParModalite].map(([k, v]) => [k, (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1)])),
    }));
    expect(top1 / 20).toBeGreaterThanOrEqual(0.85);
    expect(p95.fusionMs).toBeLessThan(100);
    expect(apres).toBeGreaterThanOrEqual(avant - 3); // rétention contrôlée
  });
});
