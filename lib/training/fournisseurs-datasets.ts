/* ------------------------------------------------------------------ */
/* FOURNISSEURS DE DATASETS GRATUITS — entraînement des modèles IA       */
/* utilisateurs (demande propriétaire 2026-12-17)                        */
/* ------------------------------------------------------------------ */
/* Les utilisateurs entraînent leurs modèles IA dans l'Atelier gen3      */
/* (Studio d'entraînement). Cette bibliothèque référence les 10          */
/* fournisseurs de datasets publics et GRATUITS retenus pour couvrir     */
/* toutes les modalités d'entraînement : texte, conversations, code,     */
/* voix, image, tabulaire et web.                                        */
/*                                                                       */
/* HONNÊTETÉ : chaque entrée pointe vers la SOURCE OFFICIELLE réelle,    */
/* sa licence documentée et son mode d'accès concret. Aucun dataset      */
/* n'est répliqué ni inventé ici — l'import Hub de l'Atelier et le       */
/* worker d'entraînement récupèrent les données à la demande. Les        */
/* ordres de grandeur sont ceux publiés par les fournisseurs             */
/* (vérifiés à l'écriture, modifiables sans risque : champ descriptif).  */

/** Modalités d'entraînement couvertes par les fournisseurs référencés. */
export type ModaliteDataset =
  | "texte"
  | "conversations"
  | "code"
  | "audio"
  | "image"
  | "tabulaire"
  | "web";

export const MODALITES_DATASETS: readonly ModaliteDataset[] = [
  "texte",
  "conversations",
  "code",
  "audio",
  "image",
  "tabulaire",
  "web",
];

/** Un fournisseur de datasets gratuit, tel qu'affiché à l'utilisateur. */
export interface FournisseurDatasets {
  /** Identifiant stable (clé d'API, filtres UI, choix d'entraînement). */
  id: string;
  /** Nom officiel du fournisseur (tel qu'il se présente). */
  nom: string;
  /** Page officielle du catalogue de datasets. */
  url: string;
  /** Licence réelle telle que documentée par le fournisseur. */
  licence: string;
  /** Modalités d'entraînement couvertes. */
  modalites: ModaliteDataset[];
  /** Ordre de grandeur public annoncé par le fournisseur. */
  volume: string;
  /** Couverture linguistique. */
  langues: string;
  /** Mode d'accès concret (hub, CLI, dumps, API…). */
  acces: string;
  /** Pourquoi ce fournisseur, en une phrase. */
  description: string;
  /** Pour quels entraînements l'utiliser dans l'Atelier. */
  usages: string[];
}

/* ------------------------------------------------------------------ */
/* LES 10 FOURNISSEURS GRATUITS (sources officielles, accès public)      */
/* ------------------------------------------------------------------ */

