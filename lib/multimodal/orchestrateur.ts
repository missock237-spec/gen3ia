/**
 * GEN3IA — ORCHESTRATEUR MULTIMODAL UNIFIÉ (façade fluide et légère).
 *
 * Une SEULE entrée pour les quatre modalités, parfaitement adaptée au
 * fonctionnement interne de gen3 :
 *
 *   demande → CORTEX (analyse + enrichissement du prompt)
 *           → moteur par modalité, du plus léger au plus riche :
 *              texte  : cortex columnnaire + assembleur du corpus réel
 *              image  : professeurImage (réalisme) sinon rendu neural local
 *              audio  : professeurVoixEspace (Edge-TTS réaliste) sinon
 *                       synthèse paramétrique des familles de sons (WAV)
 *              video  : professeurVideo (réaliste) sinon animation du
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
import { professeurImage, professeurVoixEspace, professeurVideo, choisirVoixSelonPersonnage } from "@/lib/neural/professeur-media";
import { genererSon, type FamilleSon } from "./sons";
import { genererVideoOnde } from "./video-monde";
import { compilerPromptImageDepuisDemande } from "./scene-spec";
import { genererVideoStoryboard } from "./video-storyboard";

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
  const reponse = cortex.repondre(demande);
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
/** TEXTE DE QUALITÉ COMMERCIALE (demande 2026-12-04) : la réponse du cortex
 *  et les ancres du corpus réel passent par la COUCHE ÉDITORIALE (structure
 *  titre/chapeau/« À retenir », connecteurs discursifs, anti-répétition,
 *  typographie) — la matière reste le corpus APPRIS (aucune invention),
 *  la forme devient celle d'un livrable. */
export async function genererTexte(demande: DemandeGenerative): Promise<OeuvreGeneree> {
  const traceId = demande.traceId ?? `txt-${Date.now()}`;
  const { reponse, theme, promptEnrichi } = enrichirParCortex(demande.demande);
  const paire = CORPUS_GEN3.filter((p) => p.theme === theme).slice(0, 3);
  const developpement = paire.map((p) => `- ${p.motif.slice(0, 120)} → ${p.reponse.slice(0, 180)}`).join("\n");
  const { composerDocumentCommercial } = await import("@/lib/neural/generation/qualite-editoriale");
  const { texte: contenu } = composerDocumentCommercial({
    demande: demande.demande,
    corps: [
      reponse || (paire[0]?.reponse ?? ""),
      "**Ancrage dans le corpus gen3 (extraits réels) :**",
      "",
      developpement || "- corpus du thème disponible",
    ].join("\n\n"),
  });
  const { fichier, octets } = persister(`texte-${traceId}.md`, Buffer.from(contenu, "utf8"));
  return { modalite: "texte", fichier, mime: "text/markdown", octets, moteur: "cortex+corpus+qualité éditoriale (local, léger)", enrichissement: promptEnrichi, traceId };
}

// ─── IMAGE ─────────────────────────────────────────────────────────────
/** IMAGE RÉALISTE COMMERCIALE (demande 2026-12-03) : le prompt image est
 *  compilé par scene-spec (sujet structuré, cadrage, lumière, style photo
 *  en anglais photographique) — JAMAIS enrichi avec du texte de corpus
 *  (constat : les extraits de corpus TEXTUEL collés dans le prompt IMAGE
 *  dégradaient le rendu). L'analyse cortex reste tracée dans
 *  `enrichissement` (métadonnée), hors du prompt. Le professeur durcit et
 *  polit ensuite l'image automatiquement (durcirPromptImage + polirImage
 *  Realiste : taille exacte du ratio, accentuation, JPEG 92). */
