/**
 * VISION ENGINE — orchestrateur de la vision réelle (mission GEN3IA LIVE
 * Phase 3, phase critique) : FRAME BUFFER → FRAME SELECTOR (ne pas analyser
 * systématiquement) → SCENE ANALYZER → TEMPORAL ANALYZER → description
 * visuelle complète pour le cerveau. Réutilise comprehension-multimodale
 * (mesures sharp réelles) et remplace l'INTÉRIEUR de vision-decider sans
 * changer son contrat (décision narrée par le moteur Gen3). Aucune mesure
 * inventée : ce qui n'est pas mesurable (OCR) est déclaré indisponible.
 */

import { analyserFrame, creerFrameBuffer, fabriqueGrilleSharp, type FrameAnalysable } from "./frame-selector";
import { analyserScene, type SceneStructurelle } from "./scene-analyzer";
import { analyserTemporalite, type AnalyseTemporelle } from "./temporal-analyzer";
import { definirMoteurOcrLocal, lireTexte, type ResultatOcr } from "./ocr-engine";

/**
 * BRANCHEMENT OCR RÉEL (mandat 2026-12-15 « gen3 doit décrire ce qu'il voit
 * avec exactitude ») : le moteur tesseract.js local est enregistré une seule
 * fois par process, paresseusement, à la première frame analysée. S'il
 * manque (données de langue non provisionnées), lireTexte reste honnête :
 * « indisponible » — jamais de texte inventé.
 */
let ocrBranche = false;
async function assurerMoteurOcr(): Promise<void> {
  if (ocrBranche) return;
  ocrBranche = true;
  try {
    const { MoteurTesseract } = await import("./ocr-tesseract");
    definirMoteurOcrLocal(new MoteurTesseract());
  } catch {
    // tesseract.js absent (build allégé) : l'OCR reste honnêtement indisponible.
  }
}

export interface DescriptionVisuelle {
  /** Frame sélectionnée (le sélecteur a DÉCIDÉ d'analyser). */
  frame: FrameAnalysable;
  scene: SceneStructurelle;
  temporalite: AnalyseTemporelle;
  ocr: ResultatOcr;
  /** Mesures multimodales réelles (comprehension-multimodale) si activé. */
  mesuresImage?: { luminanceMoyenne: number; contraste: number; densiteBords: number };
  /** Interprétation bornée — uniquement à partir des mesures ci-dessus. */
  interpretation: string;
  /** Confiance globale de l'observation [0..1] + facteurs (mission LOT 3-11). */
  confiance: { score: number; facteurs: string[] };
}

export interface VisionEngine {
  /** Traite une frame : sélection → analyse → contexte. Retourne null si ignorée. */
  traiter(jpeg: Buffer): Promise<DescriptionVisuelle | null>;
  /** Contexte visuel accumulé (mémoire temporelle). */
  contexte(): readonly FrameAnalysable[];
  reinitialiser(): void;
}

const globalVision = globalThis as typeof globalThis & { __gen3iaLiveVisionBuffers?: Map<string, ReturnType<typeof creerFrameBuffer>> };

function bufferPour(sessionId: string): ReturnType<typeof creerFrameBuffer> {
  if (!globalVision.__gen3iaLiveVisionBuffers) globalVision.__gen3iaLiveVisionBuffers = new Map();
  let b = globalVision.__gen3iaLiveVisionBuffers.get(sessionId);
  if (!b) {
    b = creerFrameBuffer();
    globalVision.__gen3iaLiveVisionBuffers.set(sessionId, b);
  }
  return b;
}