export const FOURNISSEURS_DATASETS: readonly FournisseurDatasets[] = [
  {
    id: "huggingface-datasets",
    nom: "Hugging Face Datasets",
    url: "https://huggingface.co/datasets",
    licence: "Variable : chaque dataset publie sa licence (MIT, Apache 2.0, CC, Llama…)",
    modalites: ["texte", "conversations", "code", "audio", "image", "tabulaire"],
    volume: "Des centaines de milliers de datasets publics",
    langues: "Multilingue (100+ langues)",
    acces: "Hub web, bibliothèque Python `datasets` (load_dataset), API REST",
    description:
      "Le plus grand hub de datasets ML au monde : NLP, conversations, code, audio, images et tabulaire. La référence de facto pour le fine-tuning.",
    usages: [
      "SFT de chatbots et assistants",
      "Pré-entraînement et entraînement continu",
      "Import Hub intégré à l'Atelier gen3 (datasets/formats Hub)",
    ],
  },
  {
    id: "kaggle-datasets",
    nom: "Kaggle Datasets",
    url: "https://www.kaggle.com/datasets",
    licence: "Variable selon le dataset (open data majoritaire)",
    modalites: ["tabulaire", "image", "texte"],
    volume: "Des dizaines de milliers de jeux de données publics",
    langues: "Multilingue",
    acces: "Web + CLI officielle `kaggle datasets download`",
    description:
      "Jeux de données prêts à l'emploi issus des compétitions et de la communauté : propres, documentés, souvent accompagnés de benchmarks.",
    usages: [
      "Classification et régression tabulaires",
      "Vision par ordinateur (compétitions reconnues)",
      "Prototypes d'entraînement rapides",
    ],
  },
  {
    id: "common-crawl",
    nom: "Common Crawl",
    url: "https://commoncrawl.org/get-started",
    licence: "Corpus web ouvert (métadonnées CC0 ; contenu des pages selon leurs droits)",
    modalites: ["web", "texte"],
    volume: "Des centaines de milliards de pages cumulées (plusieurs pétaoctets)",
    langues: "Multilingue (web mondial)",
    acces: "Fichiers WARC/WAT/WET en téléchargement direct + index CDX consultable",
    description:
      "Le corpus d'exploration du web le plus utilisé : la matière première brute dont sont tirés la plupart des grands corpus de pré-entraînement.",
    usages: [
      "Corpus de pré-entraînement LLM après filtrage qualité",
      "Minage de texte à grande échelle",
      "Construction de datasets personnalisés par domaine",
    ],
  },
  {
    id: "wikimedia-dumps",
    nom: "Wikimedia Dumps (Wikipédia)",
    url: "https://dumps.wikimedia.org",
    licence: "CC BY-SA (textes des wikis)",
    modalites: ["texte"],
    volume: "300+ éditions linguistiques, dumps complets réguliers",
    langues: "Multilingue (300+ langues)",
    acces: "Dumps XML/SQL publics (dumps.wikimedia.org) + API MediaWiki",
    description:
      "L'encyclopédie libre complète, téléchargeable en entier : un socle factuel propre et citable pour toute base de connaissances.",
    usages: [
      "Base de connaissances encyclopédique multilingue",
      "Corpus de pré-entraînement et RAG",
      "Extraction de faits structurés",
    ],
  },
  {
    id: "the-pile",
    nom: "The Pile (EleutherAI)",
    url: "https://pile.eleuther.ai",
    licence: "Composée de 22 sous-corpus sous leurs licences respectives (documentées)",
    modalites: ["texte", "code"],
    volume: "825 Gio · 22 sous-corpus",
    langues: "Anglais dominant",
    acces: "Téléchargement direct + miroirs publics",
    description:
      "Le corpus académique de référence pour l'entraînement de modèles de langage ouverts (GPT-Neo, GPT-J) : sources hétérogènes documentées une à une.",
    usages: [
      "Pré-entraînement de LLM",
      "Benchmarks de perplexité comparables",
      "Études sur la composition des données",
    ],
  },
  {
    id: "redpajama",
    nom: "RedPajama-Data (Together AI)",
    url: "https://github.com/togethercomputer/RedPajama-Data",
    licence: "Ouverte : pipeline Apache 2.0 ; données selon leurs sources d'origine",
    modalites: ["texte"],
    volume: "V1 : 1,2 trillion de tokens · V2 : 30+ milliards de pages web",
    langues: "Anglais dominant",
    acces: "GitHub (scripts de préparation) + téléchargement direct",
    description:
      "La reproduction ouverte et documentée du recette de pré-entraînement LLaMA : corpus filtrés, dédupliqués, avec annotations de qualité.",
    usages: [
      "Réplication ouverte d'un pré-entraînement type LLaMA",
      "Corpus filtrés pour l'entraînement continu",
      "Entraînement de modèles à moindre coût",
    ],
  },
  {
    id: "common-voice",
    nom: "Mozilla Common Voice",
    url: "https://commonvoice.mozilla.org",
    licence: "CC0 (audio et textes)",
    modalites: ["audio"],
    volume: "Plus de 20 000 heures validées",
    langues: "100+ langues",
    acces: "Téléchargement par langue après inscription gratuite + API",
    description:
      "Voix contributives validées par la communauté : la plus grande base audio libre pour entraîner la compréhension et la production de la parole.",
    usages: [
      "Reconnaissance vocale (ASR)",
      "Synthèse de voix (TTS)",
      "Modèles vocaux multilingues et accentuels",
    ],
  },
  {
    id: "laion",
    nom: "LAION-5B",
    url: "https://laion.ai/projects/laion-5b/",
    licence: "CC-BY 4.0 pour les métadonnées ; images selon leurs droits respectifs",
    modalites: ["image", "texte"],
    volume: "5,85 milliards de paires image-texte",
    langues: "Multilingue (légendes détectées)",
    acces: "Métadonnées Parquet en téléchargement + liens vers les sources",
    description:
      "Les paires image-texte qui ont permis l'entraînement ouvert des modèles texte→image (Stable Diffusion) et des aligneurs CLIP.",
    usages: [
      "Modèles texte→image",
      "Alignement multimodal (CLIP)",
      "Filtrage esthétique et qualité",
    ],
  },
  {
    id: "the-stack-v2",
    nom: "The Stack v2 (BigCode)",
    url: "https://huggingface.co/datasets/bigcode/the-stack-v2",
    licence: "The Stack v2 : opt-out des auteurs respecté (sources Software Heritage)",
    modalites: ["code"],
    volume: "Des centaines de téraoctets de code, 600+ langages de programmation",
    langues: "Langages de programmation (600+)",
    acces: "Hub Hugging Face, sous-ensembles par licence et par langage",
    description:
      "Le corpus de code source de référence (projet BigCode) : sous-ensembles dédupliqués par licence pour entraîner des modèles de programmation en conformité.",
    usages: [
      "Modèles de code (complétion, révision)",
      "Agent de programmation gen3",
      "Fine-tuning sur un langage ciblé",
    ],
  },
  {
    id: "openassistant",
    nom: "Open Assistant (OASST2)",
    url: "https://huggingface.co/datasets/OpenAssistant/oasst2",
    licence: "Apache 2.0",
    modalites: ["conversations", "texte"],
    volume: "Des dizaines de milliers de conversations annotées humainement",
    langues: "Multilingue",
    acces: "Hub Hugging Face (JSONL/Parquet)",
    description:
      "Conversations d'assistant produites et annotées par des humains (projet LAION) : dialogues, classements de réponses et arbres de conversation.",
    usages: [
      "SFT de chatbots conversationnels",
      "Entraînement aux préférences (RLHF/DPO)",
      "Assistants multilingues",
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Helpers (API du module)                                              */
/* ------------------------------------------------------------------ */

/** Liste complète des fournisseurs (copie défensive légère). */
export function listerFournisseursDatasets(): FournisseurDatasets[] {
  return FOURNISSEURS_DATASETS.map((f) => ({ ...f, modalites: [...f.modalites], usages: [...f.usages] }));
}

/** Fournisseurs couvrant une modalité donnée (entraînement ciblé). */
export function fournisseursParModalite(modalite: ModaliteDataset): FournisseurDatasets[] {
  return listerFournisseursDatasets().filter((f) => f.modalites.includes(modalite));
}

/** Recherche par identifiant ou par nom (insensible à la casse). */
export function trouverFournisseurDatasets(idOuNom: string): FournisseurDatasets | undefined {
  const cle = idOuNom.trim().toLowerCase();
  if (!cle) return undefined;
  return listerFournisseursDatasets().find(
    (f) => f.id.toLowerCase() === cle || f.nom.toLowerCase() === cle,
  );
}
