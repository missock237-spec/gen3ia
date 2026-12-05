/**
 * GEN3IA — ORCHESTRATEUR MULTIMODAL UNIFIÉ (façade fluide et légère).
 *
 * Une SEULE entrée pour les quatre modalités, parfaitement adaptée au
 * fonctionnement interne de gen3 :
 *
 *   demande → CORTEX (analyse + enrichissement du prompt)
 *           → moteur par modalité, du plus léger au plus riche :
 *              texte  : cortex columnnaire + assembleur du corpus réel
 *              image  : moteur photoréal LOCAL (media-service) sinon rendu neural local
 *              audio  : TTS Kokoro LOCAL (tts-local) sinon
 *                       synthèse paramétrique des familles de sons (WAV)
 *              video  : cinéma LOCAL (film.ts) sinon animation du
 *                       MONDE VIRTUEL (équation d'onde exacte → ffmpeg)
 *
 * Chaque sortie est un fichier RÉEL (buffer + mime) persisté sous
 * var/multimodal/ avec son traçage. Rien n'est simulé.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getNeuralRuntime } from "@/lib/neural/runtime";
import { CORPUS_GEN3 } from "@/lib/neural/generation/corpus";
import { genererVisuelNeuralBrut } from "@/lib/neural/media-service";
import { capturerSnapshot } from "@/lib/neural/generation/snapshot";
import { analyserScene } from "@/lib/neural/generation/scene-spec";
import { genererParoleLocale } from "@/lib/neural/tts-local";
import { composerDiscours } from "@/lib/neural/generation/compositeur-discours";
import { genererFilmCinematographique } from "@/lib/neural/generation/cinema/film";
import { genererSon, type FamilleSon } from "./sons";
import { genererVideoOnde } from "./video-monde";

export type Modalite = "texte" | "image" | "audio" | "video";

export interface DemandeGenerative {
  readonly modalite: Modalite;
  /** Ce que l'utilisateur demande (langage naturel). */
  readonly demande: string;
  /** Pour l'audio : texte à énoncer (sinon la demande). */
  readonly texteVoix?: string;
  /** Famille de son synthétique si la voix n'est pas demandée. */
  readonly familleSon?: FamilleSon;
  /** Ratio pour l'image (défaut 16:9). */
  readonly ratio?: string;
  /** Durée vidéo (s, défaut 4). */
  readonly dureeSecondes?: number;
  readonly traceId?: string;
}

export interface OeuvreGeneree {
  readonly modalite: Modalite;
  /** Nom de fichier réel persisté (sous var/multimodal/). */
  readonly fichier: string;
  readonly mime: string;
  readonly octets: number;
  /** Moteur réel utilisé (traçabilité honnête). */
  readonly moteur: string;
  /** Ce que le cortex a compris/enrichi (adaptation interne). */
  readonly enrichissement: string;
  readonly traceId: string;
}

const SORTIE = join(process.cwd(), "var", "multimodal");

function persister(nom: string, data: Buffer | Uint8Array): { fichier: string; octets: number } {
  mkdirSync(SORTIE, { recursive: true });
  const fichier = join(SORTIE, nom);
  writeFileSync(fichier, data);
  return { fichier, octets: data.length };
}

/** ENRICHISSEMENT CORTEX : le cortex gen3 analyse la demande et ancre le
 *  prompt dans le corpus réel (adaptation au fonctionnement interne). */
function enrichirParCortex(demande: string): { reponse: string; theme: string; promptEnrichi: string } {
  const cortex = getNeuralRuntime().cortex;
  // Composition activée : au-delà du verbatim, le cortex tisse un discours
  // structuré quand ≥ 2 sources distinctes rappellent le même sujet.
  const reponse = cortex.repondre(demande, {}, { composer: true });
  // Thème : meilleur ancrage du corpus (motifs réels).
  const mots = demande.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
  let meilleurTheme = "general";
  let meilleurScore = 0;
  for (const paire of CORPUS_GEN3) {
    const bas = [paire.motif, paire.reponse].join(" ").toLowerCase();
    const score = mots.filter((m) => bas.includes(m)).length;
    if (score > meilleurScore) { meilleurScore = score; meilleurTheme = paire.theme; }
  }
  const extraits = CORPUS_GEN3
    .filter((p) => p.theme === meilleurTheme)
    .slice(0, 2)
    .map((p) => p.reponse.slice(0, 140));
  const promptEnrichi = `${demande} — contexte gen3 (${meilleurTheme}) : ${extraits.join(" | ") || (reponse?.texte?.slice(0, 140) ?? "")}`;
  return { reponse: reponse?.texte ?? "", theme: meilleurTheme, promptEnrichi: promptEnrichi.slice(0, 1600) };
}