/** Fabrique par session (mémoire temporelle par session — isolation). */
export function creerVisionEngine(sessionId: string, options: { seuilChangement?: number } = {}): VisionEngine {
  const decoder = fabriqueGrilleSharp();
  const buffer = bufferPour(sessionId);
  return {
    async traiter(jpeg: Buffer): Promise<DescriptionVisuelle | null> {
      const frame = await analyserFrame(jpeg, buffer.derniere(), decoder, { seuilChangement: options.seuilChangement });
      if (!frame.selectionnee) return null; // mission : ne pas tout analyser
      buffer.ajouter(frame);
      const scene = analyserScene(frame);
      const temporalite = analyserTemporalite(buffer.frames());
      await assurerMoteurOcr();
      const ocr = await lireTexte(jpeg);
      // Mesures fines réelles (réutilisation comprehension-multimodale) :
      let mesuresImage: DescriptionVisuelle["mesuresImage"];
      try {
        const { comprendreImage } = await import("@/lib/neural/multimodal/comprehension-multimodale");
        const img = await comprendreImage(jpeg);
        if (img.comprise) mesuresImage = { luminanceMoyenne: img.luminanceMoyenne, contraste: img.contraste, densiteBords: img.densiteBords };
      } catch {
        /* mesures fines indisponibles : laisses absentes (honnête) */
      }
      // DESCRIPTION PAR LE CONTENU (mandat 2026-12-15) : quand l'OCR lit,
      // l'interprétation commence par CE QUI EST ÉCRIT à l'écran (titres,
      // boutons, champs, erreurs — texte réel avec zones), complétée par la
      // structure. Les couleurs/luminance ne sont plus jamais la réponse :
      // ce sont des métadonnées secondaires.
      const textesLus = ocr.textes ?? [];
      const elementsLus = ocr.elementsInterface ?? [];
      const apercuTextes = textesLus.slice(0, 8).map((t) => `« ${t.contenu} »`).join(", ");
      const apercuElements = elementsLus.slice(0, 6).map((e) => `${e.type} « ${e.texte} » en (${e.zone.x},${e.zone.y})`).join("; ");
      const interpretation = [
        ocr.disponible && textesLus.length > 0
          ? `CONTENU LU À L'ÉCRAN (${textesLus.length} ligne(s), confiance ${(ocr.confiance ?? 0.6) * 100 | 0} %) : ${apercuTextes}`
          : "",
        ocr.disponible && elementsLus.length > 0 ? `Éléments d'interface reconnus : ${apercuElements}` : "",
        `frame analysée (${frame.raison}) — structure : ${scene.interpretation}`,
        temporalite.contexte,
        ocr.disponible ? "" : "texte non lu (OCR local indisponible — déclaré, jamais inventé ; l'analyse reste structurelle)",
      ].filter(Boolean).join(" — ");

      // CONFIANCE des observations (mission LOT 3-11) — règles
      // déterministes, chaque facteur est déclaré :
      //  · accord hash/diff : les deux signaux de changement sont cohérents
      //    → +1 ; incohérence (hash bouge sans diff de pixels) → pénalité ;
      //  · scène : bandes type texte détectées → meilleure lisibilité
      //    structurelle ; aucune → structure minimale ;
      //  · OCR : la confiance du moteur branched est plafonnante (une
      //    lecture douteuse ne peut pas donner une observation sûre).
      const facteurs: string[] = [];
      let score = 0.9;
      const accord = (frame.distanceHash >= 6) === (frame.proportionChangee >= 0.02) || frame.raison === "premiere-frame";
      if (accord) facteurs.push("signaux de changement cohérents (hash et diff)");
      else {
        score -= 0.3;
        facteurs.push("incohérence hash/diff (bruit ou artefact de compression)");
      }
      const bandesTexte = scene.bandes.filter((b) => b.probableTexte).length;
      if (bandesTexte > 0) {
        facteurs.push(`${bandesTexte} bande(s) d'activité type texte détectée(s)`);
      } else {
        score -= 0.1;
        facteurs.push("aucune structure type texte — scène minimale ou vide");
      }
      if (ocr.disponible && typeof ocr.confiance === "number") {
        score = Math.min(score, ocr.confiance);
        facteurs.push(`OCR « ${ocr.moteur} » confiance ${(ocr.confiance * 100).toFixed(0)} % — plafonne l'observation`);
      } else if (!ocr.disponible) {
        facteurs.push("texte non lu : le score ne prétend pas une compréhension du texte");
      }
      const confiance = { score: Math.max(0, Math.min(1, score)), facteurs };
      return { frame, scene, temporalite, ocr, mesuresImage, interpretation, confiance };
    },
    contexte: () => buffer.frames(),
    reinitialiser: () => {
      globalVision.__gen3iaLiveVisionBuffers?.delete(sessionId);
    },
  };
}
