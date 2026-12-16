"use client";

/**
 * VOICE SPEAK — synthèse vocale NATIVE navigateur (Web Speech API).
 *
 * Réponse vocale du chat voix (demande utilisateur n°3 : « chat voix qui
 * peut s'activer si l'utilisateur appuie sur le bouton d'envoi sans prompt
 * écrit ») : quand un tour a été initié par la voix, la réponse de l'IA
 * est lue à voix haute via speechSynthesis — SANS dépendance externe
 * (aucun SDK, aucune clé), avec dégradation honnête :
 *  · serveur / navigateur sans speechSynthesis → speakFr retourne false,
 *    la réponse reste textuelle (jamais de faux moteur vocal) ;
 *  · plafond de caractères (défaut 1500) tronqué PROPREMENT à une fin de
 *    phrase (le texte parlé ne s'arrête pas en plein mot).
 *
 * VOIX NATURELLE SYNCHRONISÉE (demande propriétaire 2026-12-16 : « parler
 * en voix naturelle et en synchronisation avec le texte sur l'écran ») :
 *  · `choisirVoixNaturelle` sélectionne la MEILLEURE voix française du
 *    navigateur (voix « natural », « premium », « enhanced », Google,
 *    puis toute voix fr) et règle le débit pour une diction naturelle ;
 *  · `diviserEnPhrases` découpe le texte en phrases lisibles ;
 *  · `parlerAvecSynchro` lit PHRASE PAR PHRASE (file d'utterances) et
 *    signale la phrase en cours via `onPhrase` dès qu'elle commence →
 *    l'UI surligne la phrase dans le message et affiche le sous-titre
 *    synchronisé. `cancelSpeech` coupe la file entière.
 */

/** Plafond par défaut du texte parlé (les réponses longues ne sont pas
 *  lues intégralement — l'utilisateur lit la suite dans le fil). */
export const PLAFOND_DEFAUT_TTS = 1500;

/** Nettoie un texte markdown pour la lecture vocale : les blocs de code
 *  ne sont pas épelés, les liens gardent leur libellé, la mise en forme
 *  (#, *, _, backticks) disparaît, les espaces sont compactés. */
