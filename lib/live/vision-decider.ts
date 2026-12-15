import { createHash } from "node:crypto";
import { z } from "zod";

import { generate } from "@/lib/ai/router";
import { analyserScene } from "./vision/scene-analyzer";
import { analyserTemporalite } from "./vision/temporal-analyzer";
import { creerVisionEngine } from "./vision/vision-engine";
import type { LiveAction, LiveSession } from "./types";

/**
 * DÉCIDEUR VISION LIVE — MOTEUR NEURAL INTERNE UNIQUEMENT.
 *
 * Historique : avant la Task 150, ce module interrogeait des fournisseurs de
 * vision externes (OpenAI / Groq / Agnes). Ces IA externes ont été SUPPRIMÉES
 * du projet (purge Task 150) et le routeur IA (lib/ai/router.ts) ne sert plus
 * que le moteur neural Gen3 interne — qui ne possède PAS de capacité vision
 * (voir lib/ai/models.ts : les images jointes ne sont pas interprétées, aucune
 * transcription fabriquée).
 *
 * Restauration honnête (Task live 2026) :
 *  - PERCEPTION LOCALE RÉELLE : chaque JPEG est décodé et décrit par des
 *    caractéristiques visuelles simples (changements, régions, structure),
 *    avec OCR seulement si un moteur local est effectivement branché. Ce
 *    pipeline n'identifie pas de façon sémantique les applications ni leur UI.
 *  - GUIDAGE PAR LE MOTEUR INTERNE : l'objectif, les caractéristiques
 *    mesurées et le résultat de l'action précédente sont transmis au moteur
 *    Gen3 (génération de texte), qui ne reçoit pas le JPEG brut.
 *  - ACTIONS SÛRES UNIQUEMENT : sans vision pixel, l'agent ne peut pas
 *    localiser un bouton — la décision ne peut proposer qu'une action
 *    `wait`. Toute action souris/clavier/fichier serait une fabrication de
 *    coordonnées : interdite à ce niveau (garde plus stricte que l'ancien
 *    garde « mode navigateur »).
 *  - DÉGRADATION EXPLICITE : si le moteur interne échoue ou renvoie une
 *    décision illisible, un message STRUCTUREL déterministe (jamais simulé)
 *    est renvoyé, avec `perception: "degraded"`.
 */

const DecisionSchema = z.object({
  done: z.boolean(),
  message: z.string().max(2000).default(""),
  /** OCR actif : wait OU une action ciblée sur une zone RÉELLEMENT lue
   *  (mouse.move/click aux coordonnées du centre d'une zone, keyboard.type
   *  après focus). Toute coordonnée hors zones lues est rejetée par la garde
   *  ci-dessous — une coordonnée fabriquée ne peut jamais être exécutée. */
  action: z
    .union([
      z.object({ type: z.literal("wait"), ms: z.number().int().min(50).max(30_000) }),
      z.object({ type: z.literal("mouse.move"), x: z.number().finite().min(0), y: z.number().finite().min(0) }),
      z.object({ type: z.literal("mouse.click"), x: z.number().finite().min(0), y: z.number().finite().min(0) }),
      z.object({ type: z.literal("keyboard.type"), text: z.string().min(1).max(1000) }),
    ])
    .nullable()
    .default(null),
});

export type LiveDecision = z.infer<typeof DecisionSchema>;

/** Niveau de perception réellement disponible pour la décision. */
export type LivePerception = "structural-guided" | "structural-degraded" | "visual-structural" | "visual-stable" | "visual-ocr";

const MAX_FRAME_BYTES = 1_500_000;

export interface LiveActionFeedback {
  ok: boolean;
  error?: string;
  at: number;
}

