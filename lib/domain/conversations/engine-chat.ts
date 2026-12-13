import "server-only";

/**
 * Tour conversationnel « chat » (réponse directe, streaming, vision) et compétence image partagée (génération réelle + persistance R2). Extrait de engine.ts — code déplacé tel quel.
 */

import { buildContextWindow, estimateTokens } from "./context-window";
import { buildFollowUpSuggestions } from "./follow-ups";
import { safeEmitter } from "./stream-events";
import type { ConversationStreamEvent } from "./stream-events";
import type { ConversationMessage } from "./types";
import { detectImageRatio, enhanceImagePrompt, extractImagePrompt } from "@/lib/ai/image-intent";
import { languageDirective } from "@/lib/ai/prompt-enhancer";
// Réflexion profonde (demande produit 2026-11-22) : raisonnement humain en
// 4 phases pour toute tâche + recherche web systématique (module pur).
import { directifReflexionProfonde, evalueDifficulte, estTacheRecherchable } from "@/lib/ai/raisonnement-profond";
import { sectionRestitutionStructuree } from "@/lib/ai/restitution-structuree";
import { RESPONSE_FORMAT_RULES, EXCELLENCE_PAR_DOMAINE, preferFreeForVisibleAnswers } from "@/lib/ai/response-quality";
// it.59 — LA VOCATION DE GEN3 : gen3 sait, à chaque tour, qu'il a été créé
// pour exécuter des tâches dans les 19 domaines (charte, module pur).
import { sectionVocationGen3 } from "@/lib/gen3/vocation";
// it.139 — LA CONDITION PERMANENTE D'EXÉCUTION : gen3 mobilise TOUTES ses
// ressources sans y être invité et réfléchit par lui-même AVANT de résoudre
// (charte, module pur).
import { sectionConditionExecution } from "@/lib/gen3/condition-execution";
import { generate, generateStream } from "@/lib/ai/router";
// Durcissement production — barrière anti-désinformation au niveau des
// agents Studio, désormais appliquée AUSSI au chat principal : grounding
// sémantique inter-conversations (mémoire vérifiable, plancher 0.55) +
// passe de self-review AVANT livraison de la réponse.
import { buildTruthContext } from "@/lib/ai/truth-context";
import { directivePour, finaliserReponse } from "@/lib/domain/responses";
import { reviewVisibleAnswer } from "@/lib/ai/self-review";
import { enregistrerSelfReview } from "@/lib/observability/self-review-metrics";
import { ThinkTagStreamFilter, stripThinkTags } from "@/lib/ai/think-filter";
import { imagesForModel } from "@/lib/ai/vision-input";
import { appendMessage } from "@/lib/chat/repository";
import type { ChatConversation, ChatMessage } from "@/lib/chat/repository";
import { shouldSummarize, summarizeChatConversation } from "@/lib/memory/episodic";
// PARITÉ GEMINI — safety : garde de contenu non fiable câblé dans le chat
// principal (neutralisation/étiquetage AVANT injection au moteur).
import { securiserContexteChat } from "@/lib/security/chat-content-guard";
import type { WorkspaceProject } from "@/lib/domain/projects/repository";
import { attachmentImageCandidates } from "@/lib/files/image-source";
import type { TurnIntent } from "./engine-intent";
import { lirePersonnaliteUtilisateur, sectionPersonnalite } from "./personnalite";
import { effortParameters, historyForModel, withTimeout } from "./engine-turn";
import type { AgentTurnContext, ConversationTurnInput, ConversationTurnResult, ReasoningEffort } from "./engine-turn";

/* ------------------------------------------------------------------ */
/* Tour « chat » — réponse directe                                     */
/* ------------------------------------------------------------------ */

export interface TurnBase extends ConversationTurnInput {
  conversation: ChatConversation;
  project: WorkspaceProject | null;
  userMessage: ConversationMessage;
  priorHistory: ChatMessage[];
  /** Task 141 — agent dédié résolu pour ce tour (null = Gen IA universel). */
  agent?: AgentTurnContext | null;
  /** Contenu réel des fichiers importés (convertis + stockés en base). */
  filesContext?: string;
  /** Contenu réel des liens fournis par l'utilisateur (pages récupérées). */
  webContext?: string;
  /** Fragments pertinents de la base de connaissances du projet. */
  knowledgeContext?: string;
  /** Analyse RÉELLE des médias (audio/vidéo) joints au message courant. */
  mediaAnalysisContext?: string;
  /** Score de complexité évalué par le système d'auto-amélioration. */
  complexityScore?: number;
  /** Skills auto-attribuées pour ce tour (sélection par la demande). */
  skillsSection?: string;
  /** Directives système supplémentaires du tour (ex : Deep Research —
   *  rapport de recherche structuré) — injectées en fin de systemParts. */
  systemDirectiveAppendix?: string;
  /** Parité Gemini — budget de raisonnement réel du tour (composer). */
  reasoningEffort?: ReasoningEffort;
}