export async function genererImage(demande: DemandeGenerative): Promise<OeuvreGeneree> {
  const traceId = demande.traceId ?? `img-${Date.now()}`;
  const { promptEnrichi } = enrichirParCortex(demande.demande);
  const ratio = demande.ratio ?? "16:9";
  // Prompt image PROPRE : la demande seule, compilée en scène structurée.
  const promptImage = compilerPromptImageDepuisDemande(demande.demande, ratio);
  // CONSTAT (audit it.1) : professeurImageDisponibleAsync est TROP pessimiste
  // (la passerelle privée est injoignable mais l'espace HF gratuit répond) —
  // on TENTE l'appel réel et on retombe sur le rendu neural local si échec.
  try {
    const œuvre = await professeurImage({ prompt: promptImage, ratio });
    const ext = œuvre.mime === "image/jpeg" ? "jpg" : œuvre.mime === "image/png" ? "png" : "jpg";
    const { fichier, octets } = persister(`image-${traceId}.${ext}`, œuvre.buffer);
    return { modalite: "image", fichier, mime: œuvre.mime, octets, moteur: `professeurImage (réalisme — ${String(œuvre.meta.moteur ?? "espace HF")})`, enrichissement: promptEnrichi, traceId };
  } catch { /* secours neural local */ }
  const brut = await genererVisuelNeuralBrut({ prompt: demande.demande, ratio });
  // RECONNAISSANCE APPRISE (entraînement datasets 2026-12-04) : les
  // classifieurs entraînés sur datasets réels (Kaggle Intel, CIFAR-10)
  // identifient CE QUE gen3 vient de produire — traçabilité honnête dans
  // le moteur (fail-soft : sans modèle entraîné, rien ne change).
  const { reconnaitreImage } = await import("@/lib/neural/entrainement-datasets/reconnaissance");
  const reco = await reconnaitreImage(Buffer.from(brut.image));
  const labelReco = reco.scene
    ? ` + reconnaissance scène:${reco.scene.classe}(${reco.scene.confiance})${reco.objet ? ` objet:${reco.objet.classe}(${reco.objet.confiance})` : ""}`
    : "";
  const { fichier, octets } = persister(`image-${traceId}.png`, Buffer.from(brut.image));
  return { modalite: "image", fichier, mime: brut.mime, octets, moteur: `genererVisuelNeuralBrut (rendu neural local, post-photo)${labelReco}`, enrichissement: promptEnrichi, traceId };
}

// ─── AUDIO ─────────────────────────────────────────────────────────────
/** AUDIO RÉALISTE COMMERCIAL (demande 2026-12-03) : casting AUTOMATIQUE
 *  de la voix selon le personnage décrit (homme → voix masculine, femme →
 *  féminine, accent régional respecté — choisirVoixSelonPersonnage, zéro
 *  LLM) PUIS polissage studio automatique (polirVoixRealiste : EQ,
 *  compression douce, salle discrète, loudnorm −16 LUFS). L'utilisateur
 *  n'a jamais rien à demander : le réalisme est le défaut. */