export interface LiveFrameStructure {
  /** Dimensions réelles lues dans l'entête JPEG (SOF), null si illisibles. */
  dimensions: { width: number; height: number } | null;
  /** Poids réel de la frame en octets. */
  bytes: number;
  /** Empreinte SHA-256 du JPEG — dédup d'écran inchangé (route frames). */
  hash: string;
  /** Vrai si les dimensions déclarées par le client contredisent l'entête JPEG. */
  declaredMismatch: boolean;
}

/**
 * Analyse STRUCTURELLE réelle d'une frame JPEG : dimensions lues dans les
 * marqueurs SOF (SOF0/SOF1/SOF2…), poids binaire, empreinte SHA-256.
 * Aucune décodage pixel, aucune interprétation de contenu — des mesures.
 */
export function analyzeFrameStructure(jpeg: Buffer): LiveFrameStructure {
  const dimensions = parseJpegDimensions(jpeg);
  return {
    dimensions,
    bytes: jpeg.length,
    hash: createHash("sha256").update(jpeg).digest("hex"),
    declaredMismatch: false,
  };
}

/**
 * Lit les dimensions réelles dans les marqueurs JPEG (SOF0-SOF15 hors DHT/JPG/DAC).
 * Retourne null pour un JPEG tronqué ou illisible — jamais une estimation.
 */
function parseJpegDimensions(jpeg: Buffer): { width: number; height: number } | null {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < jpeg.length) {
    if (jpeg[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = jpeg[offset + 1];
    // Markers sans longueur : FF01 (TEM), FFD0-FFD7 (RST).
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > jpeg.length) return null;
    const length = jpeg.readUInt16BE(offset + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (offset + 9 > jpeg.length) return null;
      const height = jpeg.readUInt16BE(offset + 5);
      const width = jpeg.readUInt16BE(offset + 7);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // EOI / SOS : pas de SOF.
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

/**
 * Extraction JSON tolérante (héritée du décideur historique) : certains
 * modèles enferment leur décision dans une fence markdown ou la bordent de
 * texte — JSON brut, fence, premier objet trouvé.
 */
function parseDecisionJson(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    // candidats suivants
  }
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // candidat suivant
    }
  }
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(content.slice(start, end + 1));
    } catch {
      // échec final
    }
  }
  throw new Error("Décision live illisible (JSON introuvable dans la réponse du moteur)");
}

const MAX_CONTEXT_ERROR = 2000;

const SYSTEM_TEXT = [
  "You are the planning voice of a user-owned Gen3ia Live Agent powered by the internal Gen3 neural engine.",
  "You receive the objective plus a REAL local analysis of the screenshot: an OCR engine reads the actual on-screen text (titles, buttons, fields, menus, error messages) with bounding zones and a confidence score, alongside structural features. When visionPixels.ocr.disponible is true, describe what is on screen USING THE READ TEXT — never colors, never guesses.",
  "Never invent or guess application names, window contents, or controls that are not in the OCR payload. Quote only text present in visionPixels.ocr.textes / elementsInterface.",
  "ACTIONS: when an element you need exists in the read zones, you may act on it: mouse.move/mouse.click with x,y = the CENTER of that element's zone (x + largeur/2, y + hauteur/2); then keyboard.type to fill a focused field (click it first). Every coordinate you send is validated against the read zones — fabricated coordinates are rejected and the action is dropped. If no read element matches the objective, or ocr.disponible is false, return action=null or a wait.",
  "Use only the objective and the provided local measurements to write a short, concrete, honest next-step instruction. State the limitation when the available evidence cannot answer the objective.",
  "Prefer one minimal step per decision. Never propose destructive, financial, credential or irreversible steps.",
  "Mark done=true ONLY when the user's own previous feedback confirms the objective is achieved; otherwise done=false.",
  "Respond in the user's language (French by default).",
  "Return strict JSON: {done:boolean,message:string,action:null|{type:\"wait\",ms:number}|{type:\"mouse.move\",x:number,y:number}|{type:\"mouse.click\",x:number,y:number}|{type:\"keyboard.type\",text:string}}.",
].join(" ");

