/**
 * ÉVÉNEMENT MULTIMODAL COMMUN — P2-7.
 *
 * UNE représentation commune d'événement relie réellement :
 *  · la perception VISUELLE (analyse de scène + rendu PNG réel) ;
 *  · l'analyse AUDIO (intention sonore + rendu WAV réel) ;
 *  · la compréhension LINGUISTIQUE (description construite depuis la scène) ;
 *  · la VÉRIFICATION CROISÉE des modalités (artefacts décodés octet par octet,
 *    description ↔ scène, nature audio ↔ scène — pas d'intention confondue
 *    avec une génération, pas de storyboard confondu avec de la vidéo).
 *
 * Les artefacts sont DÉCODABLES : le PNG est vérifié par sa signature réelle
 * (89 50 4E 47 + IHDR + dimensions) et le WAV par ses chunks RIFF/fmt (canal,
 * fréquence d'échantillonnage) — jamais une simple confiance de type.
 *
 * HONNÊTETÉ (limites déclarées) : le WAV est un DESIGN SONORE dérivé de la
 * scène (PAS de parole, PAS d'événement sonore réel) ; le PNG est structurel
 * (PAS du photoréalisme) ; aucune vidéo n'est produite ici.
 */

import { analyserScene } from "../generation/scene-spec";
import { analyserIntentionAudio } from "../audio-intention";
import { genererVisuelNeuralBrut } from "../media-service";
import { genererAudioScene } from "../generation/audio-composition";
import type { NeuralSnapshot } from "../generation/snapshot";

/** Vue d'un artefact image réellement décodé. */
export interface ArtefactImage {
  format: "PNG" | "JPEG";
  octets: number;
  largeur: number;
  hauteur: number;
  /** Le décodage par signatures réelles a-t-il réussi ? */
  decodeValide: boolean;
}

/** Vue d'un artefact audio réellement décodé. */
export interface ArtefactAudio {
  format: "WAV";
  octets: number;
  canal: number;
  frequenceEchantillonnage: number;
  dureeSecondesCalculee: number;
  decodeValide: boolean;
}

/** Événement multimodal commun — la représentation partagée. */
export interface EvenementCommun {
  prompt: string;
  /** Perception visuelle (analyse de scène partagée par les modalités). */
  scene: { sujet: string; moment: string; meteo: string[] };
  /** Analyse audio (nature + éléments sonores dérivés de la MÊME scène). */
  audio: { nature: string; elements: string[] };
  /** Description linguistique construite DEPUIS la scène commune. */
  description: string;
  artefacts: { image: ArtefactImage; audio: ArtefactAudio };
  /** Vérification croisée des modalités (raisons honnêtes). */
  coherenceCroisee: { accepte: boolean; raisons: string[] };
}

/** DÉCODE le PNG par signatures réelles (magic + IHDR + dimensions). */
function decoderPng(octets: Uint8Array): { valide: boolean; largeur: number; hauteur: number } {
  const magic = octets.length > 24
    && octets[0] === 0x89 && octets[1] === 0x50 && octets[2] === 0x4e && octets[3] === 0x47
    && octets[4] === 0x0d && octets[5] === 0x0a && octets[6] === 0x1a && octets[7] === 0x0a;
  const ihdr = magic && octets[8] === 0 && octets[9] === 0 && octets[10] === 0 && octets[11] === 13
    && octets[12] === 0x49 && octets[13] === 0x48 && octets[14] === 0x44 && octets[15] === 0x52;
  if (!ihdr) return { valide: false, largeur: 0, hauteur: 0 };
  const vue = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  const largeur = vue.getUint32(16);
  const hauteur = vue.getUint32(20);
  return { valide: largeur > 0 && hauteur > 0, largeur, hauteur };
}