// ─── TEXTE ─────────────────────────────────────────────────────────────
/** TEXTE de qualité : réponse du cortex + développement ancré dans le
 *  corpus réel du thème (fluidité = assembleur, pas d'invention). */
export async function genererTexte(demande: DemandeGenerative): Promise<OeuvreGeneree> {
  const traceId = demande.traceId ?? `txt-${Date.now()}`;
  const { reponse, theme, promptEnrichi } = enrichirParCortex(demande.demande);
  // COMPOSITEUR DE DISCOURS : top-3 paires du thème → texte tissé
  // (intro/développement/conclusion), au-delà de la citation verbatim.
  const paire = CORPUS_GEN3.filter((p) => p.theme === theme).slice(0, 3);
  const discours = composerDiscours({
    question: demande.demande,
    sources: paire.map((p) => ({ motif: p.motif, reponse: p.reponse, theme: p.theme })),
  });
  const corps = discours?.texte ?? paire.map((p) => `- ${p.motif.slice(0, 120)} → ${p.reponse.slice(0, 180)}`).join("\n");
  const contenu = [
    `# ${demande.demande.slice(0, 90)}`,
    "",
    `**Réponse du cortex gen3** (thème réel : \`${theme}\`) :`,
    "",
    reponse || (paire[0]?.reponse ?? ""),
    "",
    discours ? "**Discours composé (sources du corpus, tissées — pas de verbatim brut) :**" : "**Ancrage dans le corpus gen3 (extraits réels) :**",
    "",
    corps || "- corpus du thème disponible",
    "",
    `*Généré par l'orchestrateur multimodal gen3 — traceId ${traceId}.*`,
  ].join("\n");
  const { fichier, octets } = persister(`texte-${traceId}.md`, Buffer.from(contenu, "utf8"));
  return { modalite: "texte", fichier, mime: "text/markdown", octets, moteur: discours ? "cortex+discours composé (local)" : "cortex+corpus (local, léger)", enrichissement: promptEnrichi, traceId };
}

// ─── IMAGE ─────────────────────────────────────────────────────────────
/** IMAGE : moteur photoréal LOCAL (moteur physique gen3, via media-service)
 *  — rendu par pixels, aucun service externe ; PNG rastérisé, SVG en repli. */
export async function genererImage(demande: DemandeGenerative): Promise<OeuvreGeneree> {
  const traceId = demande.traceId ?? `img-${Date.now()}`;
  const { promptEnrichi } = enrichirParCortex(demande.demande);
  const œuvre = await genererVisuelNeuralBrut({ prompt: promptEnrichi, ratio: demande.ratio ?? "16:9" });
  const ext = œuvre.mime === "image/svg+xml" ? "svg" : "png";
  const { fichier, octets } = persister(`image-${traceId}.${ext}`, œuvre.image);
  return { modalite: "image", fichier, mime: œuvre.mime, octets, moteur: "genererVisuelNeuralBrut (photoréal/scénique local)", enrichissement: promptEnrichi, traceId };
}

// ─── AUDIO ─────────────────────────────────────────────────────────────
/** AUDIO : voix neuronale Kokoro LOCALE (tts-local) pour la parole, sinon
 *  synthèse paramétrique de la famille de son (WAV 44100 Hz). */