export interface TurnContext extends TurnBase {
  intent: TurnIntent;
}

/**
 * Normalise la télémétrie brute du moteur (AIResponse.raw — forme « unknown »
 * par contrat) en payload d'événement turn_telemetry pour le panneau debug.
 * Retourne null si la réponse ne transporte pas de télémétrie langage
 * (ne doit JAMAIS bloquer le tour).
 */
function construireTelemetrie(
  response: { raw?: unknown; latencyMs?: number } | undefined,
): Extract<ConversationStreamEvent, { type: "turn_telemetry" }> | null {
  try {
    const raw = (response?.raw ?? null) as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object" || !("langage" in raw)) return null;
    const langage = (raw.langage ?? {}) as Record<string, unknown>;
    const resonances: Record<string, number> = {};
    for (const [canal, valeur] of Object.entries(
      (raw.resonances ?? {}) as Record<string, unknown>,
    )) {
      if (typeof valeur === "number") resonances[canal] = valeur;
    }
    return {
      type: "turn_telemetry",
      raw: {
        moteur: typeof raw.moteur === "string" ? raw.moteur : "snn",
        intention: typeof raw.intention === "string" ? raw.intention : "inconnue",
        scoreResonance: typeof raw.scoreResonance === "number" ? raw.scoreResonance : 0,
        resonances,
        motsCles: Array.isArray(raw.motsCles)
          ? (raw.motsCles as unknown[]).filter((m): m is string => typeof m === "string").slice(0, 8)
          : [],
        langage: {
          source: typeof langage.source === "string" ? langage.source : "inconnue",
          theme: typeof langage.theme === "string" ? langage.theme : null,
          scoreAppariement:
            typeof langage.scoreAppariement === "number" ? langage.scoreAppariement : null,
          cle: typeof langage.cle === "string" ? langage.cle : null,
          cache: langage.cache === "hit" || langage.cache === "miss" ? langage.cache : null,
        },
        latenceMs: typeof response?.latencyMs === "number" ? response.latencyMs : null,
      },
    };
  } catch {
    return null;
  }
}

/** Compose la réponse média depuis le bloc d'analyse réelle du tour —
 *  mesures + vision linguistique + SEGMENTATION OBJETS/PERSONNES (vision
 *  interne, lignes « Objets et personnes… ») + interprétation professeur
 *  complémentaire (si présente) ; sans aucun contenu au-delà des mesures,
 *  la limite est dite honnêtement (jamais prétendue). */
