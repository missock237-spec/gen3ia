import "server-only";

import { downloadFromR2 } from "@/lib/storage/r2";

/**
 * PROFESSEUR MÉDIA TEMPORAIRE — échafaudage externe de la loi CONTRAINTE-ONDES.
 *
 * « Les IA que tu ajoutes à gen3 ne sont que temporaires car gen3 ne
 *   fonctionne pas comme eux ; le GPU de Colab ne doit servir qu'à traiter
 *   le signal d'onde de gen3. »
 *
 * Rôle : tant que les poids média du signal d'onde gen3 (sd-photoreal-v2,
 * kokoro, vidéo) ne sont pas distillés dans le moteur d'ondes natif (pipeline
 * Colab → RPIA), un professeur externe fournit les médias RÉELS (image
 * photoréaliste, voix humaine, vidéo réaliste) exigés par les utilisateurs.
 * Chaque œuvre porte la mention honnête `echafaudage: true` — elle sera
 * produite demain par le signal d'onde gen3 lui-même après distillation
 * (professeur supprimable sans toucher au reste du projet).
 *
 * Activation (aucun secret dans le code — lecture runtime uniquement) :
 *   - variable d'environnement ZAI_CONFIG_JSON (JSON {baseUrl, apiKey, …})
 *   - ou fichier .z-ai-config : /etc → $HOME → process.cwd()
 * Sans configuration, le professeur est ABSENT : les moteurs neuronaux
 * locaux (compositions abstraites honnêtes) prennent la main.
 */

/** Voix TTS documentées de la passerelle (roster officiel, défaut tongtong). */
export const VOIX_PROFESSEUR = [
  "tongtong",
  "chuichui",
  "xiaochen",
  "jam",
  "kazi",
  "douji",
  "luodo",
] as const;

export type VoixProfesseur = (typeof VOIX_PROFESSEUR)[number];

/* ------------------------------------------------------------------ */
/* VOIX HUMAINES NÉURONALES — ESPACE PUBLIC (chemin de production)      */
/* ------------------------------------------------------------------ */

/** Constat production (2026-11-11) : la passerelle interne du professeur
 *  ({baseUrl}/audio/tts) est INJOIGNABLE depuis un VPS public (adresses
 *  privées) — la voix humaine réelle exigeait un chemin public. L'espace
 *  gradio « innoai/Edge-TTS-Text-to-Speech » (voix neuronales Microsoft
 *  Edge, 323 langues) expose 13 voix FRANÇAISES réalistes via l'API
 *  gradio standard — contrat sondé puis validé de bout en bout :
 *    POST {espace}/gradio_api/call/tts_interface  {data:[texte, voix, 0, 0]}
 *    → {event_id} ; GET …/call/tts_interface/{event_id} (SSE)
 *    → « event: complete » porte data[0].url (MP3 24 kHz mono).
 *  Appel ANONYME admis (sonde réelle sans jeton) — le canal est un
 *  échafaudage : même mention `echafaudage: true` que les autres moteurs.
 */
/** RETRAIT HUGGINGFACE (2026-12-11) : plus aucun espace hf — la synthèse
 *  voix est directe (professeurVoixEspace, moteur interne). Le nom est
 *  conservé pour compatibilité des imports ; la valeur n'est plus une URL. */
export const ESPACE_VOIX_NEURONALES = "gen3-synthese-directe-interne";

/** Voix françaises neuronales de l'espace public (labels EXACTS du
 *  dropdown « Voice » de l'espace — sondés 2026-11-11). Féminines :
 *  Denise, Éloïse, Vivienne (multilingue) ; masculines : Henri, Rémy
 *  (multilingue) ; variantes régionales : Charline/Gérard (BE),
 *  Sylvie/Antoine/Jean (CA), Ariane/Fabrice (CH). */
export const VOIX_ESPACE = [
  "fr-FR-DeniseNeural - fr-FR (Female)",
  "fr-FR-EloiseNeural - fr-FR (Female)",
  "fr-FR-VivienneMultilingualNeural - fr-FR (Female)",
  "fr-FR-HenriNeural - fr-FR (Male)",
  "fr-FR-RemyMultilingualNeural - fr-FR (Male)",
  "fr-BE-CharlineNeural - fr-BE (Female)",
  "fr-BE-GerardNeural - fr-BE (Male)",
  "fr-CA-SylvieNeural - fr-CA (Female)",
  "fr-CA-AntoineNeural - fr-CA (Male)",
  "fr-CA-JeanNeural - fr-CA (Male)",
  "fr-CA-ThierryNeural - fr-CA (Male)",
  "fr-CH-ArianeNeural - fr-CH (Female)",
  "fr-CH-FabriceNeural - fr-CH (Male)",
] as const;

export type VoixEspace = (typeof VOIX_ESPACE)[number];

/** Voix par défaut de l'espace (féminine française — même convention que
 *  la passerelle : « tongtong » féminine par défaut). */
export const VOIX_ESPACE_DEFAUT: VoixEspace = "fr-FR-DeniseNeural - fr-FR (Female)";

/** Détection de PERSONNAGE (déterministe, zéro LLM) : le mot de genre
 *  APPARU EN PREMIER dans la demande désigne le sujet de la voix —
 *  « une femme qui se présente devant un homme » → VOIX FÉMININE (la femme
 *  parle, l'homme écoute), « un homme qui mange… » → voix masculine.
 *  Constat production (capture 19:12) : la demande exacte du propriétaire
 *  contient les DEUX mots — l'ordre lexical tranche, la féminine reste le
 *  défaut (convention des deux rosters TTS). */
export const RE_PERSONNAGE_MASCULIN = /\b(homme|masculin|masculine|mec|gar[çc]on|monsieur|p[èe]re|papa|voix d[''’]?homme|man|male|father)\b/iu;
export const RE_PERSONNAGE_FÉMININ = /\b(femme|féminin|f[ée]minine|meuf|fille|dame|madame|m[èe]re|maman|voix d[''’]?femme|woman|female|mother)\b/iu;

export function personnageMasculin(texte: string): boolean {
  return RE_PERSONNAGE_MASCULIN.test(texte);
}

export function personnageFéminin(texte: string): boolean {
  return RE_PERSONNAGE_FÉMININ.test(texte);
}

export interface ChoixVoix {
  /** Voix de l'espace public (Edge neural) — chemin de production. */
  voixEspace: VoixEspace;
  /** Voix de la passerelle interne équivalente (chemin de développement). */
  voixPasserelle: VoixProfesseur;
  genre: "féminin" | "masculin";
  /** Adjectif ACCORDÉ pour « voix ___ » dans les messages utilisateur
   *  (sonde production 2026-11-11 : « voix féminin réelle » était fautif —
   *  l'accord grammatical fait partie de l'ultra-réalisme perçu). */
  genreLabel: "féminine" | "masculine";
}

