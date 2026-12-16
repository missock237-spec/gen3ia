import "server-only";

/**
 * Moteur conversationnel — chaque tour de conversation peut être :
 *  - une réponse directe (chat) ;
 *  - une demande d'image (génération réelle Agnes AI) ;
 *  - un PLAN d'exécution : compréhension → plan → outils → approbation →
 *    exécution → résultat/artefacts, avec validations humaines inline.
 *
 * Aucun outil sensible ne s'exécute sans une Approval explicite : les étapes
 * à risque (high/critical) sont mises en attente (« awaiting ») et une carte
 * de validation est créée dans la conversation.
 */

import { detectAgentIntent } from "./agent-intents";
import { detectAppCreationIntent, detectChartIntent } from "./artefact-apps";
import { detectScheduleIntent, detectServiceControlIntent, detectWorkflowIntent } from "./service-intents";
import { safeEmitter } from "./stream-events";
import { assessComplexity, buildEvolutionContext, buildRunHistoryContext } from "@/lib/ai/auto-improvement";
import { evalueDifficulte } from "@/lib/ai/raisonnement-profond";
import { detectAmbiguitySignals, deterministicClarifyingQuestion, markClarification, resolveClarifiedObjective } from "@/lib/ai/clarification-followup";
// COMPRÉHENSION PRÉCISE DES CRÉATIONS APP/SITE (demande propriétaire
// 2026-12-16) : analyse de chaque intervention (type de produit, plateforme,
// domaine, fonctionnalités), reformulation fidèle, questions de clarification
// ciblées, plans détaillés calculés (zéro LLM) et suivi contextuel.
import {
  analyserIntentionCreation,
  estDemandePlanExplicite,
  informationsManquantes,
  questionsDeClarification,
  resoudreCreationDepuisContexte,
} from "@/lib/ai/creation-intent";
import { planEnMarkdown, planifierCreation } from "@/lib/ai/creation-plan";
// COMPRÉHENSION TOTALE DU BESOIN (demande propriétaire 2026-12-16 : « gen3
// doit savoir avec précision ce que l'utilisateur a besoin ou veut ») :
// décomposition déterministe de CHAQUE intervention (action, livrable,
// contraintes, audience, urgence), reformulation fidèle, question cible
// unique quand le besoin est vague, et rappels des précisions énoncées plus tôt.
import { analyserBesoin, enrichirUnderstanding, estBesoinVague, questionCibleBesoin, rappelsDuContexte } from "@/lib/ai/analyse-besoin";
import { looksLikeExplicitDrawingRequest, looksLikeImageRequest } from "@/lib/ai/image-intent";
import { enhancePromptForExecution, languageDirective } from "@/lib/ai/prompt-enhancer";
import { looksLikeAssessmentRequest } from "@/lib/ai/assessment-intent";
import { appendMessage, getConversation, listMessages } from "@/lib/chat/repository";
import type { ChatConversation } from "@/lib/chat/repository";
import { hasImageAttachment, shouldRouteImageEdit } from "@/lib/domain/conversations/image-intent";
import { loadWebPageContext } from "@/lib/domain/conversations/web-context";
import {
  besoinRechercheTempsReel,
  contexteRechercheTempsReel,
  DIRECTIVE_TEMPS_REEL,
} from "@/lib/domain/conversations/recherche-temps-reel";
import { loadSystematicResearchContext, RECHERCHE_SYSTEMATIQUE_BUDGET_MS } from "@/lib/domain/conversations/recherche-systematique";
import { getProject } from "@/lib/domain/projects/repository";
import { runAIJSON } from "@/lib/engines/ai-engine";
import { loadImportedFilesContext } from "@/lib/files/import";
import { detectApiProvisioning, extractApiPathFromMessage, extractApiUsageName } from "@/lib/integrations/custom-apis/detect";
import { listEnabledCustomApis } from "@/lib/integrations/custom-apis/repository";
import type { CustomApiRecord } from "@/lib/integrations/custom-apis/repository";
import { describeServersForPrompt } from "@/lib/integrations/mcp/service";
import { buildKnowledgeContext, shouldSearchKnowledge } from "@/lib/knowledge/chat-context";
import { resolveKnowledgeScope, searchKnowledge } from "@/lib/knowledge/search";
import { construireContexteAnalyseMedias } from "@/lib/media/analyze";
import { runApiProvisioningTurn, runAppTurn, runChartTurn } from "./engine-apps";
import { findLastConversationImage, runChatTurn } from "./engine-chat";
import type { TurnBase } from "./engine-chat";
import { IntentSchema, buildIntentSystemPrompt, detectExplicitToolIntent, extractApiUrlFromMessage, extractSearchQuery } from "./engine-intent";
import type { ExplicitToolIntent, TurnIntent } from "./engine-intent";
import { runImageEditTurn, runImageTurn, runVoixTurn, runMusiqueTurn, runSonTurn, looksLikeDemandeMusique, looksLikeDemandeSon, looksLikeVoixHumaineRequest, intentionMédiaÉtiquetée } from "./engine-media";
import { runEvaluationTurn } from "./engine-evaluation";
// ENTRAÎNEMENT DEPUIS LE CHAT — entrée UNIQUE (demande utilisateur) : les
// messages « apprends que / retiens que / entraîne-toi » entraînent
// réellement le cortex via l'outil brain.train.
import { estIntentionEntrainement, runTrainingTurn } from "./engine-training";
// PARITÉ GEMINI — Deep Research gen3 : plan déterministe multi-axes,
// recherches web réelles par axe, pages ouvertes, rapport structuré sourcé.
import { estDemandeRechercheApprofondie, runResearchTurn } from "./engine-research";
import { forcePlanDocumentaireSiExplicite, runPlanTurn } from "./engine-plan";
import { runAgentIntentTurn, runScheduleIntentTurn, runServiceControlTurn, runWorkflowIntentTurn } from "./engine-services";
import { conversationToolCatalog } from "./engine-tools";
import { INTENT_BUDGET_MS, attachmentsContext, loadTurnAgent, withTimeout } from "./engine-turn";
// FIX 2026-12-15 (mandat « gen3 doit lire les documents ») : le contenu RÉEL
// des pièces jointes est chargé et injecté dans le tour (jusqu'ici seules les
// métadonnées arrivaient au modèle — le chargeur existait mais était orphelin).
import { chargerContenuPiecesJointesChat } from "@/lib/files/attachment-context";
import type { ConversationTurnInput, ConversationTurnResult } from "./engine-turn";
import { runAI } from "@/lib/engines/ai-engine";