function composerReponseMedia(bloc: RegExpMatchArray): string {
  const nom = (bloc[1] ?? "média").trim();
  const details = (bloc[2] ?? "")
    .split(/\n\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const mesures = details[0] ?? "";
  const visionLinguistique = details.find((d) => d.startsWith("Vision linguistique :"));
  const interpretation = details.find((d) => d.startsWith("Interprétation complémentaire"));
  // SEGMENTATION OBJETS + PERSONNES POSSIBLES (vision interne) : toutes les
  // lignes du bloc segmentation sont restituées TELLES QUELLES (mesures
  // réelles — régions, %, centres, heuristique honnête).
  const debutObjets = details.findIndex((d) => d.startsWith("Objets et personnes"));
  const objets = debutObjets >= 0 ? details.slice(debutObjets) : [];
  const parties = [`Analyse RÉELLE du média « ${nom} » (mesures du moteur Gen3ia) :`, `• ${mesures}`];
  if (visionLinguistique) parties.push(`• ${visionLinguistique}`);
  if (objets.length > 0) {
    parties.push("", ...objets.map((ligne) => (ligne.startsWith("•") ? ligne : `• ${ligne}`)));
  }
  if (interpretation) parties.push(`• ${interpretation}`);
  else if (objets.length === 0) {
    parties.push(
      "La segmentation des objets n'a pas pu être calculée pour cette image (format non décodable). Au-delà des mesures ci-dessus, je ne prétends pas voir ce que l'image représente — honnêteté moteur.",
    );
  }
  return parties.join("\n");
}

export async function runChatTurn(ctx: TurnContext): Promise<ConversationTurnResult> {
  const onEvent = safeEmitter(ctx.onEvent);
  const streaming = Boolean(ctx.onEvent);
  // PARITÉ GEMINI — budget de raisonnement RÉEL : le niveau choisi dans le
  // composer pilote la fenêtre d'historique, le budget de contexte, le budget
  // temps de génération, la relecture anti-désinformation et la directive de
  // raisonnement (fail-safe : valeur absente/inconnue = équilibre historique).
  const effort = effortParameters(ctx.reasoningEffort);
  // Task 141 — agent dédié : quand l'utilisateur a choisi un agent dans le
  // composer, la charte de CET agent prime sur l'identité universelle (nom,
  // mission, compétences, persona, garde-fous) — les règles de plateforme
  // (formats, médias, honnêteté) restent inchangées et prévalent en dernier.
  // PERSONNALITÉ (défaut Gen3 + personnalisation par utilisateur) : la
  // personnalité EFFECTIVE est lue réellement par utilisateur (fail-soft →
  // personnalité par défaut). Un agent dédié prime sur le TON (sa charte) ;
  // le nom, la longueur et les instructions personnelles restent ceux de
  // l'utilisateur — jamais les règles de plateforme.
  const personnalite = await lirePersonnaliteUtilisateur(ctx.userId);
  const identityPart = ctx.agent
    ? `Tu réponds actuellement sous l'identité de l'agent dédié « ${ctx.agent.name} ». La charte de cet agent prime sur ton identité par défaut — respecte son ton, son périmètre et ses garde-fous tout en gardant toutes tes capacités d'exécution :\n\n${ctx.agent.charter}\n\n${sectionPersonnalite(personnalite, { agentActif: true })}`
    : sectionPersonnalite(personnalite, { agentActif: false });
  // EXIGENCE PRODUCTION (bug « il ignore le fichier et répond selon sa
  // volonté ») : un message avec pièces jointes est traité COMME TEL — la
  // réponse analyse le contenu réel injecté ci-dessous et résout la demande
  // associée au fichier. Même quand le contenu n'a pas pu être chargé
  // (metadata-only), la réponse reste honnête : jamais d'improvisation sur
  // un contenu supposé, jamais de réponse hors sujet.
  const attachmentsPresentes = (ctx.attachments ?? []).filter((a) => Boolean(a.filename || a.path));
  const consigneAttachments = attachmentsPresentes.length > 0
    ? `CONSIGNE IMPÉRATIVE — FICHIERS JOINTS À CE MESSAGE : l'utilisateur a joint ${attachmentsPresentes.length} fichier(s) — ${attachmentsPresentes.map((a) => `« ${a.filename} »`).join(", ")} — et sa demande porte dessus. Ta réponse DOIT : (1) analyser le contenu réel de ces fichiers tel qu'injecté dans le contexte ci-dessus ; (2) résoudre la demande de l'utilisateur en t'appuyant EXCLUSIVEMENT sur ce contenu réel, sans jamais inventer de données ; (3) si le contenu d'un fichier est absent du contexte (chargement impossible), le dire honnêtement et proposer une relance ou l'outil file.read — jamais improviser sur son contenu supposé. Répondre en ignorant les fichiers joints, ou hors de leur contenu réel, est une erreur grave.`
    : "";
  const systemParts = [
    identityPart,
    // Task 52 : contrat de présentation visible (clarté, précision selon le
    // sujet saisi, structure markdown, zéro invention) — aligné sur l'exigence
    // « qualité ChatGPT à chaque requête ».
    RESPONSE_FORMAT_RULES,
    // Curriculum gen3 v4 — exigence de PRÉCISION et de DÉTAIL par domaine
    // entraîné (maths étape par étape, code exécutable, mécanismes sciences,
    // sécurité défensive, chiffres business…) — demande utilisateur directe.
    EXCELLENCE_PAR_DOMAINE,
    // it.59 — LA VOCATION : gen3 SAIT qu'il a été créé pour exécuter des
    // tâches dans les 19 domaines (recherche web → apprentissage avec
    // d'autres IA) — charte injectée à CHAQUE tour conversationnel.
    sectionVocationGen3(),
    // it.139 — LA CONDITION PERMANENTE : TOUTES les ressources déployées
    // d'office (sans demande de l'utilisateur), réflexion autonome AVANT
    // chaque résolution, exigence de réalisme par modalité (texte réfléchi,
    // image photoréaliste, vidéo réaliste, audio réaliste et optimal, tâche
    // externe menée jusqu'à l'objectif).
    sectionConditionExecution(),
    // Compréhension exacte : répondre dans la LANGUE du dernier message.
    languageDirective(ctx.message),
    // Parité Gemini — le budget de raisonnement choisi pilote la réponse.
    effort.directive,
    // Directives supplémentaires du tour (ex : rapport Deep Research).
    ctx.systemDirectiveAppendix ?? "",
    // RÉFLEXION PROFONDE (demande produit 2026-11-22) : toute TÂCHE (pas une
    // salutation) reçoit la directive de raisonnement de type humain —
    // compréhension exhaustive, réflexion multi-angles, vérification contre
    // les faits, synthèse argumentée — graduée par la difficulté du prompt.
    ...(estTacheRecherchable(ctx.message)
      ? [directifReflexionProfonde(evalueDifficulte(ctx.message).niveau)]
      : []),
    // RESTITUTION STRUCTURÉE (demande produit 2026-12-13 : « gen3 manque de
    // raisonnement profond et de structuration de réponse ») : bloc
    // <raisonnement_profond> AFFICHÉ en ouverture des réponses substantielles
    // (3 niveaux : déconstruction & intention, exploration critique &
    // arbitrage, synthèse & levier d'action) + structure de restitution en
    // 4 niveaux (ancrage, architecture visuelle, profondeur, actionnabilité)
    // — graduée par la difficulté, aucune cérémonie pour une demande simple.
    sectionRestitutionStructuree(estTacheRecherchable(ctx.message)
      ? evalueDifficulte(ctx.message).niveau
      : "simple"),
    "La génération d'IMAGES, la production de VIDÉOS, la synthèse d'AUDIOS (moteur audio neural local — composition sonore, pas de parole naturelle) et l'analyse de médias (mesures réelles : format, dimensions, durée, codecs, palette) sont effectuées par la plateforme Gen3ia, jamais par toi dans cette réponse : ne prétends JAMAIS avoir généré un média comme s'il était affiché, et n'invente jamais d'URL.",
    "POLITIQUE UNIVERSELLE (impérative) : la plateforme prend en charge TOUS les types de génération — ne dis JAMAIS qu'elle « ne prend en charge que les images », « ne fait pas d'audio » ou qu'une capacité manque. Si la production n'a pas été déclenchée automatiquement, demande les éléments manquants (ex : le TEXTE à faire entendre pour un audio) ou oriente vers la relance — ne propose JAMAIS un service externe ni un tutoriel à la place d'une capacité de la plateforme.",
    ctx.project?.instructions ? `Instructions du projet « ${ctx.project.name} » :\n${ctx.project.instructions}` : "",
    ctx.project?.privacyRules ? `Règles de confidentialité impératives :\n${ctx.project.privacyRules}` : "",
    // Skills auto-attribuées (skills.sh + plateforme) : sélection déterministe
    // par la demande utilisateur — fail-soft, absent si aucune ne matche.
    ctx.skillsSection ?? "",
    ctx.filesContext ? `Ces contenus proviennent de fichiers importés par l'utilisateur (conversion réelle stockée en base de données) — appuie-toi EXCLUSIVEMENT sur eux pour toute question les concernant, sans jamais inventer de données :${securiserContexteChat("Fichiers importés", ctx.filesContext, true)}` : "",
    consigneAttachments,
    ctx.mediaAnalysisContext ?? "",
    ctx.webContext ? `Ces contenus proviennent de la recherche web RÉELLE effectuée par la plateforme au moment de la demande (liens fournis par l'utilisateur et/ou recherche systématique multi-pages déclenchée pour comprendre ta demande). Appuie-toi sur ces sources pour répondre, cite-les fidèlement, et ne complète JAMAIS par une invention de leur contenu :${securiserContexteChat("Pages web récupérées", ctx.webContext, false)}` : "",
    ctx.knowledgeContext ? `Ces extraits proviennent de la BASE DE CONNAISSANCES du projet (documents indexés par l'utilisateur) — cite-les fidèlement quand ils répondent à la demande et ne complète JAMAIS par une invention de leur contenu :${securiserContexteChat("Base de connaissances", ctx.knowledgeContext, false)}` : "",
  ].filter(Boolean);

  // RESPONSE INTELLIGENCE (demande propriétaire 2026-12-11) : la structure de
  // réponse est choisie AVANT génération (Intent Analyzer → Structure
  // Selector → directive) — le moteur compose déjà structuré, le streaming
  // reste inchangé. La directive guide la forme ; elle ne remplace ni les
  // faits ni les règles d'honnêteté existantes.
  try {
    systemParts.push(directivePour(ctx.message, ctx.attachments?.length ?? 0));
  } catch {
    // fail-soft : sans directive, le tour répond comme avant.
  }

  // VISION : les images réellement jointes au message sont transmises aux
  // modèles vision (parts image_url / blocs image selon le provider) —
  // « que voit-on sur cette photo ? » fonctionne enfin.
  const visionImages = imagesForModel(ctx.attachments);
  // Task 131 — fenêtre glissante de contexte : en dessous du budget, le
  // comportement est STRICTEMENT identique à l'ancien slice des 16 derniers
  // messages (aucune régression pour les conversations courtes). Au-delà, la
  // fenêtre préserve le prompt système (jamais tronqué), les messages les
  // plus récents, l'intention d'origine (premier message utilisateur si
  // possible) et remplace les messages évacués par un résumé déterministe
  // injecté comme message système additionnel (zéro LLM, zéro latence).
  const systemContent = systemParts.join("\n\n");
  // GROUNDING SÉMANTIQUE INTER-CONVERSATIONS (fail-soft total : une panne
  // de l'index vectoriel répond sans mémoire ancienne — jamais de tour
  // bloqué). Seule la partie SÉMANTIQUE est injectée : les échanges récents
  // sont déjà dans l'historique du modèle (doublon inutile sinon).
  let memoireSemantique = "";
  try {
    const truth = await buildTruthContext(ctx.userId, ctx.message, [], { recentLimit: 0, semanticLimit: 6 });
    if (truth.semantic.length > 0) {
      memoireSemantique = [
        truth.instructions,
        "SOUVENIRS PERTINENTS D'AUTRES CONVERSATIONS (indices de contexte — vérifiables par l'utilisateur, jamais des preuves absolues) :",
        ...truth.semantic.map((item) => `- (${item.score.toFixed(2)}) ${item.role}: ${item.preview}`),
      ].join("\n");
    }
  } catch {
    // Pas de mémoire ancienne disponible : le tour répond sans — honnête.
  }
  const recentHistory = historyForModel(ctx.priorHistory, effort.historyLimit);
  const turnTokens =
    estimateTokens(systemContent) +
    estimateTokens(ctx.message) +
    recentHistory.reduce((somme, message) => somme + estimateTokens(message.content), 0);
  let historyMessages = recentHistory;
  let summaryPrefix: string | undefined;
  if (turnTokens > effort.contextBudgetTokens) {
    const window = buildContextWindow({
      systemPrompt: systemContent,
      history: ctx.priorHistory,
      // La place du message courant est réservée au budget de la fenêtre
      // (plancher 2 000 : un message très long ne doit pas vider la fenêtre).
      budgetTokens: Math.max(2_000, effort.contextBudgetTokens - estimateTokens(ctx.message)),
    });
    historyMessages = window.messages.map((message) => ({ role: message.role, content: message.content }));
    summaryPrefix = window.summaryPrefix;
  }
  const requestMessages = [
    ...(systemParts.length > 0
      ? [{ role: "system" as const, content: systemContent }]
      : []),
    ...(summaryPrefix ? [{ role: "system" as const, content: summaryPrefix }] : []),
    ...(memoireSemantique ? [{ role: "system" as const, content: memoireSemantique }] : []),
    ...historyMessages,
    { role: "user" as const, content: ctx.message, ...(visionImages ? { images: visionImages } : {}) },
  ];

  // CANAL DU CONTENU RÉEL AU MOTEUR NEURONAL (réparation artefact) : le
  // moteur Gen3 (SNN interne, unique moteur du projet) ne compose pas depuis
  // le system prompt des messages — il compose depuis le CANAL
  // knowledgeContext (pont connaissances). Le contenu RÉEL des fichiers
  // importés (loadImportedFilesContext) y est désormais UNI à celui de la
  // base de connaissances : « lis ce fichier joint » reçoit la teneur du
  // fichier dans le TEXTE de la réponse, pas seulement dans l'encodage.
  // RECHERCHE WEB TEMPS RÉEL (vérification propriétaire 2026-11-11) : le
  // bloc SOURCÉ (résultats réels du moteur multi-moteurs + pages lues) et
  // le contenu des liens de l'utilisateur subissaient la MÊME cécité —
  // injectés dans le system prompt seulement, jamais lus par le moteur.
  // Ils rejoignent le canal : le pont connaissances cite alors les sources
  // web RÉELLES (titre + URL) — zéro invention, la preuve est en ligne.
  const knowledgeContextUnifie =
    [ctx.filesContext, ctx.knowledgeContext, ctx.webContext].filter(Boolean).join("\n\n---\n\n") || undefined;

  // COMPOSEUR MÉDIA DÉTERMINISTE (constat navigateur 2026-12-11) : une
  // question portant sur une IMAGE JOINTE (« que montre cette image ? »,
  // « décris les objets… ») tombait dans la charte de vocation « rédaction de
  // texte » au lieu du contexte média — le pont connaissances matche trop
  // strictement par mots-clés. Quand l'analyse média d'une image existe et
  // que la demande référence le média, la réponse est composée DIRECTEMENT
  // depuis le bloc média (mesures réelles + interprétation professeur si
  // disponible) — déterministe, honnête, zéro invention.
  const referenceMedia =
    /\b(image|photo|capture|montre|montrer|décris|decris|décrire|decrire|visible|contenu|couleur|couleurs|objets?|analys\w*)\b/i;
  const blocMedia = (ctx.mediaAnalysisContext ?? "").match(/— « ([^»]+) » : ([^\n]+(?:\n  [^\n]+)*)/);
  const compositionMedia =
    ctx.mediaAnalysisContext && referenceMedia.test(ctx.message) && blocMedia
      ? composerReponseMedia(blocMedia)
      : null;

  let content: string;
  let provider: string | undefined;
  let model: string | undefined;
  let usage: { inputTokens: number; outputTokens: number; totalTokens: number } | undefined;
  let generationStatus: "complete" | "failed" = "complete";

  if (compositionMedia) {
    // Réponse média déterministe : émise d'un bloc (persistée + événements).
    content = compositionMedia;
    provider = "gen3ia";
    model = "gen3-snn-v1";
  } else if (streaming) {
    // Streaming réel : chaque fragment est transmis au client au fil de
    // l'arrivée ; le texte complet est ensuite persisté d'un bloc.
    // Filtrage anti-balises de raisonnement (<think>…) : le client ne voit
    // JAMAIS la balise, même coupée entre deux fragments (machine à états).
    const thinkFilter = new ThinkTagStreamFilter();
    await onEvent({ type: "status", phase: "synthesis", label: "L'assistant rédige sa réponse…" });
    let streamedText = "";
    try {
      const response = await withTimeout(
        generateStream(
          {
            task: "chat",
            messages: requestMessages,
            provider: ctx.provider as never,
            model: ctx.model,
            preferFree: preferFreeForVisibleAnswers(),
            knowledgeContext: knowledgeContextUnifie,
            metadata: { userId: ctx.userId, conversationId: ctx.conversationId },
          },
          {
            onDelta: (delta) => {
              const visible = thinkFilter.push(delta);
              if (!visible) return;
              streamedText += visible;
              return onEvent({ type: "message_delta", delta: visible });
            },
          },
        ),
        effort.chatBudgetMs,
        "réponse conversationnelle",
      );
      content = stripThinkTags(response.text);
      provider = response.provider;
      model = response.model;
      usage = response.usage;
      const telemetrie = construireTelemetrie(response);
      if (telemetrie) await onEvent(telemetrie);
    } catch (error) {
      if (streamedText.length > 0) {
        // Flux interrompu en cours de route : le texte partiel déjà affiché
        // est conservé et complété d'une note honnête — jamais de texte perdu.
        content =
          `${streamedText}\n\n_(réponse interrompue — renvoyez votre message pour une réponse complète)_`;
        provider = "gen3ia";
        generationStatus = "failed";
        console.error("[conversation] flux interrompu en cours:", error instanceof Error ? error.message : error);
      } else {
        // Aucun fournisseur n'a pu démarrer : repli sur la réponse classique
        // (sans duplication de texte, rien n'a encore été émis côté client).
        try {
          const response = await withTimeout(
            generate({
              task: "chat",
              messages: requestMessages,
              provider: ctx.provider as never,
              model: ctx.model,
              preferFree: preferFreeForVisibleAnswers(),
              knowledgeContext: knowledgeContextUnifie,
              metadata: { userId: ctx.userId, conversationId: ctx.conversationId },
            }),
            effort.chatBudgetMs,
            "réponse conversationnelle",
          );
          content = stripThinkTags(response.text);
          provider = response.provider;
          model = response.model;
          usage = response.usage;
          const telemetrieRepli = construireTelemetrie(response);
          if (telemetrieRepli) await onEvent(telemetrieRepli);
          await onEvent({ type: "message_delta", delta: content });
        } catch (fallbackError) {
          content =
            "Je n'ai pas réussi à produire une réponse dans le délai imparti (le fournisseur IA est surchargé). " +
            "Réessayez en renvoyant votre message — il reste dans la conversation.";
          provider = "gen3ia";
          generationStatus = "failed";
          console.error("[conversation] échec réponse chat:", fallbackError instanceof Error ? fallbackError.message : fallbackError);
        }
      }
    }
  } else {
    try {
      const response = await withTimeout(
        generate({
          task: "chat",
          messages: requestMessages,
          provider: ctx.provider as never,
          model: ctx.model,
          preferFree: preferFreeForVisibleAnswers(),
          knowledgeContext: knowledgeContextUnifie,
          metadata: { userId: ctx.userId, conversationId: ctx.conversationId },
        }),
        effort.chatBudgetMs,
        "réponse conversationnelle",
      );
      content = stripThinkTags(response.text);
      provider = response.provider;
      model = response.model;
      usage = response.usage;
      const telemetrieNonFlux = construireTelemetrie(response);
      if (telemetrieNonFlux) await onEvent(telemetrieNonFlux);
    } catch (error) {
      // Échec/timeout IA : réponse honnête persistée dans le fil (jamais de 504
      // opaque), l'utilisateur peut renvoyer le message.
      content =
        "Je n'ai pas réussi à produire une réponse dans le délai imparti (le fournisseur IA est surchargé). " +
        "Réessayez en renvoyant votre message — il reste dans la conversation.";
      provider = "gen3ia";
      generationStatus = "failed";
      console.error("[conversation] échec réponse chat:", error instanceof Error ? error.message : error);
    }
  }

  // Garde : une réponse vide (fournisseur défaillant) ne doit jamais être
  // persistée telle quelle — l'utilisateur verrait une bulle fantôme.
  if (!content || !content.trim()) {
    content =
      "Je n'ai pas réussi à produire une réponse dans le délai imparti (le fournisseur IA est surchargé). " +
      "Réessayez en renvoyant votre message — il reste dans la conversation.";
    provider = "gen3ia";
    generationStatus = "failed";
  }

  // SELF-REVIEW DU CHAT PRINCIPAL (barrière anti-désinformation — même
  // niveau que les agents Studio, Task 138 généralisée) : sur une réponse
  // COMPLETE uniquement (un flux interrompu porte déjà sa note honnête),
  // le réviseur indépendant évalue exactitude / complétude / fiabilité /
  // structure et peut CORRIGER la proposition. Budget temps borné
  // (15 s — la latence ne doit pas doubler) ; fail-soft total : toute
  // panne rend la proposition d'origine. En streaming, le message déjà
  // affiché est remplacé par la version retenue via « message_complete »
  // (contrat client : « remplace la version en cours »).
  if (generationStatus === "complete" && effort.selfReview) {
    await onEvent({ type: "status", phase: "synthesis", label: "L'assistant relit sa réponse avant livraison…" });
    const sourcesNote = [
      ctx.filesContext ? "[Fichiers importés par l'utilisateur — fournis au modèle]" : "",
      ctx.knowledgeContext ? "[Base de connaissances du projet — fournie au modèle]" : "",
      ctx.webContext ? "[Pages web réellement récupérées — fournies au modèle]" : "",
      memoireSemantique ? "[Mémoire sémantique d'autres conversations — fournie au modèle]" : "",
    ].filter(Boolean).join(" ") || undefined;
    try {
      const resultat = await withTimeout(
        reviewVisibleAnswer({ question: ctx.message, answer: content, contextNote: sourcesNote }),
        15_000,
        "self-review chat principal",
      );
      enregistrerSelfReview(
        resultat.skipped
          ? { verdict: "conforme", skipped: resultat.skipped }
          : { verdict: resultat.verdict },
      );
      content = resultat.text;
    } catch {
      // Budget dépassé : la proposition d'origine est livrée (jamais de
      // tour perdu pour une relecture), l'incident est compté.
      enregistrerSelfReview({ verdict: "error" });
    }
  }

  // VISION PROFESSEUR (demande 2026-12-11) : l'interprétation du contenu
  // RÉEL de l'image jointe est mesurée dans le contexte média par le
  // professeur vision (IA externe) — le composeur ne la cite pas toujours ;
  // on l'appose explicitement à la réponse pour que l'utilisateur voie ce
  // que gen3 a compris de l'image. Étiquetée honnêtement ; absente quand
  // le professeur n'est pas configuré (mesures locales seules).
  try {
    const blocVision = (ctx.mediaAnalysisContext ?? "").match(
      /Interprétation du contenu \(professeur vision — IA externe\) : ([^\n]+)/,
    );
    const descriptionVision = blocVision?.[1]?.trim();
    if (descriptionVision && !content.includes(descriptionVision.slice(0, 60))) {
      content = `${content}\n\n👁️ Contenu de l'image jointe (professeur vision — IA externe) : ${descriptionVision}`;
    }
  } catch {
    // fail-soft : la réponse reste inchangée
  }

  // RESPONSE INTELLIGENCE — finalisation : normalisation markdown +
  // déduplication EXACTE (hors code) + validation structurelle journalisée.
  // Forme uniquement : aucun chiffre, source, code ou sens n'est altéré.
  // Le composeur média déterministe est déjà structuré — il n'est pas
  // ré-optimisé (son texte est canonique).
  if (!compositionMedia) {
    try {
      const finalisee = finaliserReponse(content, ctx.message, ctx.attachments?.length ?? 0);
      content = finalisee.texte;
    } catch {
      // fail-soft : la réponse d'origine est livrée.
    }
  }

  const assistantMessage = await appendMessage({
    conversationId: ctx.conversationId,
    userId: ctx.userId,
    role: "assistant",
    content,
    provider,
    model,
    generationStatus,
    usage,
    // Task 141 — traçabilité de l'agent dédié du tour + suggestions de
    // suivi cliquables (heuristique déterministe, cf. follow-ups.ts).
    ...(ctx.agent ? { agentId: ctx.agent.id, agentName: ctx.agent.name } : {}),
    ...(generationStatus === "complete" ? { suggestions: buildFollowUpSuggestions(ctx.message, content) } : {}),
  });
  await onEvent({ type: "message_complete", message: assistantMessage });

  // RÉSUMÉ ÉPISODIQUE (fire-and-forget, jamais bloquant) : tous les 8 messages
  // d'une conversation, un résumé compact est généré et archivé comme souvenir
  // « decision » lié à la conversation — cohérence long terme sans saturer le
  // SNN, rappelable par la recherche sémantique.
  try {
    const nbMessages = ctx.priorHistory.length + 2;
    if (shouldSummarize(nbMessages)) {
      void summarizeChatConversation({
        userId: ctx.userId,
        conversationId: ctx.conversationId,
        history: [
          ...ctx.priorHistory.slice(-23).map((message) => ({
            role: message.role as "user" | "assistant",
            content: message.content,
          })),
          { role: "user", content: ctx.message },
          { role: "assistant", content },
        ],
      });
    }
  } catch {
    // Le résumé est un gain, jamais une dépendance.
  }

  return {
    conversationId: ctx.conversationId,
    userMessage: ctx.userMessage,
    assistantMessage,
    artifacts: [],
    approvals: [],
    intent: ctx.intent,
  };
}

/* ------------------------------------------------------------------ */
/* Tour « image » — génération réelle (Agnes AI) + artefact            */
/* ------------------------------------------------------------------ */

/**
 * Compétence image Gen3ia : le prompt de l'utilisateur est analysé puis
 * amélioré par LLM (sujet INTACT, rendu optimisé ultra réaliste), puis la
 * génération réelle est déléguée à Agnes AI en 2K (détail supérieur).
 * L'amélioration n'est JAMAIS bloquante (repli : prompt d'origine) et la
 * durée totale reste sous le budget de la fonction serverless (60 s).
 *
 * Persistance (Task 45) : l'URL d'Agnes est TEMPORAIRE — l'image est donc
 * copiée dans le stockage de l'utilisateur (R2, chemin « permanent »
 * compatible avec /api/storage/permanent) ou, sans R2 et si la taille le
 * permet, inline en data URI. Le téléchargement reste possible après
 * expiration de l'URL d'origine.
 */
export async function produceConversationImage(
  ctx: Pick<TurnContext, "message" | "userId">,
  plannedPrompt?: string,
  onProgress?: (event: { label: string; stage: string; percent: number }) => Promise<void> | void,
): Promise<{ imageUrl: string; model: string; storagePath?: string; inlineDataUrl?: string; echafaudage?: boolean; erreurProfesseur?: string }> {
  const rawPrompt =
    typeof plannedPrompt === "string" && plannedPrompt.trim().length >= 3
      ? plannedPrompt.trim().slice(0, 4000)
      : extractImagePrompt(ctx.message);
  // Brief visuel déterministe (moteur local — sujet intact).
  await onProgress?.({ label: "Préparation du brief visuel…", stage: "enhance", percent: 15 });
  const prompt = enhanceImagePrompt(rawPrompt);
  await onProgress?.({ label: "Génération neuronale en cours…", stage: "generating", percent: 40 });
  // GÉNÉRATION NEURONALE LOCALE : les imageurs externes (Agnes/HF) ont été
  // SUPPRIMÉS du projet sur demande de l'utilisateur. La composition est
  // calculée par le moteur Gen3 depuis l'état réel du cerveau et archivée
  // en R2 permanent par le service média.
  const { genererVisuelNeuralEtPersister } = await import("@/lib/neural/media-service");
  const image = await genererVisuelNeuralEtPersister({
    userId: ctx.userId,
    prompt,
    ratio: detectImageRatio(ctx.message),
  });
  await onProgress?.({ label: "Enregistrement sécurisé de l'image…", stage: "persisting", percent: 80 });
  return {
    imageUrl: image.url,
    // Modèle RÉEL (traçabilité honnête) : professeur temporaire ou moteur
    // neuronal abstrait — le message du fil s'adapte au moteur effectif.
    model: typeof image.meta?.moteur === "string" ? image.meta.moteur : "gen3-snn-v1",
    ...(typeof image.meta?.echafaudage === "boolean" ? { echafaudage: image.meta.echafaudage } : {}),
    ...(typeof image.meta?.erreurProfesseur === "string"
      ? { erreurProfesseur: image.meta.erreurProfesseur as string }
      : {}),
  };
}


/**
 * Dernière image exploitable de la conversation (édition sans pièce
 * jointe) : on scanne l'historique depuis la fin — un message assistant
 * portant une imageUrl (image générée) ou un message avec attachment image
 * pourvu d'une ressource (path R2 ou URL). Retourne null si aucune.
 */
export function findLastConversationImage(history: ChatMessage[]): string | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (!message) continue;
    if (message.imageUrl && (message.imageUrl.startsWith("data:image/") || /^https?:\/\//i.test(message.imageUrl))) {
      return message.imageUrl;
    }
    for (const attachment of message.attachments ?? []) {
      const candidates = attachmentImageCandidates(attachment);
      if (candidates.length > 0) return candidates[0] as string;
    }
  }
  return null;
}