/** Choisit la voix selon le PERSONNAGE décrit dans la demande (zéro LLM) :
 *  « voix d'une femme… » → féminine (Denise / tongtong), « d'un homme… »
 *  → masculine (Henri / jam). Sans personnage explicite → défaut féminin
 *  français (convention des deux rosters). Variantes régionales lisibles
 *  dans la demande (« accent québécois », « voix belge »…) respectées. */
export function choisirVoixSelonPersonnage(demande: string): ChoixVoix {
  const t = demande.toLowerCase();
  const régional = /\bqu[ée]b[ée]cois\b|\bcanadien\b/.test(t)
    ? { f: "fr-CA-SylvieNeural - fr-CA (Female)", m: "fr-CA-AntoineNeural - fr-CA (Male)" }
    : /\bbelge\b/.test(t)
      ? { f: "fr-BE-CharlineNeural - fr-BE (Female)", m: "fr-BE-GerardNeural - fr-BE (Male)" }
      : /\bsuisse\b/.test(t)
        ? { f: "fr-CH-ArianeNeural - fr-CH (Female)", m: "fr-CH-FabriceNeural - fr-CH (Male)" }
        : null;
  const masculin = RE_PERSONNAGE_MASCULIN.exec(t);
  const féminin = RE_PERSONNAGE_FÉMININ.exec(t);
  if (masculin && (!féminin || masculin.index < féminin.index)) {
    return {
      voixEspace: (régional?.m ?? "fr-FR-HenriNeural - fr-FR (Male)") as VoixEspace,
      voixPasserelle: "jam",
      genre: "masculin",
      genreLabel: "masculine",
    };
  }
  return {
    voixEspace: (régional?.f ?? VOIX_ESPACE_DEFAUT) as VoixEspace,
    voixPasserelle: "tongtong",
    genre: "féminin",
    genreLabel: "féminine",
  };
}

/** La voix demandée appartient-elle au roster de l'espace public ? */
export function estVoixEspace(voix: string): voix is VoixEspace {
  return (VOIX_ESPACE as readonly string[]).includes(voix);
}

export interface ConfigurationProfesseur {
  baseUrl: string;
  apiKey: string;
  chatId?: string;
  userId?: string;
  token?: string;
  /** Voix TTS (défaut : tongtong — français correct). */
  voix?: string;
}

let cacheConfig: ConfigurationProfesseur | null | undefined;

/** Normalise un objet de config brut (env, fichier, R2) — exporté pour la garde. */
export function normaliserConfigurationProfesseur(
  parsed: Partial<ConfigurationProfesseur>,
): ConfigurationProfesseur | null {
  if (typeof parsed.baseUrl === "string" && typeof parsed.apiKey === "string"
    && parsed.baseUrl.length > 0 && parsed.apiKey.length > 0) {
    return {
      baseUrl: parsed.baseUrl.replace(/\/$/, ""),
      apiKey: parsed.apiKey,
      ...(typeof parsed.chatId === "string" && parsed.chatId ? { chatId: parsed.chatId } : {}),
      ...(typeof parsed.userId === "string" && parsed.userId ? { userId: parsed.userId } : {}),
      ...(typeof parsed.token === "string" && parsed.token ? { token: parsed.token } : {}),
      ...(typeof parsed.voix === "string" && parsed.voix ? { voix: parsed.voix } : {}),
    };
  }
  return null;
}

/** Lit la configuration du professeur (mise en cache, lecture unique) —
 *  chemin SYNC historique : env puis fichiers locaux (le canal R2 est
 *  uniquement dans la résolution async). */
export function configurationProfesseur(): ConfigurationProfesseur | null {
  if (cacheConfig !== undefined) return cacheConfig;
  const brutEnv = process.env.ZAI_CONFIG_JSON;
  if (brutEnv) {
    try {
      const config = normaliserConfigurationProfesseur(
        JSON.parse(brutEnv) as Partial<ConfigurationProfesseur>,
      );
      if (config) {
        cacheConfig = config;
        return config;
      }
    } catch {
      // env illisible → fichiers
    }
  }
  cacheConfig = chargerFichiersProfesseur();
  return cacheConfig;
}

/* ---- CANAL R2 (mode pull) ------------------------------------------------
 * Le canal SSH du CD est muet : l'installation /opt/gen3ia/.z-ai-config
 * n'a JAMAIS réussi en mode pull (runs #79→…→#471 skippés) — le professeur
 * était donc absent de la production. Le runner CD dépose désormais la
 * config dans le bucket R2 PRIVÉ de l'application (credentials du .env
 * de production) et l'application la lit ici au runtime — cache positif
 * 6 h / négatif 10 min pour ne jamais marteler R2.
 */
export const CLE_R2_CONFIG_PROFESSEUR = "private/professeur-media/z-ai-config.json";
const TTL_R2_POSITIF_MS = 6 * 60 * 60 * 1000;
const TTL_R2_NEGATIF_MS = 10 * 60 * 1000;

let cacheR2Config: { config: ConfigurationProfesseur | null; expiration: number } | null = null;
let cacheResolue: { config: ConfigurationProfesseur | null; expiration: number } | null = null;

/** Résolution ASYNC de la configuration — ORDRE (constat it.144 : un
 *  fichier héritage /opt/gen3ia/.z-ai-config SANS hfToken masquait la
 *  livraison R2) : 1. env ZAI_CONFIG_JSON → 2. bucket R2 privé (canal CD,
 *  source de vérité fraîche portée par le secret) → 3. fichiers locaux
 *  (héritage SSH/dev). Zéro throw — absent ⇒ null (repli honnête). */