/* ------------------------------------------------------------------ */
/* Surface publique — préservée à l'identique (réexports des modules).   */
/* Aucun importeur du moteur ne change.                                  */
/* ------------------------------------------------------------------ */

export {
  conversationToolCatalog,
  CONVERSATION_EXECUTION_POLICY,
  stepRequiresApproval,
  estimatedCostForTool,
  dataScopeForTool,
  condenseToolOutput,
} from "./engine-tools";
export type { ToolCatalogEntry } from "./engine-tools";
export {
  extractEmailSubject,
  extractEmailText,
  detectExplicitToolIntent,
  extractDocumentTitle,
  extractDocumentFormat,
  extractApiUrlFromMessage,
  looksLikeDirectApiCall,
  detectApiWriteIntent,
  extractSearchQuery,
  buildIntentSystemPrompt,
} from "./engine-intent";
export type { TurnIntent, ExplicitToolIntent, IntentPromptMeta } from "./engine-intent";
export type { ConversationTurnInput, AgentTurnContext, ConversationTurnResult } from "./engine-turn";
export { planFailureAppendix, inferArtifactType, forcePlanDocumentaireSiExplicite } from "./engine-plan";
export { executeApprovedStep, rejectApprovalStep } from "./engine-approvals";
export type { ApprovedStepOutcome } from "./engine-approvals";
export { runAI as conversationRunAI };