export async function genererAudio(demande: DemandeGenerative): Promise<OeuvreGeneree> {
  const traceId = demande.traceId ?? `aud-${Date.now()}`;
  // Une FAMILLE de son demandée = synthèse paramétrique du monde (physique),
  // PAS de TTS (le TTS énonce le texte, il ne SYNTHÉTISE pas un son).
  if (demande.familleSon) {
    const fam = demande.familleSon;
    const wav = genererSon(fam, { graine: 42 });
    const { fichier, octets } = persister(`audio-${traceId}.wav`, Buffer.from(wav));
    return { modalite: "audio", fichier, mime: "audio/wav", octets, moteur: `synthèse paramétrique (${fam}) 44100 Hz`, enrichissement: `famille physique ${fam} — équations exactes`, traceId };
  }
  const texte = demande.texteVoix ?? demande.demande;
  try {
    const voix = await genererParoleLocale({ texte, voix: "ff_siwis" });
    const { fichier, octets } = persister(`audio-${traceId}.wav`, voix.wav);
    return { modalite: "audio", fichier, mime: "audio/wav", octets, moteur: "genererParoleLocale (TTS Kokoro local)", enrichissement: texte.slice(0, 120), traceId };
  } catch { /* secours : synthèse locale */ }
  const fam = demande.familleSon ?? "tonal";
  const wav = genererSon(fam, { graine: 42 });
  const { fichier, octets } = persister(`audio-${traceId}.wav`, Buffer.from(wav));
  return { modalite: "audio", fichier, mime: "audio/wav", octets, moteur: `synthèse paramétrique (${fam}) 44100 Hz`, enrichissement: `famille ${fam}`, traceId };
}

// ─── VIDÉO ─────────────────────────────────────────────────────────────
/** VIDÉO : cinéma LOCAL (genererFilmCinematographique — plans photoréal,
 *  mouvements de caméra, H.264) ; repli = animation du monde virtuel. */
export async function genererVideo(demande: DemandeGenerative): Promise<OeuvreGeneree> {
  const traceId = demande.traceId ?? `vid-${Date.now()}`;
  const { promptEnrichi } = enrichirParCortex(demande.demande);
  // Cinéma local RÉEL : scène analysée du prompt + snapshot du réseau ;
  // secours = monde virtuel (ondes exactes).
  try {
    const snapshot = capturerSnapshot(getNeuralRuntime().reseau, promptEnrichi);
    const film = await genererFilmCinematographique({
      prompt: promptEnrichi,
      dureeSecondes: demande.dureeSecondes ?? 4,
      snapshot,
      scenes: [analyserScene(promptEnrichi)],
    });
    const { fichier, octets } = persister(`video-${traceId}.mp4`, film.mp4);
    return { modalite: "video", fichier, mime: "video/mp4", octets, moteur: `genererFilmCinematographique (cinéma local — ${film.meta.plans.length} plan(s), ${film.meta.frames} frames)`, enrichissement: promptEnrichi, traceId };
  } catch { /* secours monde */ }
  const v = await genererVideoOnde({ dureeSecondes: demande.dureeSecondes ?? 4 });
  const { fichier, octets } = persister(`video-${traceId}.mp4`, v.mp4);
  return {
    modalite: "video", fichier, mime: "video/mp4", octets,
    moteur: `animation du monde virtuel (onde 2D, ${v.frames} frames @${v.fps} fps, ${v.largeur}×${v.hauteur}) → ffmpeg`,
    enrichissement: "interférences physiques réelles — flux temporel déterministe",
    traceId,
  };
}

// ─── FAÇADE UNIQUE ─────────────────────────────────────────────────────
/** Génère PAR SIMPLEXE : une demande utilisateur → les 4 modalités en
 *  une fois (fluidité), chaque œuvre tracée et persistée. */
export async function genererMultimodal(demandes: {
  texte?: string;
  image?: string;
  audio?: { texte: string; familleSon?: FamilleSon };
  video?: string;
  traceId?: string;
}): Promise<Record<string, OeuvreGeneree>> {
  const traceId = demandes.traceId ?? `multi-${Date.now()}`;
  const resultat: Record<string, OeuvreGeneree> = {};
  if (demandes.texte) resultat.texte = await genererTexte({ modalite: "texte", demande: demandes.texte, traceId: `${traceId}-texte` });
  if (demandes.image) resultat.image = await genererImage({ modalite: "image", demande: demandes.image, traceId: `${traceId}-image` });
  if (demandes.audio) resultat.audio = await genererAudio({ modalite: "audio", demande: demandes.audio.texte, familleSon: demandes.audio.familleSon, traceId: `${traceId}-audio` });
  if (demandes.video) resultat.video = await genererVideo({ modalite: "video", demande: demandes.video, traceId: `${traceId}-video` });
  return resultat;
}