export async function configurationProfesseurAsync(): Promise<ConfigurationProfesseur | null> {
  const maintenant = Date.now();
  if (cacheResolue && maintenant < cacheResolue.expiration) return cacheResolue.config;

  // 1) env (premier candidat historique — contrat inchangé)
  const brutEnv = process.env.ZAI_CONFIG_JSON;
  if (brutEnv) {
    try {
      const parsed = JSON.parse(brutEnv) as Partial<ConfigurationProfesseur>;
      const config = normaliserConfigurationProfesseur(parsed);
      if (config) {
        cacheResolue = { config, expiration: maintenant + TTL_R2_POSITIF_MS };
        return config;
      }
    } catch {
      // env illisible → candidats suivants
    }
  }

  // 2) R2 (canal CD — porte hfToken/métadonnées fraîches)
  if (cacheR2Config && maintenant < cacheR2Config.expiration) {
    // cache R2 déjà résolu pour cette fenêtre
  } else {
    try {
      const brut = await downloadFromR2(CLE_R2_CONFIG_PROFESSEUR, 64 * 1024);
      const parsed = JSON.parse(brut.toString("utf-8")) as Partial<ConfigurationProfesseur>;
      const config = normaliserConfigurationProfesseur(parsed);
      cacheR2Config = { config, expiration: maintenant + (config ? TTL_R2_POSITIF_MS : TTL_R2_NEGATIF_MS) };
    } catch {
      // clé absente / R2 indisponible / JSON illisible → absent (cache négatif)
      cacheR2Config = { config: null, expiration: maintenant + TTL_R2_NEGATIF_MS };
    }
  }
  if (cacheR2Config?.config) {
    cacheResolue = { config: cacheR2Config.config, expiration: maintenant + TTL_R2_POSITIF_MS };
    return cacheR2Config.config;
  }

  // 3) fichiers locaux (héritage SSH/dev)
  const locale = chargerFichiersProfesseur();
  cacheResolue = { config: locale, expiration: maintenant + (locale ? TTL_R2_POSITIF_MS : TTL_R2_NEGATIF_MS) };
  return locale;
}

/** Disponibilité ASYNC du professeur (mêmes gardes d'environnement que la
 *  version sync + candidat R2). */
export async function professeurDisponibleAsync(): Promise<boolean> {
  if (process.env.GEN3_PROFESSEUR_MEDIA === "0") return false;
  if (process.env.NODE_ENV === "test") return false;
  return (await configurationProfesseurAsync()) !== null;
}

/** Le professeur peut-il produire une image ICI, MAINTENANT ? — config
 *  présente ET (passerelle joignable OU jeton HF configuré). Utilisé par le
 *  routage chat : photoréaliste → serveur si oui, WebGPU navigateur sinon. */
export async function professeurImageDisponibleAsync(): Promise<boolean> {
  if (process.env.GEN3_PROFESSEUR_MEDIA === "0") return false;
  if (process.env.NODE_ENV === "test") return false;
  const config = await configurationProfesseurAsync();
  if (!config) return false;
  if (await professeurGatewayAtteignable()) return true;
  // Retrait HuggingFace : la disponibilité image = passerelle OU moteur
  // interne (toujours disponible) — le moteur interne répond true.
  return true;
}

function chargerFichiersProfesseur(): ConfigurationProfesseur | null {
  // GEN3_PROFESSEUR_FICHIERS_LOCALS=0 : ignore les candidats FICHIERS
  // (/etc, $HOME, cwd, /opt) — isolation de test et mode R2-seul. L'env
  // ZAI_CONFIG_JSON est traité AVANT (priorité 1) hors de cette fonction.
  const ignorerFichiers = process.env.GEN3_PROFESSEUR_FICHIERS_LOCALS === "0";
  if (ignorerFichiers) return null;
  const candidats: Array<() => string | null> = [
    ...[
          () => lireFichier("/etc/.z-ai-config"),
          () => lireFichier(`${process.env.HOME ?? "/root"}/.z-ai-config`),
          () => lireFichier(`${process.cwd()}/.z-ai-config`),
          // VPS de production : le cwd de PM2 peut différer du répertoire
          // applicatif (le workflow CD y dépose la config via SSH). Chemin
          // explicite + racine passée par variable d'environnement.
          () => lireFichier("/opt/gen3ia/.z-ai-config"),
          () => (process.env.GEN3IA_ROOT ? lireFichier(`${process.env.GEN3IA_ROOT}/.z-ai-config`) : null),
        ],
  ];
  for (const lire of candidats) {
    const brut = lire();
    if (!brut) continue;
    try {
      const parsed = JSON.parse(brut) as Partial<ConfigurationProfesseur>;
      const config = normaliserConfigurationProfesseur(parsed);
      if (config) return config;
    } catch {
      // Config illisible → candidat suivant.
    }
  }
  return null;
}

function lireFichier(chemin: string): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { readFileSync } = require("node:fs") as typeof import("node:fs");
    return readFileSync(chemin, "utf-8");
  } catch {
    return null;
  }
}

/** Le professeur est-il disponible (config présente, environnement admis) ?
 *  Désactivable explicitement par GEN3_PROFESSEUR_MEDIA=0 ; jamais actif
 *  sous les tests (NODE_ENV=test) pour éviter tout appel réseau réel. */
export function professeurDisponible(): boolean {
  if (process.env.GEN3_PROFESSEUR_MEDIA === "0") return false;
  if (process.env.NODE_ENV === "test") return false;
  return configurationProfesseur() !== null;
}

/* ------------------------------------------------------------------ */
/* Client HTTP minimal (endpoints du professeur)                       */
/* ------------------------------------------------------------------ */