export async function genererAudio(demande: DemandeGenerative): Promise<OeuvreGeneree> {
  const traceId = demande.traceId ?? `aud-${Date.now()}`;
  // Une FAMILLE de son demandée = synthèse paramétrique du monde (physique),
  // PAS de TTS (le TTS énonce le texte, il ne SYNTHÉTISE pas un son).
  if (demande.familleSon) {
    const fam = demande.familleSon;
    const wav = genererSon(fam, { graine: 42 });
    // RECONNAISSANCE APPRISE (ESC-50) : gen3 identifie la FAMILLE du son
    // qu'il vient de synthétiser (fail-soft sans modèle entraîné).
    const { reconnaitreSon } = await import("@/lib/neural/entrainement-datasets/reconnaissance");
    const reco = await reconnaitreSon(Buffer.from(wav));
    const labelReco = reco.famille ? ` + reconnaissance:${reco.famille.classe}(${reco.famille.confiance})` : "";
    const { fichier, octets } = persister(`audio-${traceId}.wav`, Buffer.from(wav));
    return { modalite: "audio", fichier, mime: "audio/wav", octets, moteur: `synthèse paramétrique (${fam}) 44100 Hz${labelReco}`, enrichissement: `famille physique ${fam} — équations exactes`, traceId };
  }
  const texte = demande.texteVoix ?? demande.demande;
  const cast = choisirVoixSelonPersonnage(texte);
  // MICRO-PROSODIE AUTOMATIQUE (réalisme 2026-12-04) : un texte long se
  // pose — −4 % de vitesse, le rythme naturel d'une narration posée (le
  // débit constant à 100 % est le marqueur du robot). Prosodie motivée
  // par la LONGUEUR réelle du texte, jamais aléatoire.
  const vitesse = texte.length > 220 ? 0.96 : 1;
  try {
    const voix = await professeurVoixEspace({ texte, voix: cast.voixEspace, vitesse });
    const { polirVoixRealiste } = await import("@/lib/neural/voix-realiste");
    const polie = await polirVoixRealiste({ buffer: voix.buffer, mime: voix.mime });
    const ext = polie.mime === "audio/mpeg" ? "mp3" : "wav";
    const { fichier, octets } = persister(`audio-${traceId}.${ext}`, polie.buffer);
    return {
      modalite: "audio", fichier, mime: polie.mime, octets,
      moteur: polie.poli
        ? `professeurVoixEspace (voix ${cast.genreLabel} réelle + polissage studio)`
        : `professeurVoixEspace (voix ${cast.genreLabel} réelle, brute — polissage indisponible)`,
      enrichissement: `${texte.slice(0, 120)}`,
      traceId,
    };
  } catch { /* secours : synthèse locale */ }
  const fam = demande.familleSon ?? "tonal";
  const wav = genererSon(fam, { graine: 42 });
  const { fichier, octets } = persister(`audio-${traceId}.wav`, Buffer.from(wav));
  return { modalite: "audio", fichier, mime: "audio/wav", octets, moteur: `synthèse paramétrique (${fam}) 44100 Hz`, enrichissement: `famille ${fam}`, traceId };
}

// ─── VIDÉO ─────────────────────────────────────────────────────────────
/** VIDÉO RÉALISTE COMMERCIALE (demande 2026-12-03) — échelle honnête à
 *  trois niveaux, du plus réaliste au plus léger :
 *  1. professeurVideo (rendu vidéo réel, si la passerelle est joignable) ;
 *  2. STORYBOARD PHOTORÉALISTE (video-storyboard : keyframes photoréalistes
 *     du professeur image → mouvements de caméra 30 fps → fondus enchaînés
 *     → voix + ambiance DSP → H.264+AAC) — réalisme commercial même sans
 *     passerelle vidéo, tant qu'un moteur image répond ;
 *  3. animation du MONDE VIRTUEL (équation d'onde exacte → ffmpeg) —
 *     dernier repli physique, honnêtement étiqueté. */
export async function genererVideo(demande: DemandeGenerative): Promise<OeuvreGeneree> {
  const traceId = demande.traceId ?? `vid-${Date.now()}`;
  const { promptEnrichi } = enrichirParCortex(demande.demande);
  // Niveau 1 : professeur vidéo réel (tentative toujours honnête).
  try {
    const œuvre = await professeurVideo({ prompt: promptEnrichi, duréeSecondes: demande.dureeSecondes ?? 4 });
    const { fichier, octets } = persister(`video-${traceId}.mp4`, œuvre.buffer);
    return { modalite: "video", fichier, mime: œuvre.mime, octets, moteur: "professeurVideo (réaliste)", enrichissement: promptEnrichi, traceId };
  } catch { /* repli storyboard photoréaliste */ }
  // Niveau 2 : storyboard photoréaliste (keyframes professeur image).
  try {
    const sb = await genererVideoStoryboard({
      demande: demande.demande,
      texteVoix: demande.texteVoix ?? demande.demande,
      ratio: demande.ratio ?? "16:9",
      traceId,
    });
    const { fichier, octets } = persister(`video-${traceId}.mp4`, sb.mp4);
    return {
      modalite: "video", fichier, mime: "video/mp4", octets,
      moteur: `storyboard photoréaliste (${sb.plans.length} plans, ${sb.seconds.toFixed(1)} s, ${sb.largeur}×${sb.hauteur} @30 fps, fondus)`,
      enrichissement: promptEnrichi,
      traceId,
    };
  } catch { /* dernier repli : monde virtuel */ }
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