export function nettoyerPourVoix(texte: string): string {
  return texte
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Tronque proprement à une fin de phrase (.: !? … saut de ligne) sous le
 *  plafond demandé. Sans fin de phrase exploitable : coupe au dernier
 *  espace (jamais en plein mot) avec suspension « … ». */
export function tronquerFinDePhrase(texte: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (texte.length <= maxChars) return texte;
  const coupe = texte.slice(0, maxChars);
  // Dernière fin de phrase dans la portion tronquée (incluse).
  for (let i = coupe.length - 1; i >= 0; i--) {
    const caractere = coupe[i];
    if (caractere === "." || caractere === "!" || caractere === "?" || caractere === "…" || caractere === "\n") {
      const fin = i + 1;
      if (fin > maxChars / 2) return coupe.slice(0, fin).trimEnd();
      break;
    }
  }
  const espace = coupe.lastIndexOf(" ");
  if (espace > maxChars / 2) return `${coupe.slice(0, espace).trimEnd()}…`;
  return `${coupe.trimEnd()}…`;
}

/** Garde SSR/support honnête : true seulement si speechSynthesis existe. */
export function estSyntheseDisponible(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** Arrête toute lecture en cours, file de phrases incluse (no-op sans
 *  garde SSR qui plante). */
export function cancelSpeech(): void {
  phraseAnnulee = true;
  if (!estSyntheseDisponible()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    /* un cancel raté ne doit jamais casser l'UI */
  }
}

/** Lecture vocale en cours ? (garde SSR : false hors navigateur) */
export function isSpeaking(): boolean {
  if (!estSyntheseDisponible()) return false;
  return window.speechSynthesis.speaking || window.speechSynthesis.pending;
}

/* ────────────────────────────────────────────────────────────────────────
 * VOIX NATURELLE — sélection de la meilleure voix fr du navigateur.
 * ──────────────────────────────────────────────────────────────────────── */

/** Scores de qualité des voix (plus haut = plus naturel), par marqueurs
 *  connus des moteurs Windows/macOS/Chrome/Edge. */
const MARQUEURS_VOIX_NATURELLE: ReadonlyArray<{ motif: RegExp; score: number }> = [
  { motif: /natural|naturel/i, score: 100 },
  { motif: /premium|enhanced|neural|studio/i, score: 90 },
  { motif: /google/i, score: 80 },
  { motif: /microsoft/i, score: 70 },
  { motif: /amelie|amélie|thomas|audrey|marie|denise|henri|charlotte/i, score: 60 },
];

/** Meilleure voix française disponible (ou undefined sans synthèse). */
export function choisirVoixNaturelle(): SpeechSynthesisVoice | undefined {
  if (!estSyntheseDisponible()) return undefined;
  const voixFr = window.speechSynthesis.getVoices().filter((voix) => voix.lang?.toLowerCase().startsWith("fr"));
  if (voixFr.length === 0) return undefined;
  let meilleure = voixFr[0];
  let meilleurScore = -1;
  for (const voix of voixFr) {
    let score = 0;
    for (const marqueur of MARQUEURS_VOIX_NATURELLE) {
      if (marqueur.motif.test(voix.name)) {
        score = Math.max(score, marqueur.score);
      }
    }
    // Les voix locales sont plus fiables (pas de latence réseau) : bonus léger.
    if (voix.localService) score += 5;
    if (score > meilleurScore) {
      meilleurScore = score;
      meilleure = voix;
    }
  }
  return meilleure;
}

/* ────────────────────────────────────────────────────────────────────────
 * SYNCHRONISATION — découpage en phrases et lecture calée sur l'écran.
 * ──────────────────────────────────────────────────────────────────────── */

/** Découpe un texte PROPRE en phrases lisibles (les titres « # » deviennent
 *  des phrases indépendantes ; les puces sont des phrases ; jamais une
 *  phrase vide). Une phrase interminable (aucune ponctuation) est tranchée
 *  aux espaces : le calage écran reste lisible, jamais une phrase de 5 min.
 *  Le texte doit être passé par nettoyerPourVoix d'abord. */
export function diviserEnPhrases(texte: string): string[] {
  const phrases: string[] = [];
  let courante = "";
  const pousser = () => {
    if (!courante) return;
    if (courante.length <= 240) {
      phrases.push(courante);
      courante = "";
      return;
    }
    // Phrase interminable : découpe aux espaces (~220 caractères).
    let reste = courante;
    while (reste.length > 240) {
      let coupe = reste.lastIndexOf(" ", 220);
      if (coupe < 120) coupe = 220;
      const morceau = reste.slice(0, coupe).trim();
      if (morceau) phrases.push(morceau);
      reste = reste.slice(coupe).trim();
    }
    if (reste) phrases.push(reste);
    courante = "";
  };
  for (const fragment of texte.split(/(?<=[.!?…])\s+/)) {
    const morceaux = fragment.split(/(?:\n|\s*[•·]\s*)/);
    for (const morceau of morceaux) {
      const propre = morceau.replace(/\s+/g, " ").trim();
      if (!propre) continue;
      courante = courante ? `${courante} ${propre}` : propre;
      if (/[.!?…]$/.test(courante) || courante.length > 260) pousser();
    }
  }
  pousser();
  return phrases.filter((p) => p.length > 0);
}

export interface OptionsSynchro {
  /** Plafond de caractères du texte parlé (défaut PLAFOND_DEFAUT_TTS). */
  maxChars?: number;
  /** Appelée quand une phrase COMMENCE à être lue (index, total, texte) —
   *  le contrat de synchronisation écran (surlignage + sous-titre). */
  onPhrase?: (index: number, total: number, phrase: string) => void;
  /** Appelée à la fin de la lecture (fin naturelle OU annulation OU erreur). */
  onFin?: () => void;
}

/** Garde-fou d'annulation : un cancel pendant la file stoppe tout. */
let phraseAnnulee = false;

/**
 * Lecture SYNCHRONISÉE phrase par phrase : chaque phrase est une utterance
 * distincte ; dès qu'elle commence (ou immédiatement pour la première),
 * `onPhrase` est appelée → l'écran surligne EXACTEMENT ce qui est dit.
 * Retourne false si la synthèse est indisponible (SSR, navigateur sans
 * speechSynthesis) — la réponse reste alors purement textuelle.
 */
export function parlerAvecSynchro(texte: string, options?: OptionsSynchro): boolean {
  if (!estSyntheseDisponible()) return false;
  const propre = nettoyerPourVoix(texte);
  if (!propre) return false;
  const plafond = options?.maxChars ?? PLAFOND_DEFAUT_TTS;
  const texteParle = tronquerFinDePhrase(propre, plafond);
  if (!texteParle) return false;

  const synthese = window.speechSynthesis;
  try {
    synthese.cancel();
  } catch {
    /* ignore */
  }
  phraseAnnulee = false;

  const phrases = diviserEnPhrases(texteParle);
  if (phrases.length === 0) return false;
  const voix = choisirVoixNaturelle();

  const annoncer = (index: number) => {
    if (phraseAnnulee) return;
    options?.onPhrase?.(index, phrases.length, phrases[index]);
  };
  // La première phrase est annoncée IMMÉDIATEMENT : l'écran surligne dès le
  // lancement (l'événement onstart du navigateur peut arriver en retard).
  annoncer(0);

  phrases.forEach((phrase, index) => {
    const utterance = new SpeechSynthesisUtterance(phrase);
    utterance.lang = "fr-FR";
    // Diction naturelle : léger ralentissement sur les phrases longues.
    utterance.rate = phrase.length > 160 ? 0.95 : 1;
    utterance.pitch = 1;
    if (voix) utterance.voice = voix;
    utterance.onstart = () => {
      // Les navigateurs fiables déclenchent onstart phrase par phrase.
      if (index > 0) annoncer(index);
    };
    utterance.onerror = () => {
      /* une phrase ratée n'interrompt pas la lecture des suivantes */
    };
    if (index === phrases.length - 1) {
      utterance.onend = () => options?.onFin?.();
      // Filet : si onend ne survient jamais (navigateur sans events), un
      // timer de sécurité libère l'UI (durée estimée + 5 s de marge).
      const dureeEstimee = (phrase.length / 14) * 1000 + 5000;
      const timer = window.setTimeout(() => {
        if (!window.speechSynthesis.speaking) options?.onFin?.();
      }, dureeEstimee);
      utterance.addEventListener("end", () => window.clearTimeout(timer), { once: true });
    }
    synthese.speak(utterance);
  });
  return true;
}

export interface OptionsParle {
  /** Plafond de caractères (défaut PLAFOND_DEFAUT_TTS). */
  maxChars?: number;
  /** Appelé à la fin de la lecture (fin naturelle OU erreur) — l'UI
   *  retire alors l'indicateur « lecture vocale en cours ». */
  onFin?: () => void;
}

/** Lit un texte en français (voix fr si disponible). Retourne false si la
 *  synthèse est indisponible (SSR, navigateur sans speechSynthesis) — la
 *  réponse reste alors purement textuelle.
 *  (Compat : les anciens appels passent désormais par la lecture
 *  synchronisée — le comportement audible est identique, avec en plus le
 *  calage écran quand l'UI fournit `onPhrase` via parlerAvecSynchro.) */
export function speakFr(texte: string, options?: OptionsParle): boolean {
  return parlerAvecSynchro(texte, { maxChars: options?.maxChars, onFin: options?.onFin });
}