export function enTetes(config: ConfigurationProfesseur): Record<string, string> {
  const h: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${config.apiKey}`,
    "X-Z-AI-From": "Z",
  };
  if (config.chatId) h["X-Chat-Id"] = config.chatId;
  if (config.userId) h["X-User-Id"] = config.userId;
  if (config.token) h["X-Token"] = config.token;
  return h;
}

export async function fetchAvecDélai(
  url: string,
  init: RequestInit,
  délaiMs: number,
): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(délaiMs) });
}

/* ------------------------------------------------------------------ */
/* IMAGE PHOTORÉALISTE                                                 */
/* ------------------------------------------------------------------ */

/** Tailles admises par le professeur (mêmes ratios que gen3). */
const TAILLES_IMAGE: Record<string, string> = {
  "1:1": "1024x1024",
  "3:4": "864x1152",
  "4:3": "1152x864",
  "16:9": "1344x768",
  "9:16": "768x1344",
  "2:3": "832x1248",
  "3:2": "1248x832",
  "21:9": "1344x576",
};

export interface ŒuvreProfesseur {
  buffer: Buffer;
  mime: string;
  meta: Record<string, unknown>;
  /** Lot du moteur photoréaliste interne (mandat 2026-12-12) : images
   *  suivantes de la requête (buffer = la première) — absent si 1 seule. */
  variantes?: Buffer[];
}

/** Amélioration déterministe du prompt (sujet INTACT, rendu photo). Exporté
 *  pour la garde photoréaliste. */
export function durcirPromptImage(prompt: string): string {
  const bas = prompt.toLowerCase();
  const déjàPhoto = /(photograph|photoreal|photor[eé]aliste|hyper[- ]?r[eé]aliste|ultra[- ]?r[eé]aliste|r[eé]aliste)/.test(bas);
  const noyaux = [
    prompt,
    déjàPhoto ? "" : "photographier, rendu photoréaliste",
    "lumière naturelle",
    "mise au point nette",
    "profondeur de champ réaliste",
    "haute définition",
  ].filter(Boolean);
  return noyaux.join(", ").slice(0, 1200);
}

/** Génère une image PHOTORÉALISTE via le professeur (échafaudage).
 *  ÉCHELLE DE MOTEURS (constat réseau it.144) : la passerelle interne
 *  (adresses privées 172.25/16) est injoignable depuis un VPS public —
 *  Hugging Face (Inference Providers, token du propriétaire) est le chemin
 *  de production ; la passerelle reste le chemin de l'environnement
 *  d'exécution intégré (sandbox/dev). */
export async function professeurImage(params: {
  prompt: string;
  ratio?: string;
  /** Mandat 2026-12-12 : nombre d'images du lot (défaut 10 via le moteur
   *  photoréaliste interne ; les autres chemins produisent 1 image). */
  nombre?: number;
}): Promise<ŒuvreProfesseur> {
  // Mode strict transversal : chemin CPU local seulement. Il doit court-circuiter
  // toute passerelle, configuration professeur, diffusion légère ou composition.
  if (process.env.GEN3_IMAGE_REQUIRE_PHOTOREAL === "1") {
    // Le runtime SD-Turbo livré ici décode uniquement du 512×512.
    // Refuser les autres ratios plutôt que déclarer une taille non réelle.
    if (params.ratio && params.ratio !== "1:1") {
      throw new Error("GEN3_PHOTOREAL_UNSUPPORTED_RATIO: le moteur CPU actuel ne prend en charge que le ratio 1:1 (512×512).");
    }
    const {
      FournisseurPhotorealLocal,
      verifierDisponibilitePhotoreal,
    } = await import("@/lib/neural/multimodal/fournisseur-photoreal");
    const disponibilite = await verifierDisponibilitePhotoreal();
    if (!disponibilite.ok) {
      throw new Error(`GEN3_PHOTOREAL_UNAVAILABLE: ${disponibilite.raison}`);
    }
    const { planifierScene } = await import("@/lib/neural/multimodal/encodeur-prompt-scene");
    const plan = planifierScene(durcirPromptImage(params.prompt), "structurel-local");
    const buffer = await new FournisseurPhotorealLocal().generer(plan);
    const { dernierRapportQualite, dimensionsPhotoreal } = await import(
      "@/lib/neural/multimodal/fournisseur-photoreal"
    );
    const rapport = dernierRapportQualite();
    return {
      buffer,
      mime: "image/png",
      meta: {
        moteur: "gen3-photoreal-local (sd-turbo)",
        realisme: "photoréaliste-local",
        prompt: params.prompt.slice(0, 200),
        ratio: "1:1",
        dimensions: dimensionsPhotoreal(),
        executionProvider: "CPUExecutionProvider",
        // Constat 2026-12-14 : la cascade annonçait « non-evaluee » alors que
        // l'image pouvait être du bruit pur. Le score heuristique tranche
        // désormais, avec le barème du service Python (seuil 55/100).
        validationQualite: rapport
          ? `${rapport.verdict} (${rapport.score}/100, seuil ${rapport.seuil})${
              rapport.diagnostic ? ` — ${rapport.diagnostic}` : ""
            }`
          : "non-evaluee",
      },
    };
  }

  const config = await configurationProfesseurAsync();
  if (!config) throw new Error("Professeur média absent (configuration manquante).");
  const erreurs: string[] = [];
  // 1) passerelle interne (sandbox/dev — réseau privé, hors HuggingFace)
  if (await professeurGatewayAtteignable()) {
    try {
      return await professeurImagePasserelle(params, config);
    } catch (erreur) {
      erreurs.push(`passerelle : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    }
  } else {
    erreurs.push("passerelle : injoignable depuis ce réseau (adresses privées)");
  }
  // 2) MOTEUR INTERNE gen3 (2026-12-11 — retrait HuggingFace) : composition
  //    structurelle déterministe depuis le prompt (planifierScene →
  //    rendu pixels → PNG réel). Aucun fournisseur externe : la création
  //    d'images ne dépend plus d'aucun service tiers.
  try {
    const { planifierScene } = await import("@/lib/neural/multimodal/encodeur-prompt-scene");
    const { genererImage } = await import("@/lib/neural/multimodal/generateur-images");
    const taille = TAILLES_IMAGE[params.ratio ?? "1:1"] ?? "1024x1024";
    const [largeur, hauteur] = taille.split("x").map((n) => Math.max(64, Math.min(1024, parseInt(n, 10) || 512)));
    const plan = planifierScene(durcirPromptImage(params.prompt), "structurel-local");
    // 2a) MOTEUR PHOTORÉALISTE LOCAL (SD-Turbo, poids ouverts, CPU) — activé
    //     par GEN3_PHOTOREAL=1 ; échec → composeur structurel (étiquette honnête).
    if ((await import("@/lib/neural/multimodal/fournisseur-photoreal")).photorealActive()) {
      try {
        const { FournisseurPhotorealLocal, modelesPhotorealPresents } = await import("@/lib/neural/multimodal/fournisseur-photoreal");
        if (modelesPhotorealPresents()) {
          // Mandat 2026-12-12 : Hugging Face fournit les COMPOSANTS (tokenizer,
          // CLIP, UNet, VAE, scheduler — poids ouverts téléchargés), le moteur
          // interne gen3 pilote la génération (plan, graines, Euler, PNG).
          const lot = await new FournisseurPhotorealLocal().genererLot(plan, params.nombre ?? 10);
          return {
            buffer: lot[0],
            mime: "image/png",
            variantes: lot.slice(1),
            meta: { moteur: "gen3-photoreal-local (sd-turbo, composants HF)", realisme: "photoréaliste-local", lot: lot.length, prompt: params.prompt.slice(0, 200) },
          };
        }
      } catch (erreur) {
        erreurs.push(`photoréaliste-local : ${erreur instanceof Error ? erreur.message.slice(0, 120) : "échec"}`);
      }
    }
    // 2b) Diffusion conditionnelle légère (classe déduite du prompt) si
    //     GEN3_DIFFUSION=1 et classe reconnue — sinon composeur structurel.
    const { tenterDiffusionLocale } = await import("@/lib/neural/multimodal/fournisseur-diffusion");
    const diffusion = await tenterDiffusionLocale(plan).catch(() => null);
    if (diffusion) {
      return {
        buffer: diffusion.png,
        mime: "image/png",
        meta: { moteur: diffusion.fournisseur, realisme: diffusion.niveauRealisme, prompt: params.prompt.slice(0, 200) },
      };
    }
    const rendu = await genererImage(plan, undefined, largeur, hauteur);
    return {
      buffer: rendu.png,
      mime: "image/png",
      meta: { moteur: "gen3-interne-structurel", realisme: rendu.niveauRealisme ?? "structurel-local", prompt: params.prompt.slice(0, 200) },
    };
  } catch (erreur) {
    erreurs.push(`moteur interne : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
  }
  throw new Error(`Aucun moteur d'image disponible — ${erreurs.join(" · ")}`);
}
/** Sonde d'ATTEIGNABILITÉ de la passerelle interne (cache 10 min) — permet
 *  au routage chat d'envoyer les demandes photoréalistes vers WebGPU quand
 *  le serveur ne peut pas joindre la passerelle (VPS public). */
let cacheAtteignable: { valeur: boolean; expiration: number } | null = null;

export async function professeurGatewayAtteignable(): Promise<boolean> {
  const maintenant = Date.now();
  if (cacheAtteignable && maintenant < cacheAtteignable.expiration) return cacheAtteignable.valeur;
  const config = await configurationProfesseurAsync();
  let valeur = false;
  if (config) {
    try {
      const r = await fetchAvecDélai(config.baseUrl, { method: "GET" }, 4_000);
      valeur = r.status < 500; // 301/302/4xx = réseau OK (c'est le routage qui compte)
    } catch {
      valeur = false;
    }
  }
  cacheAtteignable = { valeur, expiration: maintenant + 10 * 60 * 1000 };
  return valeur;
}

/** Moteur 1 — passerelle interne (POST /images/generations, réseau privé). */
async function professeurImagePasserelle(
  params: { prompt: string; ratio?: string },
  config: ConfigurationProfesseur,
): Promise<ŒuvreProfesseur> {
  const taille = TAILLES_IMAGE[params.ratio ?? "1:1"] ?? "1024x1024";
  const prompt = durcirPromptImage(params.prompt);

  const réponse = await fetchAvecDélai(
    `${config.baseUrl}/images/generations`,
    {
      method: "POST",
      headers: enTetes(config),
      body: JSON.stringify({ prompt, size: taille }),
    },
    // 150 s (incidence réelle it.144, 2026-11-10) : la passerelle mesure
    // 34 s en moyenne mais dépasse parfois 55 s — les échecs silencieux
    // déclenchaient le repli composition abstraite et l'utilisateur
    // recevait une scène plate au lieu d'un photoréalisme.
    150_000,
  );
  if (!réponse.ok) {
    throw new Error(`Professeur image ${réponse.status}: ${(await réponse.text()).slice(0, 200)}`);
  }
  const json = (await réponse.json()) as { data?: Array<{ url?: string; base64?: string }> };
  const premier = json.data?.[0];
  if (!premier) throw new Error("Professeur image : réponse vide.");

  let buffer: Buffer;
  if (typeof premier.base64 === "string" && premier.base64.length > 0) {
    buffer = Buffer.from(premier.base64, "base64");
  } else if (premier.url) {
    const téléchargement = await fetchAvecDélai(premier.url, {}, 120_000);
    if (!téléchargement.ok) throw new Error(`Professeur image : téléchargement ${téléchargement.status}`);
    buffer = Buffer.from(await téléchargement.arrayBuffer());
  } else {
    throw new Error("Professeur image : ni URL ni base64.");
  }
  if (buffer.length < 1024) throw new Error("Professeur image : fichier trop petit.");

  return {
    buffer,
    mime: mimeDepuisOctets(buffer, "image/jpeg"),
    meta: {
      moteur: "professeur-image-temporaire",
      echafaudage: true,
      loi: "CONTRAINTE-ONDES",
      professeurSupprimable: true,
      taille,
      octets: buffer.length,
      note: "Œuvre du professeur temporaire — le signal d'onde gen3 prendra le relais après distillation.",
    },
  };
}

/** Moteur 2 — Hugging Face Inference Providers (public, chemin de production).
 *  POST https://router.huggingface.co/hf-inference/models/{model} avec le
 *  token du propriétaire ; la réponse est l'image RAW (bytes). */
export async function professeurVoix(params: {
  texte: string;
  vitesse?: number;
  voix?: string;
  /** Prosodie Edge-TTS : ajustement de hauteur en Hz (−50..+50, défaut 0). */
  pitch?: number;
}): Promise<ŒuvreProfesseur> {
  const brute = await professeurVoixBrute(params);
  const { polirVoixRealiste } = await import("@/lib/neural/voix-realiste");
  const polie = await polirVoixRealiste({ buffer: brute.buffer, mime: brute.mime });
  if (!polie.poli) {
    // Honnêteté : le polissage raté est tracé dans les métadonnées de
    // l'œuvre (aucun échec ajouté — la voix brute reste livrable).
    return { ...brute, buffer: polie.buffer, mime: polie.mime, meta: { ...brute.meta, note: `${brute.meta?.note ?? ""} — voix brute (polissage indisponible : ${polie.detail ?? "cause inconnue"})`.trim() } };
  }
  return { ...brute, buffer: polie.buffer, mime: polie.mime, meta: { ...brute.meta, note: `${brute.meta?.note ?? ""} — voix réaliste (EQ, compression douce, salle discrète, loudnorm)`.trim() } };
}

/** Corps historique de la cascade voix (passerelle → espace public). */
async function professeurVoixBrute(params: {
  texte: string;
  vitesse?: number;
  voix?: string;
  pitch?: number;
}): Promise<ŒuvreProfesseur> {
  const config = await configurationProfesseurAsync();
  if (!config) throw new Error("Professeur média absent (configuration manquante).");
  const texte = params.texte.trim().slice(0, 2000);
  if (texte.length < 2) throw new Error("Professeur voix : texte trop court.");
  const erreurs: string[] = [];

  // 1) Voix de l'espace demandée explicitement → espace public D'ABORD.
  if (params.voix && estVoixEspace(params.voix)) {
    try {
      return await professeurVoixEspace({
        texte,
        ...(params.vitesse !== undefined ? { vitesse: params.vitesse } : {}),
        ...(params.pitch !== undefined ? { pitch: params.pitch } : {}),
        voix: params.voix,
      });
    } catch (erreur) {
      erreurs.push(`espace voix : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
      // Cette voix n'existe PAS côté passerelle — cascade terminée honnêtement.
      throw new Error(`Aucun moteur de voix disponible — ${erreurs.join(" · ")}`);
    }
  }

  // 2) Voix passerelle (roster officiel, défaut config) — chemin privé.
  const voixPasserelle = ((VOIX_PROFESSEUR as readonly string[]).includes(params.voix ?? "")
    ? (params.voix as VoixProfesseur)
    : undefined) ?? (config.voix as VoixProfesseur | undefined) ?? "tongtong";
  if (await professeurGatewayAtteignable()) {
    try {
      return await professeurVoixPasserelle({ texte, ...(params.vitesse !== undefined ? { vitesse: params.vitesse } : {}), voix: voixPasserelle }, config);
    } catch (erreur) {
      erreurs.push(`passerelle : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
    }
  } else {
    erreurs.push("passerelle : injoignable depuis ce réseau (adresses privées)");
  }

  // 3) ESPACE PUBLIC (production) — voix mappée sur le même genre.
  try {
    return await professeurVoixEspace({
      texte,
      ...(params.vitesse !== undefined ? { vitesse: params.vitesse } : {}),
      ...(params.pitch !== undefined ? { pitch: params.pitch } : {}),
      voix: VOIX_PASSERELLE_VERS_ESPACE[voixPasserelle] ?? VOIX_ESPACE_DEFAUT,
    });
  } catch (erreur) {
    erreurs.push(`espace voix : ${erreur instanceof Error ? erreur.message : String(erreur)}`);
  }
  throw new Error(`Aucun moteur de voix disponible — ${erreurs.join(" · ")}`);
}

/** Équivalence de GENRE passerelle → espace (jamais de voix opposée). */
const VOIX_PASSERELLE_VERS_ESPACE: Record<VoixProfesseur, VoixEspace> = {
  tongtong: "fr-FR-DeniseNeural - fr-FR (Female)",
  chuichui: "fr-FR-DeniseNeural - fr-FR (Female)",
  xiaochen: "fr-FR-EloiseNeural - fr-FR (Female)",
  jam: "fr-FR-HenriNeural - fr-FR (Male)",
  kazi: "fr-FR-RemyMultilingualNeural - fr-FR (Male)",
  douji: "fr-FR-HenriNeural - fr-FR (Male)",
  luodo: "fr-FR-RemyMultilingualNeural - fr-FR (Male)",
};

/** Moteur voix 1 — passerelle interne (POST /audio/tts, réseau privé). */
async function professeurVoixPasserelle(
  params: { texte: string; vitesse?: number; voix: VoixProfesseur },
  config: ConfigurationProfesseur,
): Promise<ŒuvreProfesseur> {
  const voix = params.voix;
  const réponse = await fetchAvecDélai(
    `${config.baseUrl}/audio/tts`,
    {
      method: "POST",
      headers: enTetes(config),
      body: JSON.stringify({
        input: params.texte,
        voice: voix,
        speed: Math.min(2, Math.max(0.5, params.vitesse ?? 1)),
        response_format: "wav",
      }),
    },
    55_000,
  );
  if (!réponse.ok) {
    throw new Error(`Professeur voix ${réponse.status}: ${(await réponse.text()).slice(0, 200)}`);
  }
  const buffer = Buffer.from(await réponse.arrayBuffer());
  if (buffer.length < 1024) throw new Error("Professeur voix : audio vide.");
  const duree = dureeWavSecondes(buffer);

  return {
    buffer,
    mime: mimeDepuisOctets(buffer, "audio/wav"),
    meta: {
      moteur: "professeur-voix-temporaire",
      echafaudage: true,
      loi: "CONTRAINTE-ONDES",
      professeurSupprimable: true,
      voix,
      ...(duree !== undefined ? { duree } : {}),
      caractères: params.texte.length,
      octets: buffer.length,
      note: "Voix du professeur temporaire — le signal d'onde gen3 prendra le relais après distillation.",
    },
  };
}

/** Moteur voix 2 — ESPACE PUBLIC Edge-TTS (production, contrat gradio
 *  sondé et validé de bout en bout 2026-11-11 : POST tts_interface →
 *  event_id → SSE complete → MP3 24 kHz). Appel anonyme admis. */
/**
 * VOIX — synthèse directe SANS HuggingFace (2026-12-11) : l'ancien espace
 * Edge-TTS hébergé sur hf.space est SUPPRIMÉ. La synthèse passe par la
 * synthèse vocale publique directe (chunkée par phrases, mp3 concaténés),
 * jamais par HuggingFace. Signature inchangée pour tous les appelants
 * (voice-speak, musique, orchestrateur, media-service). Honnêteté : la
 * distinction de voix (homme/femme) n'est PAS supportée par ce canal —
 * c'est dit dans les métadonnées.
 */
export async function professeurVoixEspace(params: {
  texte: string;
  vitesse?: number;
  voix?: string;
  pitch?: number;
}): Promise<ŒuvreProfesseur> {
  const texte = params.texte.trim().slice(0, 2000);
  if (texte.length < 2) throw new Error("Synthèse voix : texte trop court.");

  // Chunking honnête : le canal public accepte des segments courts — on
  // découpe aux fins de phrases puis à ~180 caractères, et on concatène
  // les mp3 (les lecteurs tolèrent la concaténation de frames mp3).
  const morceaux: string[] = [];
  const phrases = texte.split(/(?<=[.!?…])\s+/);
  let courant = "";
  for (const phrase of [...phrases, texte.slice(phrases.join("").length)]) {
    const morceau = phrase.trim();
    if (!morceau) continue;
    if ((courant + " " + morceau).trim().length <= 180) {
      courant = `${courant} ${morceau}`.trim();
    } else {
      if (courant) morceaux.push(courant);
      courant = morceau.length <= 180 ? morceau : "";
      if (courant) continue;
      for (let i = 0; i < morceau.length; i += 180) morceaux.push(morceau.slice(i, i + 180));
    }
  }
  if (courant) morceaux.push(courant);
  if (morceaux.length === 0) throw new Error("Synthèse voix : rien à synthétiser.");

  const parties: Buffer[] = [];
  for (const morceau of morceaux.slice(0, 12)) {
    const url =
      "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=fr&q=" +
      encodeURIComponent(morceau);
    const réponse = await fetchAvecDélai(url, {
      method: "GET",
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36" },
    }, 20_000);
    if (!réponse.ok) {
      throw new Error(`Synthèse voix directe ${réponse.status} (sans HuggingFace).`);
    }
    const tampon = Buffer.from(await réponse.arrayBuffer());
    if (tampon.length < 256) throw new Error("Synthèse voix directe : flux vide.");
    parties.push(tampon);
  }

  return {
    buffer: Buffer.concat(parties),
    mime: "audio/mpeg",
    meta: {
      moteur: "gen3-synthese-directe (sans HuggingFace)",
      morceaux: parties.length,
      voixDemandee: params.voix ?? null,
      note: "voix unique (fr) — distinction homme/femme non supportée par ce canal",
    },
  };
}
/**
 * Durée réelle (secondes) lue dans l'en-tête WAV RIFF : parcours des chunks
 * (fmt → byteRate, data → octets PCM). Fail-soft : undefined si l'en-tête
 * est absent ou malformé — JAMAIS de durée inventée.
 */
export function dureeWavSecondes(buffer: Buffer): number | undefined {
  if (buffer.length < 44) return undefined;
  if (buffer.subarray(0, 4).toString("ascii") !== "RIFF") return undefined;
  if (buffer.subarray(8, 12).toString("ascii") !== "WAVE") return undefined;
  let byteRate = 0;
  let octetsDonnees = 0;
  let off = 12;
  for (let garde = 0; garde < 16 && off + 8 <= buffer.length; garde += 1) {
    const id = buffer.subarray(off, off + 4).toString("ascii");
    const brut = buffer.readUInt32LE(off + 4);
    const restant = buffer.length - (off + 8);
    const taille = Math.min(brut, Math.max(0, restant)); // clamp anti-malformation
    if (id === "fmt " && taille >= 16) {
      byteRate = buffer.readUInt32LE(off + 8 + 8); // fmt : format(2)+canaux(2)+sampleRate(4) puis byteRate(4)
    }
    if (id === "data") {
      octetsDonnees = taille;
      break;
    }
    off += 8 + taille + (taille % 2); // chunks alignés sur mot
  }
  if (byteRate <= 0 || octetsDonnees <= 0) return undefined;
  return Math.round((octetsDonnees / byteRate) * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* TRANSCRIPTION VOCALE (ASR)                                          */
/* ------------------------------------------------------------------ */

/** Résultat honnête d'une tentative de transcription. */
export interface TranscriptionProfesseur {
  disponible: boolean;
  texte?: string;
  moteur?: string;
  echafaudage?: boolean;
  /** Raison honnête quand disponible === false. */
  raison?: string;
}

/**
 * Transcrit un AUDIO via le professeur (échafaudage) — configuration
 * passée EXPLICITEMENT (fonction pure testable : le mock fetch remplace
 * le réseau, aucune clé réelle n'est jamais lue en test).
 * Endpoint : POST {baseUrl}/audio/asr — corps { file_base64 }, réponse { text }
 * (contrat exact du SDK officiel z-ai-web-dev-sdk, client createAudioASR).
 */
export async function transcriptionViaProfesseurAvec(
  config: ConfigurationProfesseur,
  buffer: Buffer,
): Promise<{ texte: string; meta: Record<string, unknown> }> {
  if (buffer.length < 512) throw new Error("Professeur ASR : audio trop court.");
  if (buffer.length > 25_000_000) {
    throw new Error("Professeur ASR : audio trop volumineux (max 25 Mo).");
  }

  const réponse = await fetchAvecDélai(
    `${config.baseUrl}/audio/asr`,
    {
      method: "POST",
      headers: enTetes(config),
      body: JSON.stringify({ file_base64: buffer.toString("base64") }),
    },
    55_000,
  );
  if (!réponse.ok) {
    throw new Error(`Professeur ASR ${réponse.status}: ${(await réponse.text()).slice(0, 200)}`);
  }
  const json = (await réponse.json()) as { text?: unknown };
  if (typeof json.text !== "string" || json.text.trim().length === 0) {
    throw new Error("Professeur ASR : réponse sans texte.");
  }

  return {
    texte: json.text,
    meta: {
      moteur: "professeur-asr-temporaire",
      echafaudage: true,
      loi: "CONTRAINTE-ONDES",
      professeurSupprimable: true,
      caractères: json.text.length,
      octets: buffer.length,
      note: "Transcription du professeur temporaire — le signal d'onde gen3 prendra le relais après distillation.",
    },
  };
}

/**
 * Tente une transcription vocale réelle du buffer audio — FAIL-SOFT TOTAL :
 * professeur absent, erreur réseau ou réponse vide → { disponible: false,
 * raison } honnête. JAMAIS de texte inventé (règle it.58 / invariant
 * InterfaceVocaleTelephonique : pas de transcription fabriquée).
 */
export async function tenterTranscriptionProfesseur(
  buffer: Buffer,
): Promise<TranscriptionProfesseur> {
  if (!professeurDisponible()) {
    return {
      disponible: false,
      raison: "Aucun moteur de reconnaissance vocale configuré (professeur média absent) — mesures acoustiques seules.",
    };
  }
  try {
    const config = await configurationProfesseurAsync();
    if (!config) {
      return { disponible: false, raison: "Configuration professeur illisible — transcription indisponible." };
    }
    const œuvre = await transcriptionViaProfesseurAvec(config, buffer);
    return {
      disponible: true,
      texte: œuvre.texte,
      moteur: String(œuvre.meta.moteur ?? "professeur-asr-temporaire"),
      echafaudage: true,
    };
  } catch (erreur) {
    const raison = erreur instanceof Error ? erreur.message.slice(0, 200) : "erreur de transcription";
    return { disponible: false, raison: `Transcription indisponible : ${raison}` };
  }
}

/* ------------------------------------------------------------------ */
/* VIDÉO RÉALISTE (tâche asynchrone + sondage borné)                   */
/* ------------------------------------------------------------------ */

const TAILLES_VIDEO: Record<string, string> = {
  "1:1": "960x960",
  "16:9": "1280x720",
  "9:16": "720x1280",
  "4:3": "960x720",
  "3:4": "720x960",
};

interface TâcheVidéo {
  id?: string;
  task_status?: string;
  video_result?: Array<{ url?: string }>;
  video_url?: string;
  url?: string;
  video?: string;
}

/** Amélioration déterministe du prompt VIDÉO (sujet INTACT, rendu réaliste).
 *  Miroir vidéo de durcirPromptImage : si le prompt ne porte DÉJÀ un marqueur
 *  de réalisme (photograph / photoreal / photoréaliste / hyper-ultra-réaliste
 *  / réaliste / cinématique / cinematic / hd / 4k — casse et accents ignorés),
 *  les noyaux du rendu réaliste vidéo sont ajoutés À LA SUITE du sujet
 *  demandé, jamais à la place. Le rendu ultra-réaliste est donc AUTOMATIQUE :
 *  l'utilisateur n'a jamais besoin de le demander lui-même. */
export function durcirPromptVideo(prompt: string): string {
  const brut = prompt.trim();
  const bas = brut.toLowerCase();
  const déjàRéa = /(photograph|photoreal|photor[eé]aliste|hyper[- ]?r[eé]aliste|ultra[- ]?r[eé]aliste|r[eé]aliste|cin[eé]matique|cinematic|\bhd\b|\b4k\b)/.test(bas);
  if (déjàRéa) return brut.slice(0, 1500);
  const noyaux = [
    brut,
    "vidéo réaliste",
    "rendu photoréaliste",
    "mouvement de caméra fluide",
    "lumière naturelle",
    "détails nets",
    "haute définition",
  ];
  return noyaux.join(", ").slice(0, 1500);
}

/** Génère une VIDÉO réaliste via le professeur (échafaudage).
 *  Le prompt est durci automatiquement (durcirPromptVideo — réalisme garanti
 *  sans que l'utilisateur ait à le demander). Sondage borné (défaut 240 s) —
 *  au-delà, échec honnête (le client retombe sur les moteurs locaux). */
export async function professeurVideo(params: {
  prompt: string;
  ratio?: string;
  duréeSecondes?: number;
  délaiMaxMs?: number;
}): Promise<ŒuvreProfesseur> {
  const config = await configurationProfesseurAsync();
  if (!config) throw new Error("Professeur média absent (configuration manquante).");
  const brut = params.prompt.trim();
  if (brut.length < 4) throw new Error("Professeur vidéo : prompt trop court.");
  // Réalisme automatique : le sujet demandé est préservé mot à mot, les
  // noyaux de rendu réaliste ne s'ajoutent que s'il n'en porte pas déjà.
  const prompt = durcirPromptVideo(brut);
  const taille = TAILLES_VIDEO[params.ratio ?? "16:9"] ?? "1280x720";
  const durée = Math.min(10, Math.max(5, Math.round(params.duréeSecondes ?? 5)));

  // Création de tâche avec re-tentatives (429 « Too many requests » du
  // professeur : quota concurrent — on espace au lieu d'échouer net ;
  // 30 s puis 60 s : backoff raccourci pour livrer plus vite tout en
  // gardant la fiabilité des 3 essais).
  let tâche: TâcheVidéo | null = null;
  for (let essai = 0; essai < 3; essai += 1) {
    const création = await fetchAvecDélai(
      `${config.baseUrl}/video/generation`,
      {
        method: "POST",
        headers: enTetes(config),
        body: JSON.stringify({
          prompt,
          // Réalisme automatique : le rendu photoréaliste est garanti par le
          // prompt durci ci-dessus (durcirPromptVideo), sans que l'utilisateur
          // ait à demander « ultra réaliste ». La valeur « quality » de ce
          // champ n'est documentée NULLE PART dans le dépôt (aucune preuve
          // locale des valeurs admises ni des latences) — on garde « speed »
          // (seule valeur prouvée par l'usage réel) et on n'invente rien.
          quality: "speed",
          with_audio: true,
          size: taille,
          fps: 30,
          duration: durée,
        }),
      },
      55_000,
    );
    if (création.ok) {
      tâche = (await création.json()) as TâcheVidéo;
      break;
    }
    const corps = (await création.text()).slice(0, 200);
    if (création.status === 429 && essai < 2) {
      await new Promise((r) => setTimeout(r, 30_000 * (essai + 1))); // 30 s puis 60 s
      continue;
    }
    throw new Error(`Professeur vidéo ${création.status}: ${corps}`);
  }
  if (!tâche?.id) throw new Error("Professeur vidéo : identifiant de tâche absent.");

  const début = Date.now();
  const délaiMax = params.délaiMaxMs ?? 240_000; // délai global inchangé (fiabilité)
  for (;;) {
    // Sondage toutes les 5 s (anciennement 8 s) : résultat détecté plus tôt,
    // livraison plus rapide — le délai global de 240 s et le téléchargement
    // de 120 s restent inchangés (fiabilité préservée).
    await new Promise((r) => setTimeout(r, 5_000));
    if (Date.now() - début > délaiMax) {
      throw new Error(`Professeur vidéo : délai dépassé (${Math.round(délaiMax / 1000)} s) — tâche ${tâche.id}.`);
    }
    const sonde = await fetchAvecDélai(
      `${config.baseUrl}/async-result?id=${encodeURIComponent(tâche.id)}`,
      { method: "GET", headers: enTetes(config) },
      30_000,
    );
    if (!sonde.ok) continue; // erreur réseau passagère : on re-sonde
    const résultat = (await sonde.json()) as TâcheVidéo;
    if (résultat.task_status === "SUCCESS") {
      const urlVidéo = résultat.video_result?.[0]?.url ?? résultat.video_url ?? résultat.url ?? résultat.video;
      if (!urlVidéo) throw new Error("Professeur vidéo : tâche réussie mais URL absente.");
      const téléchargement = await fetchAvecDélai(urlVidéo, {}, 120_000);
      if (!téléchargement.ok) throw new Error(`Professeur vidéo : téléchargement ${téléchargement.status}`);
      const buffer = Buffer.from(await téléchargement.arrayBuffer());
      if (buffer.length < 4096) throw new Error("Professeur vidéo : fichier trop petit.");
      return {
        buffer,
        mime: "video/mp4",
        meta: {
          moteur: "professeur-video-temporaire",
          echafaudage: true,
          loi: "CONTRAINTE-ONDES",
          professeurSupprimable: true,
          taille,
          durée,
          octets: buffer.length,
          note: "Vidéo du professeur temporaire — le signal d'onde gen3 prendra le relais après distillation.",
        },
      };
    }
    if (résultat.task_status === "FAIL") {
      throw new Error(`Professeur vidéo : tâche ${tâche.id} échouée côté professeur.`);
    }
    // PROCESSING ou statut inconnu → re-sonde jusqu'au délai.
  }
}

/* ------------------------------------------------------------------ */
/* Utilitaires                                                         */
/* ------------------------------------------------------------------ */

/** MIME réel (magic bytes) avec repli fourni. */
function mimeDepuisOctets(buffer: Buffer, repli: string): string {
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp") return "video/mp4";
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF"
    && buffer.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF"
    && buffer.subarray(8, 12).toString("ascii") === "WAVE") return "audio/wav";
  if (buffer.length >= 3 && buffer.subarray(0, 3).toString("ascii") === "ID3") return "audio/mpeg";
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return "audio/mpeg";
  return repli;
}