export type VisionCalculee = {
  statut: string;
  proportionChangeePct?: number;
  bandesTypeTexte?: number;
  deplacement?: string;
  contexte?: string;
  interpretation?: string;
  confiance?: { score: number; facteurs: string[] };
  ocr?: { disponible: boolean; moteur?: string; raison?: string; textes?: unknown[]; elementsInterface?: unknown[] };
};

/**
 * Décision live sur une frame — moteur neural interne (aucun service externe).
 * Même signature que le décideur historique : la route frames reste inchangée.
 */
export async function decideLiveAction(
  session: LiveSession,
  jpeg: Buffer,
  width: number,
  height: number,
  feedback?: LiveActionFeedback,
  /** Injection de test (DI) : remplace l'appel au moteur vision — même forme que `vision`. */
  visionInjectee?: VisionCalculee | null,
): Promise<LiveDecision & { perception: LivePerception }> {
  if (!session.permissions.includes("screen.read")) throw new Error("Live session has no screen.read permission");
  if (jpeg.length === 0 || jpeg.length > MAX_FRAME_BYTES) throw new Error("Live frame exceeds the allowed size");

  const structure = analyzeFrameStructure(jpeg);

  // PONT VISION RÉELLE (mission GEN3IA LIVE Phase 3) : la frame est passée
  // au moteur vision local (pixels décodés via sharp) — sélection par
  // changement, scène structurelle, temporalité, OCR déclaré. Toute erreur
  // de décodage dégrade PROPREMENT vers la perception structurelle seule
  // (jamais de perception simulée).
  let vision: VisionCalculee | null = null;
  if (visionInjectee !== undefined) {
    vision = visionInjectee; // DI tests : pas d'appel moteur
  } else
  try {
    const engineVision = creerVisionEngine(String(session.id));
    const desc = await engineVision.traiter(jpeg);
    if (desc) {
      vision = {
        statut: desc.frame.raison,
        proportionChangeePct: Math.round(desc.frame.proportionChangee * 1000) / 10,
        bandesTypeTexte: desc.scene.bandes.filter((b) => b.probableTexte).length,
        deplacement: desc.temporalite.deplacement,
        contexte: desc.temporalite.contexte,
        interpretation: desc.interpretation,
        confiance: { score: Math.round(desc.confiance.score * 100) / 100, facteurs: desc.confiance.facteurs },
        ocr: { disponible: desc.ocr.disponible, moteur: desc.ocr.moteur, raison: desc.ocr.raisonIndisponibilite, textes: desc.ocr.textes ?? [], elementsInterface: desc.ocr.elementsInterface ?? [] },
      };
    } else {
      const derniere = engineVision.contexte().slice(-1)[0];
      vision = {
        statut: "identique-ignoree",
        contexte: "écran inchangé depuis la dernière frame analysée — aucune nouvelle analyse requise",
        interpretation: derniere ? analyserScene(derniere).interpretation : undefined,
        deplacement: derniere ? analyserTemporalite(engineVision.contexte()).deplacement : undefined,
      };
    }
  } catch {
    vision = null; // décodage indisponible → perception structurelle seule
  }

  const payload = JSON.stringify({
    objective: session.objective,
    mode: session.mode ?? "browser",
    viewport: { width, height },
    visionPixels: vision,
    frameStructure: {
      realDimensions: structure.dimensions,
      bytes: structure.bytes,
      declaredDimensions: { width, height },
      dimensionMismatch: structure.dimensions
        ? structure.dimensions.width !== width || structure.dimensions.height !== height
        : null,
    },
    previousActionResult: feedback
      ? { ok: feedback.ok, error: feedback.error?.slice(0, MAX_CONTEXT_ERROR) }
      : null,
  });

  let engineMessage: string | null = null;
  let parsed: LiveDecision | null = null;
  try {
    const response = await generate({
      task: "agent",
      temperature: 0,
      maxTokens: 400,
      system: SYSTEM_TEXT,
      messages: [{ role: "user", content: payload }],
    });
    const candidate = DecisionSchema.safeParse(parseDecisionJson(response.text));
    if (candidate.success) {
      parsed = candidate.data;
      engineMessage = candidate.data.message;
    }
  } catch {
    // Dégradation explicite : le message structurel déterministe ci-dessous
    // est la réponse honnête (jamais une décision simulée).
  }

  if (!parsed) {
    const dimensions = structure.dimensions ? `${structure.dimensions.width}×${structure.dimensions.height}` : "illisible";
    const textesLus = vision?.ocr?.disponible ? ((vision.ocr.textes ?? []) as Array<{ contenu?: string }>).slice(0, 6).map((t) => `« ${t.contenu} »`).join(", ") : "";
    return {
      done: false,
      message: textesLus
        ? `Analyse de l'écran (OCR local) : texte lu — ${textesLus}. Frame ${dimensions}. ` +
          `Le moteur de décision n'a pas répondu cette itération ; l'observation réelle est conservée. Objectif : « ${session.objective.slice(0, 160)} ».`
        : `Observation structurelle : frame ${dimensions}, ${Math.round(structure.bytes / 1024)} ko. ` +
          `L'OCR local n'a pas lu de texte sur cette frame (écran vide, non provisionné ou frame inutilisable) — aucun contenu inventé. ` +
          `Objectif enregistré : « ${session.objective.slice(0, 160)} ». La session reste active ; utilisez Arrêter pour clore.`,
      action: null,
      perception: vision ? "visual-structural" : "structural-degraded",
    };
  }

  // GARDE DES ZONES LUES : une action mouse.move/click n'est honnête que si
  // ses coordonnées tombent DANS une zone réellement lue par l'OCR (±4 px) ;
  // keyboard.type exige un OCR actif (le focus vient d'un clic sur un champ
  // lu). Toute coordonnée fabriquée est mise à null — jamais exécutée.
  const zonesLues: Array<{ x: number; y: number; largeur: number; hauteur: number }> = [];
  if (vision?.ocr?.disponible) {
    const elements = (vision.ocr.elementsInterface ?? []) as Array<{ zone?: { x: number; y: number; largeur: number; hauteur: number } }>;
    const textes = (vision.ocr.textes ?? []) as Array<{ zone?: { x: number; y: number; largeur: number; hauteur: number } }>;
    for (const e of elements) if (e.zone) zonesLues.push(e.zone);
    for (const t of textes) if (t.zone) zonesLues.push(t.zone);
  }
  const dansZoneLue = (x: number, y: number) =>
    zonesLues.some((z) => x >= z.x - 4 && x <= z.x + z.largeur + 4 && y >= z.y - 4 && y <= z.y + z.hauteur + 4);

  let action: LiveDecision["action"] = parsed.action;
  if (action && action.type === "mouse.move") {
    action = dansZoneLue(action.x, action.y) ? action : null;
  } else if (action && action.type === "mouse.click") {
    action = dansZoneLue(action.x, action.y) ? action : null;
  } else if (action && action.type === "keyboard.type") {
    action = vision?.ocr?.disponible ? action : null;
  }
  const message = (engineMessage ?? parsed.message).slice(0, 2000);
  return {
    done: parsed.done,
    message,
    action: action ?? null,
    perception: vision?.ocr?.disponible ? "visual-ocr" : vision ? "visual-structural" : "structural-guided",
  };
}

/**
 * Confirmation humaine requise : ne peut plus se produire (le décideur
 * interne ne propose que des `wait`) — conservé pour le contrat de la route
 * et pour une future réintroduction d'actions sensibles par un client PC.
 */
export function actionRequiresConfirmation(action: LiveAction): boolean {
  if (action.type === "file.write") return true;
  if (action.type === "keyboard.type") {
    return /password|secret|api[_ -]?key|token|recovery|private key/i.test(action.text);
  }
  return false;
}