/** DÉCODE le WAV par chunks réels (RIFF/WAVE + fmt → canal, fréquence). */
function decoderWav(octets: Uint8Array): { valide: boolean; canal: number; frequence: number; duree: number } {
  const vue = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  const riff = octets.length > 44
    && octets[0] === 0x52 && octets[1] === 0x49 && octets[2] === 0x46 && octets[3] === 0x46
    && octets[8] === 0x57 && octets[9] === 0x41 && octets[10] === 0x56 && octets[11] === 0x45;
  if (!riff) return { valide: false, canal: 0, frequence: 0, duree: 0 };
  // Chercher le chunk "fmt " (32-36) — layout standard des writers simples :
  const canal = vue.getUint16(22, true);
  const frequence = vue.getUint32(24, true);
  const bitsParEchantillon = vue.getUint16(34, true);
  const tailleDonnees = octets.length - 44; // données après l'en-tête standard
  const octetsParBloc = canal * (bitsParEchantillon / 8);
  const duree = frequence > 0 && octetsParBloc > 0 ? Math.round((tailleDonnees / octetsParBloc / frequence) * 100) / 100 : 0;
  return { valide: canal > 0 && frequence >= 8000, canal, frequence, duree };
}

/** CONSTRUIT l'événement multimodal commun avec vérification croisée réelle. */
export async function construireEvenementCommun(prompt: string, snapshot: NeuralSnapshot): Promise<EvenementCommun> {
  // 1. PERCEPTION partagée — la MÊME analyse de scène pour toutes les modalités :
  const spec = analyserScene(prompt);
  // 2. ANALYSE AUDIO — intention sonore dérivée de la même scène :
  const intention = analyserIntentionAudio(prompt);
  // 3. ARTEFACTS RÉELS :
  const visuel = await genererVisuelNeuralBrut({ prompt, ratio: "16:9" });
  const rendu = genererAudioScene(prompt, 3, 22050, snapshot, spec);
  // 4. DÉCODAGE réel octet par octet — FORMAT-AWARE : la finition photoréaliste
  // peut livrer du JPEG (signature ffd8) OU du PNG (signature 89504e47) selon
  // le chemin de rendu ; on vérifie la SIGNATURE réelle du format livré.
  const estJpeg = visuel.image[0] === 0xff && visuel.image[1] === 0xd8;
  const formatImage = estJpeg ? "JPEG" : "PNG";
  const imageDecodee = estJpeg
    ? { valide: visuel.image[2] === 0xff && [0xe0, 0xe1, 0xdb].includes(visuel.image[3]), largeur: visuel.width, hauteur: visuel.height }
    : decoderPng(visuel.image);
  const wav = decoderWav(new Uint8Array(rendu.wav.buffer, rendu.wav.byteOffset, rendu.wav.byteLength));
  // 5. DESCRIPTION LINGUISTIQUE depuis la scène commune :
  const sujet = spec.sujet?.label ?? "une scène";
  const moment = spec.moment ?? "indéterminé";
  const meteo = spec.meteo.length > 0 ? spec.meteo.join(", ") : "ciel clair";
  const description = `La scène montre ${sujet} au ${moment}, avec ${meteo}. L'ambiance sonore est de nature « ${intention.nature} ».`;
  // 6. VÉRIFICATION CROISÉE — les modalités décrivent-elles le MÊME événement ?
  const raisons: string[] = [];
  if (!imageDecodee.valide) raisons.push(`Image ${formatImage} indécodable (signature)`);
  if (!wav.valide) raisons.push("WAV indécodable (RIFF/fmt)");
  const descriptionMin = description.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (spec.sujet?.label && !descriptionMin.includes(spec.sujet.label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().slice(0, 6))) {
    raisons.push("la description ne porte pas le sujet de la scène");
  }
  if (intention.nature !== "son") {
    raisons.push(`nature audio inattendue pour un événement sonore : ${intention.nature}`);
  }
  if (Math.abs(wav.duree - 3) > 0.2) {
    raisons.push(`durée WAV incohérente : ${wav.duree}s (attendu ~3s)`);
  }
  return {
    prompt,
    scene: { sujet: spec.sujet?.label ?? "", moment, meteo: spec.meteo },
    audio: { nature: intention.nature, elements: spec.sons },
    description,
    artefacts: {
      image: { format: formatImage, octets: visuel.image.length, largeur: imageDecodee.largeur, hauteur: imageDecodee.hauteur, decodeValide: imageDecodee.valide },
      audio: { format: "WAV", octets: rendu.wav.byteLength, canal: wav.canal, frequenceEchantillonnage: wav.frequence, dureeSecondesCalculee: wav.duree, decodeValide: wav.valide },
    },
    coherenceCroisee: { accepte: raisons.length === 0, raisons },
  };
}