export async function runConversationTurn(input: ConversationTurnInput): Promise<ConversationTurnResult> {
  // L'émetteur est enveloppé : une erreur de flux (client déconnecté…) ne
  // doit jamais interrompre le tour ni la persistance serveur.
  const onEvent = safeEmitter(input.onEvent);
  const conversation: ChatConversation | null = await getConversation(input.userId, input.conversationId);
  if (!conversation)
    throw new Error(
      "Conversation introuvable — elle a peut-être été supprimée, ou le stockage n'a pas confirmé son écriture. Réessayez : un nouveau message la recréera automatiquement.",
    );

  // Task 141 — agent dédié choisi dans le composer : la charte de l'agent
  // (persona, compétences, garde-fous) est injectée au tour de chat et ses
  // préférences de modèle s'appliquent SAUF si l'utilisateur a fait un choix
  // explicite (le sélecteur de modèle du composer gagne toujours). Un agent
  // introuvable/inactif ne bloque JAMAIS le tour : repli sur Gen IA.
  const agent = input.agentId ? await loadTurnAgent(input.userId, input.agentId) : null;
  if (agent && !input.provider && agent.provider) {
    input = { ...input, provider: agent.provider, model: input.model ?? agent.model };
  }

  const projectId = input.projectId ?? conversation.projectId;
  const project = projectId ? await getProject(input.userId, projectId) : null;
  if (projectId && !project) throw new Error("Projet introuvable pour cette conversation.");

  // 1) Message utilisateur persisté (pièces jointes + connecteurs inclus).
  const userMessage = await appendMessage({
    conversationId: input.conversationId,
    userId: input.userId,
    role: "user",
    content: input.message,
    attachments: input.attachments,
    connectors: input.connectors,
    generationStatus: "complete",
  });
  await onEvent({ type: "turn_started", conversationId: input.conversationId, userMessage });

  // Ordre "recent" : les PLUS RÉCENTS d'abord (puis réordonnés chrono).
  // Sur une conversation longue, l'ordre "asc" livrait au modèle les tout
  // premiers échanges et tronquait la fin du fil — l'agent « oubliait ».
  const history = await listMessages(input.userId, input.conversationId, 100, { order: "recent" });
  const priorHistory = history.slice(0, -1);

  // 1 bis) Fourniture d'une API personnelle dans le chat : le connecteur est
  // RÉELLEMENT créé (Firestore) et confirmé — la configuration reprend
  // exactement ce que l'utilisateur a écrit, rien n'est inventé.
  const provisioning = detectApiProvisioning(input.message);
  if (provisioning) {
    const result = await runApiProvisioningTurn({ ...input, conversation, project, projectId, userMessage, priorHistory, provisioning });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // 1 bis-2) Sous-services sous autorité de l'agent IA : tâches planifiées,
  // workflows et pilotage (lister, activer, exécuter, supprimer) — détectés
  // DÉTERMINISTEMENT dans le langage naturel, exécutés via les outils RÉELS
  // (mêmes services que le Studio). Aucune invention : ce qui est créé en
  // base reprend exactement la demande.
  const baseCtx: TurnBase = { ...input, conversation, project, projectId, userMessage, priorHistory, agent };
  const controle = detectServiceControlIntent(input.message);
  if (controle) {
    const result = await runServiceControlTurn(baseCtx, controle);
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
      ...(result.run ? { run: result.run } : {}),
    });
    return result;
  }
  const scheduleIntent = detectScheduleIntent(input.message);
  if (scheduleIntent) {
    const result = await runScheduleIntentTurn(baseCtx, scheduleIntent);
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }
  const workflowIntent = detectWorkflowIntent(input.message);
  if (workflowIntent) {
    const result = await runWorkflowIntentTurn(baseCtx, workflowIntent);
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }
  // 1 bis-3) Agents sous commande de l'IA : créer, lister, activer,
  // désactiver ou supprimer un agent RÉELLEMENT depuis le langage naturel
  // (même détecteur déterministe, mêmes services que le Studio — aucune
  // invention : l'agent créé reprend exactement la demande énoncée).
  const agentIntent = detectAgentIntent(input.message);
  if (agentIntent) {
    const result = await runAgentIntentTurn(baseCtx, agentIntent);
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // 1 ter) API personnelles activées (base du planificateur + gardes).
  let customApis: CustomApiRecord[] = [];
  try {
    customApis = await listEnabledCustomApis(input.userId, 12);
  } catch {
    customApis = [];
  }
  // Les sélecteurs « api-<id> » activent une API personnelle — ils ne sont
  // PAS des toolkits Composio et ne doivent pas rejoindre cette section.
  const composioConnectors = (input.connectors ?? []).filter((slug) => !slug.startsWith("api-"));
  const hasSelectedApis = (input.connectors ?? []).some((slug) => slug.startsWith("api-"));

  // Task 143 — axe 4 : serveurs MCP ACTIFS de l'utilisateur (outils réels +
  // arguments documentés) injectés au classifieur d'intention — le
  // planificateur workspace voit les mêmes capacités que le chat agent.
  const mcpNote = await describeServersForPrompt(input.userId).catch(() => undefined);

  // 1 quater) Contenu RÉEL des fichiers importés (conversion stockée en base).
  // Deux budgets : raccourci pour la classification (latence), complet pour
  // la réponse (le modèle répond sur la pleine teneur). Un échec de
  // chargement est JOURNALISÉ : un prompt sans le fichier attendu doit rester
  // traçable en production (bug « le moteur ignore le fichier »).
  const filesContext = await loadImportedFilesContext(input.userId, input.attachments).catch((erreur) => {
    console.warn("[conversation] contenu des fichiers importés indisponible (fail-soft) :", erreur instanceof Error ? erreur.message : String(erreur));
    return "";
  });
  const filesContextShort = await loadImportedFilesContext(input.userId, input.attachments, { perFile: 2_500, total: 6_000 }).catch((erreur) => {
    console.warn("[conversation] contenu court des fichiers importés indisponible (fail-soft) :", erreur instanceof Error ? erreur.message : String(erreur));
    return "";
  });

  // 1 septies) Analyse RÉELLE des médias joints (image/audio/vidéo) :
  // moteur LOCAL (audit multimodal) — sharp (dimensions, palette, luminosité,
  // contraste), ffprobe + volumedetect (durée, codecs, dynamique), extraction
  // d'images clés pour la vidéo. « analyse cette vidéo / cet audio / cette
  // photo » reçoit enfin des MESURES réelles injectées au tour. Fail-soft
  // TOTAL (jamais bloquant), plafonné à 2 médias ; les images restent aussi
  // sur la voie vision native (imagesForModel). Aucune perception inventée :
  // la transcription vocale parlée n'est pas incluse et le contexte le dit.
  const mediaAnalysisContext = await construireContexteAnalyseMedias({
    userId: input.userId,
    attachments: input.attachments,
  }).catch((erreur) => {
    console.warn(
      "[conversation] analyse média locale indisponible (fail-soft) :",
      erreur instanceof Error ? erreur.message : String(erreur),
    );
    return "";
  });

  // 1 quinquies) Contenu RÉEL des liens fournis par l'utilisateur (étape 13) :
  // une URL collée dans la conversation est RÉELLEMENT récupérée (web.open,
  // pipeline sécurisé) et injectée — le modèle lit la page au lieu d'inventer.
  // L'URL déjà routée vers l'appel d'API direct (web.api) est exclue : ce
  // chemin la traite lui-même.
  const directUrl = extractApiUrlFromMessage(input.message);
  const webContext = await loadWebPageContext(input.message, {
    userId: input.userId,
    projectId: input.projectId,
    skipUrls: directUrl ? [directUrl] : [],
  }).catch(() => "");
  const webContextShort = webContext.slice(0, 6_000);

  // 1 quinquies B) RECHERCHE WEB TEMPS RÉEL AUTOMATIQUE (architecture
  // propriétaire 2026-11-11) : quand la demande porte sur l'immédiat
  // (actualités, prix, météo, résultats, versions récentes…) et ne contient
  // pas d'URL, le moteur de recherche web temps réel gen3ia est déclenché
  // DÉTERMINISTEMENT — multi-moteurs réels, dédoublonnage, vérification,
  // pages lues — et son bloc SOURCÉ numéroté est ajouté au contexte web.
  // Fail-soft : tout échec laisse le tour continuer sans contexte web.
  const rechercheAuto = besoinRechercheTempsReel(input.message);
  const blocTempsReel = rechercheAuto.besoin
    ? await contexteRechercheTempsReel(input.message)
        .then((r) => {
          if (r.bloc) {
            console.info(
              `[recherche-temps-reel] contexte sourcé ajouté (${r.reponse?.resultats.length ?? 0} sources, signal : ${rechercheAuto.signal})`,
            );
          }
          return r.bloc;
        })
        .catch(() => "")
    : "";
  const webContextAvecTempsReel = [webContext, blocTempsReel].filter(Boolean).join("\n\n---\n\n") || webContext;
  const directiveTempsReel = blocTempsReel ? DIRECTIVE_TEMPS_REEL : undefined;

  // 1 sexies) Knowledge du projet (étape 15) : quand la conversation porte
  // sur un projet, les fragments les plus pertinents des documents indexés
  // sont recherchés AUTOMATIQUEMENT sur le message — plus besoin de planifier
  // knowledge.search pour que l'agent connaisse ses documents. Budget temps
  // serré : la recherche ne doit jamais ralentir un tour simple.
  const knowledgeContext = await (async () => {
    if (!input.projectId || !shouldSearchKnowledge({ projectId: input.projectId, message: input.message })) return "";
    try {
      const orgIds = await withTimeout(resolveKnowledgeScope(input.userId), 4_000, "scope knowledge").catch(() => [] as string[]);
      const results = await withTimeout(searchKnowledge(input.userId, input.projectId, input.message, 6, orgIds), 4_000, "recherche knowledge");
      return buildKnowledgeContext(results);
    } catch {
      return ""; // knowledge indisponible : le tour continue sans (jamais bloquant)
    }
  })();

  // 2) Demande d'image : ÉDITION d'une image existante (jointe ou générée
  // plus tôt) d'abord — sinon GÉNÉRATION réelle (Agnes AI) + artefact image.
  // Deux détections déterministes (aucune variance LLM) : verbe + nom
  // visuel, ou verbe de dessin explicite (« Dessine-moi un chat »).
  const lastConversationImage = findLastConversationImage(priorHistory);
  if (shouldRouteImageEdit(input.message, {
    hasImageAttachment: hasImageAttachment(input.attachments),
    hasConversationImage: Boolean(lastConversationImage),
  })) {
    await onEvent({ type: "status", phase: "image", label: "Édition de l'image en cours…" });
    const result = await runImageEditTurn({ ...input, conversation, project, projectId, userMessage, priorHistory }, lastConversationImage);
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }
  // 2 bis) ENTRAÎNEMENT DEPUIS LE CHAT (entrée unique) : « apprends que… »,
  // « retiens que… », « entraîne-toi sur… » → apprentissage RÉEL du cortex
  // langagier (outil brain.train) + réponse honnête avec compteurs. Priorité
  // sur les autres tours : enseigner est une intention explicite.
  if (estIntentionEntrainement(input.message)) {
    await onEvent({ type: "status", phase: "execution", label: "Entraînement du cerveau en cours…" });
    const result = await runTrainingTurn({ ...input, conversation, project, projectId, userMessage, priorHistory });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }
  // PARITÉ GEMINI — DEEP RESEARCH gen3 : demande explicite (bouton « Recherche
  // approfondie » du composer) ou préfixe dédié (« recherche approfondie sur… »,
  // « deep research… ») → orchestration RÉELLE multi-axes (plan déterministe →
  // recherches web par axe → pages ouvertes → rapport structuré sourcé).
  // Détection déterministe : aucune variance LLM, priorité juste après
  // l'entraînement explicite.
  if (input.research === true || estDemandeRechercheApprofondie(input.message)) {
    await onEvent({ type: "status", phase: "execution", label: "Recherche approfondie — préparation du plan de recherche…" });
    const result = await runResearchTurn({ ...input, conversation, project, projectId, userMessage, priorHistory, filesContext, webContext: webContextAvecTempsReel, systemDirectiveAppendix: directiveTempsReel, knowledgeContext, mediaAnalysisContext });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }
  if (looksLikeImageRequest(input.message) || looksLikeExplicitDrawingRequest(input.message) || intentionMédiaÉtiquetée(input.message) === "image") {
    await onEvent({ type: "status", phase: "image", label: "Génération de l'image en cours…", stage: "generating", percent: 10 });
    const result = await runImageTurn({ ...input, conversation, project, projectId, userMessage, priorHistory });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // 2 quinquies) DEMANDE DE VOIX HUMAINE : circuit média direct (essaim →
  // GPU local → repli serveur → professeur temporaire, loi CONTRAINTE-ONDES).
  // AVANT la vidéo : « une vidéo avec la voix de X » reste une vidéo.
  if (looksLikeVoixHumaineRequest(input.message) || intentionMédiaÉtiquetée(input.message) === "voix") {
    await onEvent({ type: "status", phase: "execution", label: "Synthèse de la voix humaine en cours…" });
    const result = await runVoixTurn({ ...input, conversation, project, projectId, userMessage, priorHistory });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // 2 huitiès) DEMANDE DE MUSIQUE : composition algorithmique RÉELLE du
  // moteur gen3 (musique.creer) — WAV/MP3 rendu via FFmpeg, archivage
  // permanent, lecteur audio durable dans le fil. APRÈS vidéo/voix (leurs
  // détecteurs priment : « un message vocal » reste de la voix). Les
  // demandes de clips vidéo sont retirées (génération vidéo supprimée).
  if (looksLikeDemandeMusique(input.message)) {
    await onEvent({ type: "status", phase: "execution", label: "Composition de la musique en cours…" });
    const result = await runMusiqueTurn({ ...input, conversation, project, projectId, userMessage, priorHistory });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // 2 neuvièmes) DEMANDE DE SON (bruit / ambiance) : design sonore
  // sémantique RÉEL du moteur scénique gen3 (couches pluie/vagues/orage/
  // feu…) — JAMAIS le TTS (lire « le son de la pluie » à voix haute était
  // une erreur de rendu constatée en production). APRÈS vidéo/voix/musique
  // (leurs détecteurs priment) : « une vidéo avec le son de la pluie »
  // reste une vidéo ; « raconte le son du vent » reste de la voix.
  if (looksLikeDemandeSon(input.message)) {
    await onEvent({ type: "status", phase: "execution", label: "Création du son en cours…" });
    const result = await runSonTurn({ ...input, conversation, project, projectId, userMessage, priorHistory });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // (voix-off supprimée : TTS externe retiré du projet)

  // 2 septies) ASSESSMENT ENGINE (système n°15 — feuille de route
  // propriétaire : « Générer des tests, évaluations et questionnaires ») :
  // cascade honnête (moteur structuré contraint → repli déterministe sur
  // corpus fourni) → livrable documentaire RÉEL (PDF questions + corrigé).
  // AVANT la détection d'application web : un « quiz » documentaire est une
  // ÉVALUATION, pas une page web (les demandes de quiz EN LIGNE restent
  // exclues du routage évaluation par WEB_APP_CONTEXT_RE).
  if (looksLikeAssessmentRequest(input.message)) {
    await onEvent({ type: "status", phase: "execution", label: "Génération de l'évaluation…" });
    const result = await runEvaluationTurn({ ...input, conversation, project, projectId, userMessage, priorHistory });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // 2 bis) PLAN DE CRÉATION EXPLICITE — demandé AVANT l'artefact (demande
  // propriétaire 2026-12-16 : « gen3 doit savoir donner un plan ou un
  // détail ») : quand l'utilisateur demande UN PLAN détaillé pour son
  // app/site, le plan structuré est CALCULÉ (phases, étapes, livrables,
  // durées, vigilances — zéro variance LLM) et rendu en markdown. La
  // création réelle reste un « va-y » plus loin.
  const analyseCreation = analyserIntentionCreation(input.message);
  if (analyseCreation && estDemandePlanExplicite(input.message)) {
    await onEvent({ type: "status", phase: "intention", label: "Construction du plan détaillé de votre création…" });
    const plan = planifierCreation(analyseCreation);
    const assistantMessage = await appendMessage({
      conversationId: input.conversationId,
      userId: input.userId,
      role: "assistant",
      content: planEnMarkdown(plan, analyseCreation),
      generationStatus: "complete",
    });
    await onEvent({ type: "message_complete", message: assistantMessage });
    const planResult: ConversationTurnResult = {
      conversationId: input.conversationId,
      userMessage,
      assistantMessage,
      artifacts: [],
      approvals: [],
      intent: { mode: "chat", understanding: "Plan de création détaillé calculé (zéro variance LLM)." },
    };
    await onEvent({
      type: "done",
      assistantMessage: planResult.assistantMessage,
      artifacts: planResult.artifacts,
      approvals: planResult.approvals,
    });
    return planResult;
  }

  // 2 bis bis) ARTEFACTS — création d'une page web / petite application :
  // le moteur produit un artefact HTML complet + un LIEN WEB (/preview/<id>)
  // qui rend le résultat directement dans le navigateur du client.
  const appIntent = detectAppCreationIntent(input.message);
  if (appIntent) {
    // COMPRÉHENSION PRÉCISE (2026-12-16) : l'intervention est analysée
    // (type, plateforme, domaine, fonctionnalités) — y compris quand la
    // réponse complète MES questions de clarification du tour précédent.
    const resolutionCreation = resoudreCreationDepuisContexte(input.message, priorHistory ?? []);
    const analyse = resolutionCreation?.analyse ?? analyseCreation ?? analyserIntentionCreation(input.message);
    // Garde honnête : une demande VAGUE (aucun type identifiable, ni
    // fonctionnalité, ni domaine) ne déclenche pas une génération à l'aveugle.
    // Reformulation précise + UNE question ciblée au maximum — jamais un
    // interrogatoire ; la réponse est fusionnée au tour suivant
    // (resoudreCreationDepuisContexte) puis la génération part.
    if (analyse && !resolutionCreation && analyse.confiance !== "high" && informationsManquantes(analyse).length > 0) {
      const questions = questionsDeClarification(analyse);
      const assistantMessage = await appendMessage({
        conversationId: input.conversationId,
        userId: input.userId,
        role: "assistant",
        content: markClarification(
          `Ce que j'ai compris de votre demande : ${analyse.reformulation}\n\n${questions.join("\n")}\n\nRépondez en une phrase : je reprends directement votre création avec ces précisions.`,
        ),
        generationStatus: "complete",
      });
      await onEvent({ type: "message_complete", message: assistantMessage });
      const clarifyResult: ConversationTurnResult = {
        conversationId: input.conversationId,
        userMessage,
        assistantMessage,
        artifacts: [],
        approvals: [],
        intent: { mode: "chat", understanding: "Création app/site comprise — précision demandée (type/fonctionnalité)." },
      };
      await onEvent({
        type: "done",
        assistantMessage: clarifyResult.assistantMessage,
        artifacts: clarifyResult.artifacts,
        approvals: clarifyResult.approvals,
      });
      return clarifyResult;
    }
    await onEvent({ type: "status", phase: "execution", label: "Génération de votre application…" });
    const result = await runAppTurn(
      { ...input, conversation, project, projectId, userMessage, priorHistory, filesContext },
      appIntent,
      analyse
        ? {
            typeProduit: analyse.typeProduit,
            plateforme: analyse.plateforme,
            domaine: analyse.domaine,
            fonctionnalites: analyse.fonctionnalites,
            reformulation: analyse.reformulation,
          }
        : undefined,
    );
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // 2 ter) ARTEFACTS — graphique d'analyse de données : données réelles
  // (fichier importé ou énoncées dans le message) → artefact graphique
  // exécutable (export PNG/JPG intégré) + conclusions.
  const chartIntent = detectChartIntent(input.message);
  if (chartIntent) {
    await onEvent({ type: "status", phase: "execution", label: "Analyse de vos données…" });
    const result = await runChartTurn({ ...input, conversation, project, projectId, userMessage, priorHistory, filesContext }, chartIntent);
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }

  // 3) Décision d'intention structurée — tâche de classification simple :
  // routée sur les modèles "chat" (rapides) pour rester sous le budget de
  // latence de la fonction serverless.
  const catalog = conversationToolCatalog();

  // AUTO-AMÉLIORATION + AMÉLIORATION DU PROMPT (demandes utilisateur) :
  // historique d'exécution réel, leçons apprises, évaluation de complexité,
  // puis optimisation du prompt (intention d'origine intangible, repli
  // silencieux — jamais bloquant ni lent).
  const [evolution, runHistory] = await Promise.all([
    buildEvolutionContext(input.userId).catch(() => ({ context: "", masteredMaxScore: 0 })),
    buildRunHistoryContext(input.userId, conversation.id).catch(() => ""),
  ]);
  const complexity = assessComplexity(input.message, evolution.masteredMaxScore);
  const enhancement = await enhancePromptForExecution({ userId: input.userId, message: input.message }).catch(() => ({ original: input.message, enhanced: input.message, improved: false, reason: "repli" }));

  // Task 135 — SUIVI CONTEXTUEL des clarifications : si l'utilisateur
  // RÉPOND à une question 🔄 Précision posée au tour précédent, la note de
  // contexte rappelle la demande d'origine au classifieur d'intention — la
  // réponse est traitée comme l'information manquante, jamais comme un
  // nouveau sujet isolé. (le raccourci vidéo de la cascade d'intercepts a
  // été retiré avec la génération vidéo — it.153.)
  const clarificationFollowUp = resolveClarifiedObjective(input.message, priorHistory);
  const clarificationFollowNote = clarificationFollowUp
    ? `\n\n[CONTEXTE DE CLARIFICATION : l'utilisateur répond à votre question « ${clarificationFollowUp.question.slice(0, 200)} » posée au tour précédent. Demande d'origine : « ${clarificationFollowUp.originalRequest.slice(0, 400)} ». Sa réponse EST l'information manquante — exécutez la demande COMPLETE (origine + précision), ne re-demandez pas cette information.]`
    : "";
  // MÉMOIRE DU BESOIN : les contraintes/audience énoncées plus tôt par
  // l'utilisateur restent valables — elles sont rappelées au classifieur
  // (énoncés EXPLICITES uniquement, jamais déduits).
  const rappelsNote = (() => {
    const rappels = rappelsDuContexte(priorHistory);
    return rappels.length > 0
      ? `\n\n[PRÉCISIONS ENCORE VALABLES énoncées plus tôt par l'utilisateur : ${rappels.join(", ")} — respectez-les dans la compréhension et l'exécution.]`
      : "";
  })();

  await onEvent({ type: "status", phase: "intention", label: "Analyse de votre demande…" });
  // FIX 2026-12-15 : chargement du contenu RÉEL des pièces jointes (texte
  // extrait en base ou relu du stockage permanent) — injecté dans le prompt.
  const blocContenuJoint = await chargerContenuPiecesJointesChat(input.userId, input.attachments);
  let intent: TurnIntent;
  try {
    const result = await withTimeout(
      runAIJSON({
        userId: input.userId,
        feature: "conversation-turn",
        task: "chat",
        system: buildIntentSystemPrompt(catalog, project, composioConnectors, customApis, {
          evolutionContext: evolution.context,
          runHistoryContext: runHistory,
          complexity,
          languageDirective: languageDirective(input.message),
        }, mcpNote),
        prompt:
          `Historique récent :\n${priorHistory.slice(-6).map((m) => `${m.role === "user" ? "Utilisateur" : "Assistant"} : ${m.content.slice(0, 500)}`).join("\n") || "(vide)"}` +
          `\n\nNouvelle demande (optimisée par le système d'amélioration de prompts — demande d'origine intangible : « ${enhancement.original.slice(0, 400)} ») : ${enhancement.enhanced.slice(0, 4000)}${attachmentsContext(input.attachments)}${filesContextShort}${webContext ? `\n\nContenu réel des liens fournis (résumé) :${webContextShort}` : ""}${clarificationFollowNote}${rappelsNote}${blocContenuJoint}`,
        schema: IntentSchema,
        label: "intention-conversation",
        maxTokens: 2500,
      }),
      INTENT_BUDGET_MS,
      "décision d'intention",
    );
    intent = result.data;
  } catch {
    // Décision indisponible : repli sûr = réponse conversationnelle simple.
    intent = { mode: "chat", understanding: "Réponse directe (planification indisponible)." };
  }

  // COMPRÉHENSION TOTALE DU BESOIN (demande propriétaire 2026-12-16) : chaque
  // intervention est décomposée déterministement en dimensions du besoin
  // (action, livrable, contraintes, audience, urgence). La compréhension
  // affichée dans la timeline du plan porte le BESOIN reconstitué — pas
  // seulement une paraphrase du sujet.
  const besoin = analyserBesoin(input.message);
  intent.understanding = enrichirUnderstanding(intent.understanding, besoin);

  // Canal de CLARIFICATION (Task 135 — compréhension EXACTE) : le
  // classifieur a détecté une incompréhension possible — une seule question
  // précise est posée, MARQUÉE 🔄 (suivi contextuel au tour suivant), avec
  // des suggestions cliquables si fournies. Le garde s'applique AUSSI au
  // mode "plan" (confiance basse ou ambiguïté haute AVANT une exécution
  // coûteuse), avec protection anti-boucle : une réponse à une clarification
  // ne redéclenche JAMAIS le garde déterministe.
  let clarifyQuestion = intent.needsClarification && intent.clarifyingQuestion?.trim() ? intent.clarifyingQuestion.trim() : undefined;
  let clarifySuggestions = intent.suggestions;
  if (
    !clarifyQuestion &&
    !clarificationFollowUp &&
    intent.mode === "plan" &&
    (typeof intent.confidence === "number" ? intent.confidence < 0.55 : false)
  ) {
    const signals = detectAmbiguitySignals(input.message);
    clarifyQuestion =
      deterministicClarifyingQuestion(signals, input.message) ??
      `Je veux être sûr de bien comprendre votre demande avant d'agir : pouvez-vous préciser ce que vous attendez exactement (action, livrable, contexte) ? Voici ce que j'ai compris pour l'instant : « ${input.message.trim().slice(0, 140)} ».`;
    clarifySuggestions = undefined;
  }
  // Garde BESOIN VAGUE (compréhension totale — demande propriétaire
  // 2026-12-16) : en mode plan, un sujet OU livrable non identifiable
  // déclenche LA question cible sur la dimension manquante (forme attendue),
  // jamais une question générique. Ne s'applique PAS aux réponses à une
  // clarification précédente (anti-boucle) ni au mode chat (jamais de
  // blocage d'une réponse directe).
  if (!clarifyQuestion && !clarificationFollowUp && intent.mode === "plan" && estBesoinVague(besoin)) {
    clarifyQuestion = questionCibleBesoin(besoin) ?? undefined;
    clarifySuggestions = undefined;
  }
  if (clarifyQuestion) {
    await onEvent({ type: "status", phase: "intention", label: "Clarification de votre demande…" });
    const suggestionsBlock = clarifySuggestions && clarifySuggestions.length > 0
      ? "\n\nVous pouvez répondre directement, ou choisir :\n" + clarifySuggestions.map((s) => `- ${s}`).join("\n")
      : "";
    const assistantMessage = await appendMessage({
      conversationId: input.conversationId,
      userId: input.userId,
      role: "assistant",
      content: markClarification(clarifyQuestion) + suggestionsBlock,
      generationStatus: "complete",
    });
    await onEvent({ type: "message_complete", message: assistantMessage });
    const clarifyResult: ConversationTurnResult = {
      conversationId: input.conversationId,
      userMessage,
      assistantMessage,
      artifacts: [],
      approvals: [],
      intent,
    };
    await onEvent({
      type: "done",
      assistantMessage: clarifyResult.assistantMessage,
      artifacts: clarifyResult.artifacts,
      approvals: clarifyResult.approvals,
    });
    return clarifyResult;
  }

  // LIVRABLE EXPLICITE AVANT LE CHOIX DE MODE (constat e2e 2026-12-11) :
  // « Donne moi un rapport détaillé sur l'IA dans un fichier pdf » classifiait
  // en mode plan → la détection d'outil explicite (consultée SEULEMENT en mode
  // chat) n'était jamais atteinte → plan générique sans document. Une demande
  // explicite de livrable (artifact.create) force ce plan quel que soit le
  // mode initial — même construction que la branche chat (voir infra).
  if (!input.webSearch) {
    const expliciteLivrable = detectExplicitToolIntent(input.message, catalog, customApis);
    if (expliciteLivrable?.toolName === "artifact.create") {
      intent = {
        mode: "plan",
        understanding: "Demande explicite d'un livrable document téléchargeable.",
        objective: input.message.slice(0, 400),
        steps: [
          {
            title: `Rédaction du contenu (${expliciteLivrable.document.format})`,
            detail: "Rédige un contenu structuré et complet pour le document demandé.",
          },
          {
            title: `Création du document « ${expliciteLivrable.document.title} »`,
            detail: "Génère le fichier téléchargeable et le range dans les livrables de la conversation.",
            toolName: "artifact.create",
            toolInput: { title: expliciteLivrable.document.title, format: expliciteLivrable.document.format },
          },
        ],
      };
    }
  }

  if (intent.mode === "chat") {
    // Garde-fou : la demande exige explicitement un outil réel ?
    // Bouton « Recherche web » activé : la recherche est DEMANDÉE par l'utilisateur
    // (option explicite du composer) — elle prime sur la détection heuristique.
    // (demande produit 2026-11-22) : elle devient une recherche APPROFONDIE
    // multi-pages (au moins 10 pages réellement lues, graduées par difficulté).
    const explicit = input.webSearch
      ? ({ toolName: "web.deep_research", query: extractSearchQuery(input.message) || input.message.trim().slice(0, 300) } as ExplicitToolIntent)
      : detectExplicitToolIntent(input.message, catalog, customApis);
    if (!explicit && hasSelectedApis) {
      // API personnelle activée via le sélecteur pour CE message : appel réel attendu.
      const selectedApi = customApis.find((api) => (input.connectors ?? []).includes(`api-${api.id}`));
      if (selectedApi) {
        intent = {
          mode: "plan",
          understanding: "API personnelle activée pour ce message : appel réel attendu.",
          objective: input.message.slice(0, 400),
          steps: [
            {
              title: `Appel de l'API « ${selectedApi.name} »`,
              detail: "Appel HTTP réel vers l'API personnelle activée par l'utilisateur (exécution serveur).",
              toolName: "custom_api.call",
              toolInput: { apiName: selectedApi.name, path: extractApiPathFromMessage(input.message) ?? "" },
            },
          ],
        };
      }
    }
    if (explicit?.toolName === "web.deep_research") {
      // Recherche approfondie explicite : plusieurs requêtes différenciées et
      // AU MOINS 10 pages réellement lues (graduées selon la difficulté du
      // prompt), puis rédaction fondée sur ces sources réelles.
      const evaluation = evalueDifficulte(input.message);
      intent = {
        mode: "plan",
        understanding: "Demande explicite d'actions réelles (recherche web approfondie multi-pages).",
        objective: input.message.slice(0, 400),
        steps: [
          {
            title: `Recherche web approfondie (${evaluation.pagesRequises} pages minimum)`,
            detail: `Recherche réelle multi-requêtes sur le web : au moins ${evaluation.pagesRequises} pages lues (difficulté « ${evaluation.niveau} ») pour comprendre la demande en détail.`,
            toolName: "web.deep_research",
            toolInput: { objective: input.message.slice(0, 5_000), minPages: evaluation.pagesRequises },
          },
          {
            title: "Synthèse fondée sur les sources",
            detail: "Rédige la réponse en t'appuyant sur les pages réellement lues (citations des sources).",
          },
        ],
      };
    } else if (explicit?.toolName === "web.search") {
      // Recherche simple explicite (verbe de recherche détecté sans bouton) :
      // (demande produit 2026-11-22) elle est UPGRADEÉE en recherche
      // approfondie multi-pages — même contrat que le bouton du composer.
      const evaluation = evalueDifficulte(input.message);
      intent = {
        mode: "plan",
        understanding: "Demande explicite d'actions réelles (recherche web approfondie multi-pages).",
        objective: input.message.slice(0, 400),
        steps: [
          {
            title: `Recherche web approfondie (${evaluation.pagesRequises} pages minimum)`,
            detail: `Recherche réelle multi-requêtes sur le web : au moins ${evaluation.pagesRequises} pages lues (difficulté « ${evaluation.niveau} ») pour comprendre la demande en détail.`,
            toolName: "web.deep_research",
            toolInput: { objective: input.message.slice(0, 5_000), minPages: evaluation.pagesRequises },
          },
          {
            title: "Synthèse fondée sur les sources",
            detail: "Rédige la réponse en t'appuyant sur les pages réellement lues (citations des sources).",
          },
        ],
      };
    } else if (explicit?.toolName === "custom_api.call") {
      intent = {
        mode: "plan",
        understanding: "Appel réel d'une API personnelle demandé explicitement.",
        objective: input.message.slice(0, 400),
        steps: [
          {
            title: "Appel de votre API",
            detail: "Appel HTTP réel vers l'API personnelle de l'utilisateur (exécution serveur).",
            toolName: "custom_api.call",
            toolInput: { apiName: extractApiUsageName(input.message) ?? undefined, path: extractApiPathFromMessage(input.message) ?? "" },
          },
        ],
      };
    } else if (explicit?.toolName === "web.api.write") {
      // ÉCRITURE API explicite : méthode + corps énoncés, routés vers
      // web.api.write (validation humaine si l'app n'est pas connectée).
      intent = {
        mode: "plan",
        understanding: "Modification de données via une API désignée par URL (écriture réelle).",
        objective: input.message.slice(0, 400),
        steps: [
          {
            title: `Écriture via l'API (${explicit.method})`,
            detail: `Requête ${explicit.method} réelle vers l'API publique désignée par l'utilisateur (exécution serveur).`,
            toolName: "web.api.write",
            toolInput: { url: explicit.url, method: explicit.method, ...(explicit.body ? { body: explicit.body } : {}) },
          },
        ],
      };
    } else if (explicit?.toolName === "web.api") {
      intent = {
        mode: "plan",
        understanding: "Appel réel d'une API désignée par URL demandé explicitement.",
        objective: input.message.slice(0, 400),
        steps: [
          {
            title: "Appel de l'API",
            detail: "Appel HTTP réel vers l'API publique désignée par l'utilisateur (exécution serveur).",
            toolName: "web.api",
            toolInput: { url: explicit.url },
          },
        ],
      };
    } else if (explicit?.toolName === "email.send") {
      // Envoi d'email explicite : un seul step — l'envoi réel est exécuté par
      // le serveur via le service email de la plateforme (Resend).
      intent = {
        mode: "plan",
        understanding: "Demande explicite d'envoi d'un email réel.",
        objective: input.message.slice(0, 400),
        steps: [
          {
            title: `Envoi de l'email à ${explicit.to}`,
            detail: "Envoi réel du message via le service email de la plateforme (Resend).",
            toolName: "email.send",
            toolInput: { to: explicit.to, subject: explicit.subject, text: explicit.text },
          },
        ],
      };
    } else if (explicit?.toolName === "artifact.create") {
      // Livrable document explicite : plan en deux temps — la rédaction du
      // contenu est finalisée par le moteur (ensureArtifactInput), puis
      // artifact.create produit le fichier réel (pdf/docx/xlsx/pptx).
      intent = {
        mode: "plan",
        understanding: "Demande explicite d'un livrable document téléchargeable.",
        objective: input.message.slice(0, 400),
        steps: [
          {
            title: `Rédaction du contenu (${explicit.document.format})`,
            detail: "Rédige un contenu structuré et complet pour le document demandé.",
          },
          {
            title: `Création du document « ${explicit.document.title} »`,
            detail: "Génère le fichier téléchargeable et le range dans les livrables de la conversation.",
            toolName: "artifact.create",
            toolInput: { title: explicit.document.title, format: explicit.document.format },
          },
        ],
      };
    }
  }
  if (intent.mode === "chat") {
    // RECHERCHE WEB SYSTÉMATIQUE (demande produit 2026-11-22) : toute TÂCHE
    // (pas une salutation) déclenche AVANT la réponse une recherche web
    // approfondie multi-pages — Gen3 lit réellement au moins 10 pages
    // (graduées selon la difficulté du prompt) pour comprendre en détail ce
    // que l'utilisateur veut, puis raisonne sur ces sources réelles.
    // Fail-soft total : une panne n'annule jamais le tour.
    let rechercheSystematique = "";
    try {
      rechercheSystematique = await withTimeout(
        loadSystematicResearchContext(input.message, { userId: input.userId, projectId: input.projectId }),
        RECHERCHE_SYSTEMATIQUE_BUDGET_MS + 5_000,
        "recherche web systématique",
      );
    } catch {
      rechercheSystematique = "";
    }
    // Skills auto-attribuées : la demande de l'utilisateur sélectionne
    // (déterministe, fail-soft) les skills pertinentes de la bibliothèque
    // (skills.sh + plateforme) — injectées comme instructions de mission.
    let skillsSection: string | undefined;
    try {
      const { selectSkillsForObjective, formatSkillsSection } = await import("@/lib/skills/runtime-bridge");
      const skillsBlock = await selectSkillsForObjective({ userId: input.userId, objective: input.message });
      skillsSection = formatSkillsSection(skillsBlock) || undefined;
    } catch {
      skillsSection = undefined;
    }
    const webContextComplet = [webContext, blocTempsReel, rechercheSystematique].filter(Boolean).join("\n\n---\n\n");
    const result = await runChatTurn({ ...input, conversation, project, projectId, userMessage, priorHistory, intent, filesContext, webContext: webContextComplet, systemDirectiveAppendix: directiveTempsReel, knowledgeContext, mediaAnalysisContext, skillsSection });
    await onEvent({
      type: "done",
      assistantMessage: result.assistantMessage,
      artifacts: result.artifacts,
      approvals: result.approvals,
    });
    return result;
  }
  if (intent.mode === "plan" && input.webSearch && !(intent.steps ?? []).some((s) => s.toolName === "web.search" || s.toolName === "web.deep_research")) {
    // Recherche web activée depuis le composer : le plan reçoit TOUJOURS une
    // étape de recherche RÉELLE en tête — le bouton ne peut pas être ignoré
    // par la classification (déterministe, aucune variance LLM).
    // (demande produit 2026-11-22) : recherche APPROFONDIE multi-pages —
    // au moins 10 pages réellement lues, graduées selon la difficulté.
    const evaluation = evalueDifficulte(input.message);
    intent = {
      ...intent,
      steps: [
        {
          title: `Recherche web approfondie (${evaluation.pagesRequises} pages minimum)`,
          detail: `Recherche réelle multi-requêtes activée par l'utilisateur (bouton Recherche web) : au moins ${evaluation.pagesRequises} pages lues (difficulté « ${evaluation.niveau} »).`,
          toolName: "web.deep_research",
          toolInput: { objective: input.message.slice(0, 5_000), minPages: evaluation.pagesRequises },
        },
        ...(intent.steps ?? []),
      ].slice(0, 8),
    };
  }
  if (intent.mode === "plan") {
    // Moteur documentaire — garde déterministe : une demande explicite de
    // livrable document ne peut pas finir en plan générique sans outil
    // (voir forcePlanDocumentaireSiExplicite dans engine-plan.ts).
    intent = forcePlanDocumentaireSiExplicite(input.message, intent, catalog, customApis);
  }
  // Matériaux RÉELS transmis au plan (constat 2026-12-11) : le repli
  // déterministe des livrables (blocsDepuisMateriauxReels) compose le
  // document depuis la recherche web et les connaissances — sans eux le
  // document serait réduit à la demande seule.
  const result = await runPlanTurn({ ...input, conversation, project, projectId, userMessage, priorHistory, intent, filesContext, webContext: webContextAvecTempsReel, knowledgeContext, mediaAnalysisContext, complexityScore: complexity.score });
  await onEvent({
    type: "done",
    assistantMessage: result.assistantMessage,
    run: result.run,
    artifacts: result.artifacts,
    approvals: result.approvals,
  });
  return result;
}
