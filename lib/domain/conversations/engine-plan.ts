import "server-only";

/**
 * Tour « PLAN d'exécution » : compréhension → plan → outils → approbation → exécution → artefacts, résumé et helpers d'artefacts. Extrait de engine.ts — code déplacé tel quel.
 */

import { appendPreviewLinks } from "./artefact-apps";
import { safeEmitter } from "./stream-events";
import { detectExplicitToolIntent, type TurnIntent } from "./engine-intent";
import type { ToolCatalogEntry } from "./engine-tools";
import type { ConversationApproval, ConversationArtifact, ConversationRun, RunStep } from "./types";
import { INTERNAL_ACTION_TOOLS, OUTILS_INTERNES_NIVEAU_ELEVE } from "@/lib/agents/approval-policy";
import { recordRunOutcome } from "@/lib/ai/auto-improvement";
import { preferFreeForVisibleAnswers } from "@/lib/ai/response-quality";
import { generate, generateStream } from "@/lib/ai/router";
import { appendMessage } from "@/lib/chat/repository";
import { createApproval } from "@/lib/domain/approvals/repository";
import { createArtifact } from "@/lib/domain/artifacts/repository";
import { createRun, finalizeRun, makeStep, updateRunSteps } from "@/lib/domain/runs/repository";
import { extractJsonObject } from "@/lib/engines/ai-engine";
import { generateStructuredForUser } from "@/lib/tools/agent-suite/llm-json";
import { parseConnectorMissing, uniqueToolkits } from "@/lib/integrations/composio/errors";
import { AUTO_APPROVAL_AUDIT_REASON, isAutoApprovable } from "@/lib/security/authorization-mode";
import { isExternalAppConnected } from "@/lib/security/connected-apps";
import { isR2Configured, uploadToR2 } from "@/lib/storage/r2";
import { executerOutilViaGateway } from "@/lib/capabilities/execution/pont-legacy";

// RECHERCHE WEB TEMPS RÉEL (vérification propriétaire 2026-11-11) : la
// sortie RÉELLE de l'outil web.search rejoint le canal knowledge de la
// synthèse finale. DÉMANDE PROPRIÉTAIRE « rapport sans sources » : la
// réponse visible ne liste PLUS automatiquement de sources/URLs — elle
// livre le RAPPORT (lib/recherche-web/rapport) ; les résultats bruts
// restent un canal interne (pont connaissances) pour ancrer la synthèse.
import {
  blocContexteDepuisSortieRecherche,
  rapportDepuisSortieRecherche,
} from "./synthese-recherche-web";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { lirePersonnaliteUtilisateur, sectionPersonnalite } from "./personnalite";
import { produceConversationImage } from "./engine-chat";
import type { TurnContext } from "./engine-chat";
import { detectApiWriteIntent } from "./engine-intent";
import { CONVERSATION_EXECUTION_POLICY, condenseToolOutput, conversationToolCatalog, dataScopeForTool, estimatedCostForTool, stepRequiresApproval } from "./engine-tools";
import { SUMMARY_BUDGET_MS, historyForModel, withTimeout } from "./engine-turn";
import type { ConversationTurnResult } from "./engine-turn";
import { directivePour, finaliserReponse } from "@/lib/domain/responses";

/* ------------------------------------------------------------------ */
/* Tour « plan » — timeline, outils, approbations, artefacts           */
/* ------------------------------------------------------------------ */

export const TOOL_OUTPUT_ARTIFACTS: ReadonlySet<string> = new Set(["artifact.create", "file.create", "zip.create", "voice.speak", "musique.creer"]);

/* ------------------------------------------------------------------ */
/* Garde documentaire déterministe (mode plan)                         */
/* ------------------------------------------------------------------ */

/**
 * Garde MOTEUR DOCUMENTAIRE : une demande EXPLICITE de livrable document
 * (« crée un PDF », « prépare un rapport », « génère un ODS ») ne peut pas
 * finir en plan générique sans outil. La classification LLM choisit parfois
 * le mode plan avec des étapes sans artifact.create (sondage production :
 * texte méta rendu à l'utilisateur, aucun livrable, aucun événement
 * artifact_created) — ce garde force alors le plan documentaire canonique
 * (rédaction du contenu → création du fichier réel), miroir exact de la
 * garde web.search du composer. Déterministe, zéro variance LLM.
 */
export function forcePlanDocumentaireSiExplicite(
  message: string,
  intent: TurnIntent,
  catalog: ToolCatalogEntry[],
  customApis: Parameters<typeof detectExplicitToolIntent>[2],
): TurnIntent {
  if (intent.mode !== "plan") return intent;
  if ((intent.steps ?? []).some((s) => s.toolName === "artifact.create")) return intent;
  const explicite = detectExplicitToolIntent(message, catalog, customApis);
  if (explicite?.toolName !== "artifact.create" || !explicite.document) return intent;
  return {
    mode: "plan",
    understanding: "Demande explicite d'un livrable document téléchargeable.",
    objective: message.slice(0, 400),
    steps: [
      {
        title: `Rédaction du contenu (${explicite.document.format})`,
        detail: "Rédige un contenu structuré et complet pour le document demandé.",
      },
      {
        title: `Création du document « ${explicite.document.title} »`,
        detail: "Génère le fichier téléchargeable et le range dans les livrables de la conversation.",
        toolName: "artifact.create",
        toolInput: { title: explicite.document.title, format: explicite.document.format },
      },
    ],
  } as TurnIntent;
}

/* ------------------------------------------------------------------ */
/* Completion du contenu des livrables (artifact.create)               */
/* ------------------------------------------------------------------ */

const DocumentBlocksSchema = z.object({
  title: z.string().min(1).max(300),
  // Moteur documentaire : mêmes formats que lib/documents/types.ts
  // (ArtifactFormatSchema) — un plan demandant odt/ods/odp/rtf/yaml doit
  // passer la completion comme les formats historiques.
  format: z.enum(["pdf", "docx", "xlsx", "pptx", "csv", "md", "txt", "json", "html", "odt", "ods", "odp", "rtf", "yaml"]),
  blocks: z.array(
    z.object({
      type: z.enum(["title", "heading", "paragraph", "list", "table", "code", "quote", "pageBreak"]),
      text: z.string().max(200_000).optional(),
      level: z.number().int().min(1).max(6).optional(),
      ordered: z.boolean().optional(),
      items: z.array(z.string().max(20_000)).max(2_000).optional(),
      columns: z.array(z.string().max(10_000)).max(1_000).optional(),
      rows: z.array(z.array(z.string().max(10_000)).max(1_000)).max(2_000).optional(),
      language: z.string().max(100).optional(),
    }),
  ).min(1).max(2_000),
});

/**
 * Repli déterministe du livrable (constat production 2026-12-11) : quand les
 * trois tentatives de rédaction JSON échouent (le moteur neural local ne
 * produit pas d'objet JSON — « aucun objet JSON détecté »), le document est
 * composé depuis les MATÉRIAUX RÉELS du tour — demande de l'utilisateur,
 * recherche web systématique, fichiers importés, base de connaissances —
 * chaque section portant sa provenance. Jamais de contenu inventé ; la
 * limitation du moteur est dite dans le document. Retourne null s'il n'y a
 * strictement aucun matériau (jamais de fichier vide).
 */
const FORMATS_DOCUMENT_VALIDES = new Set(["pdf", "docx", "xlsx", "pptx", "csv", "md", "txt", "json", "html", "odt", "ods", "odp", "rtf", "yaml"]);

function blocsDepuisMateriauxReels(
  ctx: TurnContext,
  titre: string | undefined,
  format: string,
): { title: string; format: string; blocks: Array<Record<string, unknown>> } | null {
  const demande = (ctx.intent.objective ?? ctx.message ?? "").trim();
  if (!demande) return null;
  const titreFinal = (titre ?? demande).slice(0, 120);
  const blocks: Array<Record<string, unknown>> = [
    { type: "title", text: titreFinal },
    { type: "paragraph", text: `Document généré par Gen3ia à partir de votre demande : « ${demande.slice(0, 600)} ».` },
  ];
  const web = (ctx.webContext ?? "").trim();
  if (web.length >= 120) {
    blocks.push({ type: "heading", level: 1, text: "Synthèse des sources web consultées" });
    // Paragraphes RÉELS de la recherche systématique — recopiés, jamais
    // réinventés (l'honnêteté prime : chaque paragraphe vient des pages lues).
    const paragraphes = web
      .split(/\n{2,}/)
      .map((p) => p.trim().replace(/\s+/g, " "))
      .filter((p) => p.length >= 80)
      .slice(0, 6);
    for (const p of paragraphes) blocks.push({ type: "paragraph", text: p.slice(0, 3000) });
  }
  const fichiers = (ctx.filesContext ?? "").trim();
  if (fichiers.length >= 80) {
    blocks.push({ type: "heading", level: 1, text: "Contenu de vos fichiers importés" });
    blocks.push({ type: "paragraph", text: fichiers.slice(0, 6000) });
  }
  const connaissances = (ctx.knowledgeContext ?? "").trim();
  if (connaissances.length >= 80) {
    blocks.push({ type: "heading", level: 1, text: "Base de connaissances du projet" });
    blocks.push({ type: "paragraph", text: connaissances.slice(0, 6000) });
  }
  blocks.push({ type: "heading", level: 1, text: "Limitation actuelle du moteur" });
  blocks.push({
    type: "paragraph",
    text: "La rédaction longue assistée par modèle n'a pas produit de chapitres développés pour ce sujet (moteur local sans fournisseur de rédaction JSON disponible). Ce document rassemble les matériaux réels collectés pendant le tour ; précisez votre demande, joignez des documents ou lancez une recherche approfondie pour enrichir le contenu.",
  });
  return {
    title: titreFinal,
    format: FORMATS_DOCUMENT_VALIDES.has(format) ? format : "pdf",
    blocks,
  };
}

/**
 * Complète l'entrée d'artifact.create quand le plan ne contient pas les blocs
 * du document : l'IA d'intention ne peut pas pré-rédiger tout un document dans
 * son budget de tokens. Un appel de rédaction dédié produit le contenu
 * intégral, puis l'outil génère le fichier réel (pdf/docx/xlsx/pptx).
 * Retourne null si la rédaction est impossible — l'étape est alors ignorée
 * avec une raison claire (jamais de fichier vide ou corrompu).
 */
async function ensureArtifactInput(
  ctx: TurnContext,
  planned: { title: string; detail?: string },
  toolInput: Record<string, unknown>,
): Promise<{ ok: true; plan: Record<string, unknown> } | { ok: false; raison: string }> {
  const hasTitle = typeof toolInput.title === "string" && toolInput.title.trim().length > 0;
  const blocks = Array.isArray(toolInput.blocks) ? (toolInput.blocks as unknown[]) : [];
  if (hasTitle && blocks.length > 0) return { ok: true, plan: toolInput };

  /**
   * Rédaction via le chemin STREAMING (le même qui produit les applications
   * web en ~35 s) : les fournisseurs « chat » livrent leurs tokens au fil de
   * l'eau et complètent bien avant les appels non-streamés, qui dépassaient
   * le budget sur un JSON de plusieurs milliers de tokens. Le texte collecté
   * est ensuite parsé en JSON (extractJsonObject) et validé par le schéma.
   */
  const draft = async (maxTokens: number, budgetMs: number) => {
    const request = {
      task: "chat" as const,
      messages: [
        {
          role: "system" as const,
          content:
            "Tu rédiges le contenu d'un document professionnel pour l'utilisateur de Gen3ia. " +
            "Tu produis UNIQUEMENT un objet JSON valide (sans texte autour, sans bloc de code) : " +
            '{ "title": "<titre court>", "format": "<format>", "blocks": [...] }. ' +
            "Blocs disponibles : title (une seule fois, en premier), heading (sections), paragraph (texte rédigé), " +
            "list (puces {items}), table ({columns, rows}) si des données le justifient, quote, pageBreak. " +
            "Le contenu doit être rédigé intégralement et de façon professionnelle : jamais de placeholder, " +
            "jamais de « … », jamais de section vide.",
        },
        {
          role: "user" as const,
          content:
            `Demande de l'utilisateur : ${ctx.message.slice(0, 2000)}\n` +
            `Objectif du plan : ${ctx.intent.objective ?? "(celui de la demande)"}\n` +
            `Étape : ${planned.title}${planned.detail ? ` — ${planned.detail}` : ""}\n` +
            `Format attendu : ${typeof toolInput.format === "string" ? toolInput.format : "pdf"}\n` +
            `Titre proposé : ${hasTitle ? String(toolInput.title) : "(à déduire de la demande)"}` +
            `${ctx.priorHistory.length > 0 ? `\n\nContexte récent de la conversation :\n${historyForModel(ctx.priorHistory, 4).map((m) => `${m.role === "user" ? "Utilisateur" : "Assistant"} : ${m.content.slice(0, 400)}`).join("\n")}` : ""}`,
        },
      ],
      provider: ctx.provider as never,
      model: ctx.model,
      preferFree: preferFreeForVisibleAnswers(),
      maxTokens,
      metadata: { userId: ctx.userId, conversationId: ctx.conversationId },
    };
    const response = await withTimeout(
      generateStream(request, { onDelta: () => undefined }).catch(() =>
        generate(request),
      ),
      budgetMs,
      "rédaction du livrable",
    );
    return DocumentBlocksSchema.parse(extractJsonObject(response.text));
  };

  try {
    // Première tentative : budget généreux, sortie complète.
    const generated = await draft(6000, 60_000);
    return {
      ok: true,
      plan: {
        ...toolInput,
        title: hasTitle ? String(toolInput.title) : generated.title,
        format: typeof toolInput.format === "string" ? toolInput.format : generated.format,
        blocks: generated.blocks,
      },
    };
  } catch (error) {
    console.error(JSON.stringify({
      event: "artifact.redaction_fallback",
      reason: error instanceof Error ? error.message : String(error),
      format: toolInput.format ?? "pdf",
    }));
    // Seconde tentative, plus resserrée : un fournisseur lent ne doit pas
    // priver l'utilisateur de son livrable (pptx/pdf/docx demandé).
    try {
      const generated = await draft(3500, 45_000);
      return {
        ok: true,
        plan: {
          ...toolInput,
          title: hasTitle ? String(toolInput.title) : generated.title,
          format: typeof toolInput.format === "string" ? toolInput.format : generated.format,
          blocks: generated.blocks,
        },
      };
    } catch (error2) {
      // TROISIÈME tentative — appel STRUCTURÉ facturé au wallet du
      // propriétaire (requiresStructuredOutput + validation zod + relance
      // corrective injectant l'écart) : le fournisseur est CONTRAINT au
      // JSON au lieu de dépendre de sa docilité. Sondage production : les
      // deux tentatives conversationnelles répondaient un texte méta hors
      // JSON (« rédaction impossible ») et l'étape était ignorée — le
      // livrable documentaire doit être produit, pas esquivé.
      console.error(JSON.stringify({
        event: "artifact.redaction_structured_fallback",
        reason: error2 instanceof Error ? error2.message : String(error2),
        format: toolInput.format ?? "pdf",
      }));
      try {
        const generated = await generateStructuredForUser({
          userId: ctx.userId,
          executionId: ctx.conversationId ? `conv_${ctx.conversationId}` : undefined,
          task: "chat",
          system:
            "Tu rédiges le contenu d'un document professionnel pour l'utilisateur de Gen3ia. " +
            "Tu produis UNIQUEMENT un objet JSON valide (sans texte autour, sans bloc de code) : " +
            '{ "title": "<titre court>", "format": "<format>", "blocks": [...] }. ' +
            "Blocs disponibles : title (une seule fois, en premier), heading (sections), paragraph (texte rédigé), " +
            "list (puces {items}), table ({columns, rows}) si des données le justifient, quote, pageBreak. " +
            "Le contenu doit être rédigé intégralement et de façon professionnelle : jamais de placeholder, " +
            "jamais de « … », jamais de section vide.",
          user:
            `Demande de l'utilisateur : ${ctx.message.slice(0, 2000)}\n` +
            `Objectif du plan : ${ctx.intent.objective ?? "(celui de la demande)"}\n` +
            `Étape : ${planned.title}${planned.detail ? ` — ${planned.detail}` : ""}\n` +
            `Format attendu : ${typeof toolInput.format === "string" ? toolInput.format : "pdf"}\n` +
            `Titre proposé : ${hasTitle ? String(toolInput.title) : "(à déduire de la demande)"}` +
            `${ctx.priorHistory.length > 0 ? `\n\nContexte récent de la conversation :\n${historyForModel(ctx.priorHistory, 4).map((m) => `${m.role === "user" ? "Utilisateur" : "Assistant"} : ${m.content.slice(0, 400)}`).join("\n")}` : ""}`,
          schema: DocumentBlocksSchema,
          maxTokens: 6_000,
          maxAttempts: 2,
        });
        return {
          ok: true,
          plan: {
            ...toolInput,
            title: hasTitle ? String(toolInput.title) : generated.title,
            format: typeof toolInput.format === "string" ? toolInput.format : generated.format,
            blocks: generated.blocks,
          },
        };
      } catch (error3) {
        const raison = error3 instanceof Error ? error3.message : String(error3);
        console.error(JSON.stringify({
          event: "artifact.redaction_echec_final",
          reason: raison,
          format: toolInput.format ?? "pdf",
        }));
        // DERNIER REPLI DÉTERMINISTE : plutôt que d'esquiver le livrable
        // demandé (constat 2026-12-11 : « étape skipped, aucun fichier »),
        // le document est construit depuis les matériaux réels du tour.
        const repli = blocsDepuisMateriauxReels(
          ctx,
          hasTitle ? String(toolInput.title) : undefined,
          typeof toolInput.format === "string" ? toolInput.format : "pdf",
        );
        if (repli) {
          console.log(JSON.stringify({
            event: "artifact.redaction_materiaux_reels",
            format: repli.format,
            blocs: repli.blocks.length,
          }));
          return { ok: true, plan: { ...toolInput, title: repli.title, format: repli.format, blocks: repli.blocks } };
        }
        // Rédaction réellement indisponible ET aucun matériau : l'étape est
        // ignorée proprement et la RAISON réelle est remontée au détail
        // d'étape (jamais un « rédaction impossible » muet).
        return { ok: false, raison };
      }
    }
  }
}

export async function runPlanTurn(ctx: TurnContext): Promise<ConversationTurnResult> {
  const onEvent = safeEmitter(ctx.onEvent);
  const streaming = Boolean(ctx.onEvent);
  const catalog = conversationToolCatalog();
  const catalogByName = new Map(catalog.map((t) => [t.name, t]));
  const plannedSteps = (ctx.intent.steps ?? []).slice(0, 8);

  const steps: RunStep[] = [
    makeStep({
      phase: "understanding",
      title: "Compréhension de la demande",
      detail: ctx.intent.understanding,
      status: "done",
    }),
    makeStep({
      phase: "plan",
      title: ctx.intent.objective?.slice(0, 200) || "Plan proposé",
      detail: plannedSteps.map((s, i) => `${i + 1}. ${s.title}`).join("\n") || "Exécution directe.",
      status: "done",
    }),
  ];

  const approvals: ConversationApproval[] = [];
  const artifacts: ConversationArtifact[] = [];

  const run = await createRun({
    userId: ctx.userId,
    conversationId: ctx.conversationId,
    projectId: ctx.projectId,
    objective: ctx.intent.objective || ctx.message.slice(0, 500),
    steps,
  });
  // Timeline persistée APRÈS CHAQUE ÉTAPE (et pas seulement à la fin du
  // plan) : si la fonction est tuée par le budget plateforme en cours de
  // route, les étapes déjà réussies restent visibles dans le fil et le run
  // n'est plus un fantôme « running » sans contenu.
  const persistSteps = async () => {
    try {
      await updateRunSteps(ctx.userId, run.id, steps);
    } catch {
      // Timeline best-effort : un incident Firestore ne doit jamais faire
      // échouer une étape dont le travail a réussi.
    }
  };
  await onEvent({ type: "run_created", run: { ...run, status: "running", steps } });
  await onEvent({ type: "status", phase: "execution", label: "Exécution du plan en cours…" });

  let executedSomething = false;
  let anyFailure = false;
  /** Sortie RÉELLE d'une étape web.search réussie : rejoint le canal
   *  knowledge de la synthèse finale (sources citées avec URL). */
  let sortieRechercheWeb: unknown = undefined;
  /** Image générée pendant ce tour (affichée sur le message final). */
  let turnImageUrl: string | undefined;
  /** LIVRAISON MÉDIA DURABLE (2026-11-12) — sortie voice.speak réussie :
   *  l'URL canonique de l'audio (re-signée à chaque résolution) est portée
   *  par le message final → lecteur <audio> du fil jouable à vie. */
  let sortieAudioDurable: string | undefined;
  /** Projet vidéo lancé par ce tour (video.create) → carte de progression
   *  et lecteur dans le fil (URL fraîche via /render, jamais présignée). */
  /** Task 143 — connecteurs Composio requis mais NON connectés par
   * l'utilisateur : collectés pendant l'exécution (erreur typée
   * CONNECTOR_MISSING) pour attacher la carte « Connecter <App> » au
   * message final — l'agent propose alors le bouton de connexion OAuth. */
  const missingConnectors: string[] = [];

  for (const planned of plannedSteps) {
    // Compétence image : l'étape image.generate est interceptée AVANT le
    // catalogue d'outils — la génération réelle (Agnes AI 2K) produit une
    // image attachée au message final et rangée dans les artefacts.
    if (planned.toolName === "image.generate") {
      const step = makeStep({
        phase: "execution",
        title: planned.title,
        detail: planned.detail,
        toolName: "image.generate",
        toolInput: planned.toolInput,
        status: "in_progress",
      });
      steps.push(step);
      await onEvent({ type: "step_update", runId: run.id, step });
      await persistSteps();
      const startedAt = new Date().toISOString();
      try {
        const image = await produceConversationImage(
          ctx,
          typeof planned.toolInput?.prompt === "string" ? planned.toolInput.prompt : undefined,
          async ({ label, stage, percent }) => {
            await onEvent({ type: "status", phase: "image", label, stage, percent });
          },
        );
        step.status = "done";
        step.startedAt = startedAt;
        step.finishedAt = new Date().toISOString();
        step.output = `Image générée avec ${image.model}.`;
        executedSomething = true;
        turnImageUrl = image.inlineDataUrl ?? image.imageUrl;
        const artifact = await createArtifact({
          userId: ctx.userId,
          conversationId: ctx.conversationId,
          projectId: ctx.projectId,
          runId: run.id,
          type: "image",
          title: (typeof planned.toolInput?.prompt === "string" && planned.toolInput.prompt.trim() ? planned.toolInput.prompt.trim() : ctx.message).slice(0, 80),
          url: image.inlineDataUrl ?? image.imageUrl,
          storagePath: image.storagePath,
          note: `Généré par le moteur neuronal Gen3 (${image.model})`,
        });
        artifacts.push(artifact);
        step.artifactId = artifact.id;
        await onEvent({ type: "artifact_created", artifact });
      } catch (error) {
        step.status = "failed";
        step.startedAt = startedAt;
        step.finishedAt = new Date().toISOString();
        step.output = error instanceof Error ? error.message : "La génération d'image a échoué.";
        anyFailure = true;
      }
      await onEvent({ type: "step_update", runId: run.id, step });
      await persistSteps();
      continue;
    }

    const toolEntry = planned.toolName ? catalogByName.get(planned.toolName) : undefined;
    if (planned.toolName && !toolEntry) {
      const step = makeStep({
        phase: "tools",
        title: planned.title,
        detail: `Outil demandé introuvable dans le catalogue : ${planned.toolName}`,
        status: "skipped",
      });
      steps.push(step);
      await onEvent({ type: "step_update", runId: run.id, step });
      await persistSteps();
      continue;
    }

    let toolName = planned.toolName ?? undefined;
    const risk = toolEntry?.risk ?? "low";
    // OUTILS INTERNES (directive 10-10 amendée v2.1) : la génération
    // d'image/vidéo/audio, les fichiers, mémoires et automatisations Gen3ia
    // ne demandent PAS d'approbation — même si le planificateur ou un risque
    // résiduel les marque sensibles. EXCEPTION (audit P1, niveau ÉLEVÉ) :
    // file.delete / schedule.delete / workflow.delete / email.send /
    // terminal.run restent internes mais exigent une confirmation humaine
    // explicite (irréversible, effet externe réel ou commande arbitraire).
    const internalTool = toolName ? INTERNAL_ACTION_TOOLS.has(toolName) : false;
    const interneNiveauEleve = toolName
      ? OUTILS_INTERNES_NIVEAU_ELEVE.has(toolName)
      : false;
    let sensitive = internalTool
      ? interneNiveauEleve
      : planned.sensitive === true || (toolName ? stepRequiresApproval(risk) : false);

    // APPROBATION CONDITIONNELLE (demande utilisateur) : quand l'app externe
    // ciblée est DÉJÀ CONNECTÉE par l'utilisateur (statut actif), l'agent
    // agit directement — aucune carte de validation. L'approbation ne reste
    // requise que si l'app est non connectée (ou inconnue) et pour le
    // plancher de sécurité invariant (risque critical / ads.publish /
    // file.delete / phone.call).
    let connectedBypass = false;
    if (toolName && sensitive && risk !== "critical") {
      try {
        connectedBypass = await isExternalAppConnected(
          ctx.userId,
          toolName,
          (planned.toolInput ?? {}) as Record<string, unknown>,
        );
      } catch {
        connectedBypass = false;
      }
      if (connectedBypass) {
        sensitive = false;
        console.log(JSON.stringify({
          event: "approval.bypassed_connected_app",
          userId: ctx.userId,
          conversationId: ctx.conversationId,
          toolName,
          risk,
        }));
      }
    }

    // Mode « Autoriser automatiquement » : les actions sensibles NON critiques
    // s'exécutent directement (piste d'audit), le plancher de sécurité reste
    // invariant (ads.publish / file.delete / risque critical).
    const autoAllowed = toolName ? isAutoApprovable(ctx.authorizationMode, toolName, risk) : false;
    if (autoAllowed) {
      console.log(JSON.stringify({
        event: "approval.auto_approved",
        reason: AUTO_APPROVAL_AUDIT_REASON,
        userId: ctx.userId,
        conversationId: ctx.conversationId,
        toolName,
        risk,
      }));
    }

    if (toolName && sensitive && !autoAllowed) {
      // Approbation inline : l'étape reste en attente, un outil de contrôle
      // humain est créé avec impact, périmètre de données et coût estimé.
      const step = makeStep({
        phase: "approval",
        title: planned.title,
        detail: planned.detail ?? toolEntry?.description,
        toolName,
        toolInput: planned.toolInput,
        status: "awaiting",
      });
      steps.push(step);
      await onEvent({ type: "step_update", runId: run.id, step });
      await persistSteps();
      const approval = await createApproval({
        userId: ctx.userId,
        conversationId: ctx.conversationId,
        runId: run.id,
        stepId: step.id,
        toolName,
        title: planned.title,
        impact: planned.detail ?? toolEntry?.description ?? planned.title,
        dataScope: dataScopeForTool(toolName, planned.toolInput),
        estimatedCost: estimatedCostForTool(toolName),
        risk,
      });
      approvals.push(approval);
      await onEvent({ type: "approval_created", approval });
      continue;
    }

    // Étape exécutable immédiatement.
    const step = makeStep({
      phase: toolName ? "execution" : "result",
      title: planned.title,
      detail: autoAllowed
        ? `${planned.detail ?? toolEntry?.description ?? ""}\n(${AUTO_APPROVAL_AUDIT_REASON})`
        : planned.detail,
      toolName,
      toolInput: planned.toolInput,
      status: "in_progress",
    });
    steps.push(step);
    await onEvent({ type: "step_update", runId: run.id, step });
    await persistSteps();

    if (toolName) {
      const startedAt = new Date().toISOString();
      let toolInput = (planned.toolInput ?? {}) as Record<string, unknown>;
      // GARDE ANTI-ERREUR : une écriture (méthode/corps énoncés) ne doit
      // JAMAIS passer par web.api (lecture seule) — réécrite en web.api.write.
      if (toolName === "web.api" && catalogByName.get("web.api.write")) {
        const writeIntent = detectApiWriteIntent(ctx.message);
        const hasWriteShape = typeof toolInput.method === "string" || toolInput.body !== undefined;
        if (hasWriteShape || writeIntent) {
          toolName = "web.api.write";
          toolInput = {
            ...toolInput,
            method: (toolInput.method as string) ?? writeIntent?.method ?? "POST",
            ...(toolInput.body !== undefined ? {} : writeIntent?.body ? { body: writeIntent.body } : {}),
          };
          console.log(JSON.stringify({ event: "tool_route_corrected", from: "web.api", to: "web.api.write", conversationId: ctx.conversationId }));
        }
      }
      if (toolName === "artifact.create") {
        // Le contenu du livrable est finalisé juste avant la génération du
        // fichier : jamais de document vide ni d'échec zod opaque.
        const completed = await ensureArtifactInput(ctx, planned, toolInput);
        if (!completed.ok) {
          step.status = "skipped";
          step.detail = `${step.detail ? `${step.detail}\n` : ""}Contenu du livrable indisponible (rédaction impossible pour le moment) — aucun fichier créé. Raison technique : ${completed.raison.slice(0, 300)}`.trim();
          step.finishedAt = new Date().toISOString();
          await onEvent({ type: "step_update", runId: run.id, step });
      await persistSteps();
          continue;
        }
        toolInput = completed.plan;
      }
      const result = await executerOutilViaGateway({ origine: "conversation",
        userId: ctx.userId,
        executionId: run.id,
        projectId: ctx.projectId,
        toolName,
        input: toolInput,
        policy: CONVERSATION_EXECUTION_POLICY,
      });
      step.startedAt = startedAt;
      step.finishedAt = new Date().toISOString();
      if (result.success) {
        step.status = "done";
        step.output = condenseToolOutput(result.output);
        executedSomething = true;
        if (toolName === "web.search" || toolName === "web.deep_research") {
          // La matière réelle de la recherche est conservée pour la synthèse
          // (le condensé d'étape ne suffit pas à citer les sources). Constat
          // navigateur 2026-12-11 : deep_research lisait 11+ pages mais sa
          // sortie n'arrivait jamais à la synthèse (capturé pour web.search
          // seul) — le rapport réel prime désormais sur le texte générique.
          sortieRechercheWeb = result.output;
        }
        if (TOOL_OUTPUT_ARTIFACTS.has(toolName)) {
          // Capture RÉELLE de la sortie média (avant l'artefact) : l'URL
          // durable / l'id projet alimentent le message final — le lecteur
          // et la carte vidéo du fil ne dépendent JAMAIS d'un lien
          // présigné expirable ni d'un artifact_created non rendu.
          const sortieMedia = (result.output ?? {}) as Record<string, unknown>;
          if (toolName === "voice.speak") {
            const { urlDurableRelative } = await import("@/lib/media/url-durable");
            sortieAudioDurable =
              (typeof sortieMedia.url === "string" ? urlDurableRelative(sortieMedia.url) : null) ?? sortieAudioDurable;
          }
          // musique.creer (demande « crée une musique de 2 min ») : même
          // contrat que la voix — la clé permanente devient le LIEN DURABLE
          // du message (lecteur audio du fil re-signé à chaque résolution).
          if (toolName === "musique.creer") {
            const { urlDurableRelative } = await import("@/lib/media/url-durable");
            sortieAudioDurable =
              (typeof sortieMedia.url === "string" ? urlDurableRelative(sortieMedia.url) : null) ?? sortieAudioDurable;
          }
          const artifact = await artifactFromToolOutput({
            userId: ctx.userId,
            conversationId: ctx.conversationId,
            projectId: ctx.projectId,
            runId: run.id,
            toolName,
            toolInput: planned.toolInput ?? {},
            output: result.output,
          });
          if (artifact) {
            artifacts.push(artifact);
            step.artifactId = artifact.id;
            await onEvent({ type: "artifact_created", artifact });
          }
        }
      } else {
        step.status = "failed";
        step.output = result.error;
        anyFailure = true;
        // Task 143 — connecteur manquant : le toolkit est proposé à la
        // connexion (bouton OAuth sous la réponse), pas seulement signalé.
        const missing = parseConnectorMissing(result.error);
        if (missing && !missingConnectors.includes(missing.toolkit)) {
          missingConnectors.push(missing.toolkit);
        }
      }
      await onEvent({ type: "step_update", runId: run.id, step });
      await persistSteps();
    } else {
      // Étape de rédaction : traitée par le modèle à la synthèse finale.
      step.status = "done";
      step.finishedAt = new Date().toISOString();
      await onEvent({ type: "step_update", runId: run.id, step });
      await persistSteps();
    }
  }

  // 4) Statut final du run : en attente de validations, terminé, ou échec partiel.
  const hasPending = approvals.length > 0;
  const runStatus = hasPending
    ? ("awaiting_approval" as const)
    : anyFailure && !executedSomething
      ? ("failed" as const)
      : ("completed" as const);
  const resultStep = makeStep({
    phase: "result",
    title: hasPending ? "En attente de votre validation" : "Résultat",
    detail: hasPending
      ? `${approvals.length} action(s) sensible(s) attend(ent) votre approbation ci-dessous.`
      : `${steps.filter((s) => s.status === "done").length} étape(s) réalisée(s).`,
    status: "done",
  });
  steps.push(resultStep);
  await onEvent({ type: "step_update", runId: run.id, step: resultStep });
  await onEvent({ type: "run_status", runId: run.id, status: hasPending ? "awaiting_approval" : runStatus });

  // 5) Synthèse finale de l'assistant (en flux quand le client suit le tour).
  await onEvent({ type: "status", phase: "synthesis", label: "Rédaction du résultat…" });
  const summary = await summarizePlanTurn(ctx, run, steps, artifacts, approvals, hasPending, streaming ? (delta) => onEvent({ type: "message_delta", delta }) : undefined, sortieRechercheWeb);

  if (hasPending) {
    await updateRunSteps(ctx.userId, run.id, steps);
  } else {
    await finalizeRun(ctx.userId, run.id, runStatus, steps);
  }
  // AUTO-AMÉLIORATION : issue réelle de l'exécution enregistrée (leçons des
  // échecs + progression de complexité) — le système évolue à chaque run.
  void recordRunOutcome({
    userId: ctx.userId,
    objective: run.objective || ctx.message,
    status: runStatus,
    complexityScore: ctx.complexityScore,
    failedSteps: steps
      .filter((s) => s.status === "failed")
      .slice(0, 3)
      .map((s) => ({ title: s.title, detail: s.detail })),
  }).catch(() => undefined);

  const assistantMessage = await appendMessage({
    conversationId: ctx.conversationId,
    userId: ctx.userId,
    role: "assistant",
    // Contrat ARTEFACTS : tout artefact « app » produit par le plan reçoit
    // son lien web d'aperçu dans le message final.
    content: appendPreviewLinks(summary, artifacts),
    runId: run.id,
    generationStatus: "complete",
    ...(turnImageUrl ? { imageUrl: turnImageUrl } : {}),
    // LIVRAISON MÉDIA DURABLE : lecteur audio + carte vidéo du fil.
    ...(sortieAudioDurable ? { audioUrl: sortieAudioDurable } : {}),
    // Task 143 — connecteurs manquants détectés pendant l'exécution : la
    // carte « Connecter <App> » (bouton OAuth) est rendue sous la réponse.
    ...(missingConnectors.length > 0 ? { missingConnectors: uniqueToolkits(missingConnectors) } : {}),
  });
  await onEvent({ type: "message_complete", message: assistantMessage });

  return {
    conversationId: ctx.conversationId,
    userMessage: ctx.userMessage,
    assistantMessage,
    run: { ...run, status: runStatus, steps },
    artifacts,
    approvals,
    intent: ctx.intent,
  };
}

/** Détecte une réponse GÉNÉRIQUE du corpus (méthode de raisonnement ou charte
 *  de vocation) — constat navigateur 2026-12-11 : après une recherche web
 *  RÉELLE (web.deep_research, pages lues), la synthèse livrait la méthode
 *  « planification » au lieu du rapport fondé sur les pages. Ces textes
 *  génériques ne répondent pas à la demande : quand un matériau réel
 *  (rapport de recherche) existe, il prime. */
function reponseGeneriqueCorpus(texte: string): boolean {
  if (!texte) return false;
  return (
    texte.includes("charte de vocation gen3") ||
    texte.includes("Un plan part de l'objectif final") ||
    texte.includes("fait partie de mon cadre d'apprentissage")
  );
}

/** Synthèse lisible du tour de plan (modèle, avec repli déterministe). */
async function summarizePlanTurn(
  ctx: TurnContext,
  run: ConversationRun,
  steps: RunStep[],
  artifacts: ConversationArtifact[],
  approvals: ConversationApproval[],
  hasPending: boolean,
  onDelta?: (delta: string) => Promise<void> | void,
  sortieRechercheWeb?: unknown,
): Promise<string> {
  // RECHERCHE WEB TEMPS RÉEL : la sortie réelle de web.search alimente DEUX
  // canaux distincts — 1) le RAPPORT utilisateur (visible, sans sources) au
  // repli déterministe ; 2) le canal knowledge interne (bloc pont avec URL)
  // que seul le moteur de synthèse lit pour ancrer sa réponse.
  const blocRecherche = blocContexteDepuisSortieRecherche(sortieRechercheWeb);
  const rapportRecherche = rapportDepuisSortieRecherche(sortieRechercheWeb);
  const knowledgeContext =
    [ctx.knowledgeContext, blocRecherche].filter(Boolean).join("\n\n---\n\n") || undefined;
  const deterministic = [
    `**${run.objective}**`,
    "",
    steps
      .filter((s) => s.phase !== "understanding" && s.phase !== "plan")
      .map((s) => {
        const mark = s.status === "done" ? "✓" : s.status === "awaiting" ? "⏸" : s.status === "failed" ? "✕" : "·";
        return `${mark} ${s.title}${s.output ? ` — ${s.output.slice(0, 300)}` : ""}`;
      })
      .join("\n"),
    // Repli déterministe honnête : le RAPPORT de recherche (pas la liste
    // des sources) — l'utilisateur ne voit que la matière analysée.
    rapportRecherche ? `\n${rapportRecherche}` : "",
    artifacts.length > 0
      ? `\nArtefacts produits (téléchargement direct) :\n${artifacts
          .map((a) => `- [${a.title}](/api/files/artifacts/${a.id}?redirect=1)`)
          .join("\n")}`
      : "",
    hasPending ? "\n⚠️ Des actions sensibles attendent votre validation avant exécution." : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    // PERSONNALITÉ (défaut Gen3 + personnalisation par utilisateur) : la
    // synthèse du plan parle aussi avec la voix choisie par l'utilisateur —
    // le ton n'affaiblit JAMAIS les règles d'honnêteté énoncées ci-dessus.
    const personnalite = await lirePersonnaliteUtilisateur(ctx.userId);
    const request = {
      task: "chat" as const,
      messages: [
        {
          role: "system" as const,
          content:
            "Tu synthétises le résultat d'un plan d'exécution pour l'utilisateur de Gen3ia. " +
            "Style : concis, factuel, orienté résultat. Mentionne les artefacts créés et, s'il y en a, " +
            "les actions sensibles qui attendent sa validation. Pas de markdown de titre (#). " +
            "RECHERCHE WEB SANS LISTE DE SOURCES : quand un canal recherche web est fourni (rapport), " +
            "appuie-toi sur ce rapport et ne produis JAMAIS de liste automatique de sources, de liens " +
            "ni d'URLs ; les détails bruts ne sont cités que si l'utilisateur les demande explicitement. " +
            "RÈGLE ABSOLUE D'HONNÊTETÉ : une étape marquée [failed] n'est PAS livrée — ne dis JAMAIS " +
            "qu'un résultat est livré/terminé/produit si l'étape correspondante est en échec ; cite " +
            "explicitement chaque échec et ce qui reste à faire. Les étapes [done] seules peuvent " +
            "être annoncées comme réalisées, avec leur sortie réelle.\n\n" +
            `PERSONNALITÉ DE LA RÉPONSE (ton et longueur uniquement — n'affaiblit JAMAIS les règles d'honnêteté ci-dessus) :\n${sectionPersonnalite(personnalite)}\n\n` +
            // RESPONSE INTELLIGENCE : structure de réponse guidée (même
            // pipeline que le chat) — la forme, jamais le fond.
            directivePour(ctx.message, ctx.attachments?.length ?? 0),
        },
        {
          role: "user" as const,
          content:
            `Demande : ${ctx.message.slice(0, 1000)}\nObjectif du plan : ${run.objective}\n` +
            `Étapes :\n${steps.map((s) => `- [${s.status}] ${s.title}${s.output ? ` : ${s.output.slice(0, 400)}` : ""}`).join("\n")}\n` +
            `Artefacts : ${artifacts.map((a) => `${a.title} (${a.type})`).join(", ") || "aucun"}\n` +
            `Validations en attente : ${approvals.map((a) => `${a.title} — impact : ${a.impact}`).join(" ; ") || "aucune"}` +
            (ctx.filesContext ? `\n\nContenu réel des fichiers importés :${ctx.filesContext}` : ""),
        },
      ],
      preferFree: preferFreeForVisibleAnswers(),
      maxTokens: 1200,
      knowledgeContext,
      metadata: { userId: ctx.userId, conversationId: ctx.conversationId },
    };
    if (onDelta) {
      // Synthèse en flux : les fragments rejoignent le fil en direct.
      const response = await withTimeout(
        generateStream(request, { onDelta }),
        SUMMARY_BUDGET_MS,
        "synthèse du plan",
      );
      const texteBrut = reponseGeneriqueCorpus(response.text || "") && rapportRecherche
        ? deterministic
        : response.text || deterministic;
      return appendFailureAppendix(finaliserSynthese(texteBrut, ctx), steps);
    }
    const response = await withTimeout(generate(request), SUMMARY_BUDGET_MS, "synthèse du plan");
    const texteBrut = reponseGeneriqueCorpus(response.text || "") && rapportRecherche
      ? deterministic
      : response.text || deterministic;
    return appendFailureAppendix(finaliserSynthese(texteBrut, ctx), steps);
  } catch {
    // Synthèse indisponible (ou flux interrompu) : le repli déterministe est
    // renvoyé d'un bloc — le client remplace le texte en cours par la version
    // finale au moment de message_complete.
    return appendFailureAppendix(finaliserSynthese(deterministic, ctx), steps);
  }
}

/** RESPONSE INTELLIGENCE — finalisation de la synthèse de plan (forme
 *  uniquement : normalisation markdown, déduplication exacte hors code,
 *  validation journalisée). Fail-soft : la synthèse d'origine est livrée
 *  si le pipeline rencontre un problème. */
function finaliserSynthese(texte: string, ctx: TurnContext): string {
  try {
    return finaliserReponse(texte, ctx.message, ctx.attachments?.length ?? 0).texte;
  } catch {
    return texte;
  }
}

/**
 * HONNÊTETÉ DE LIVRAISON (étape 3) : annexe DÉTERMINISTE ajoutée au texte
 * final dès qu'une étape est en échec — même si la synthèse LLM omet ou
 * minimise les échecs, l'utilisateur voit la liste exacte de ce qui n'est
 * PAS livré. Pure, testée sans LLM.
 */
export function planFailureAppendix(steps: RunStep[]): string | undefined {
  const failed = steps.filter((s) => s.status === "failed");
  if (failed.length === 0) return undefined;
  const lines = failed.slice(0, 5).map((s) => `- ${s.title}${s.output ? ` — ${s.output.slice(0, 200)}` : ""}`);
  return [
    "",
    "⚠️ Mission incomplète — les éléments suivants ne sont PAS livrés :",
    ...lines,
    failed.length > 5 ? `- … et ${failed.length - 5} autre(s)` : "",
    "Relancez ou demandez-moi de reprendre la mission pour compléter ces étapes.",
  ].filter(Boolean).join("\n");
}

function appendFailureAppendix(text: string, steps: RunStep[]): string {
  const appendix = planFailureAppendix(steps);
  return appendix ? `${text}${appendix}` : text;
}

/* ------------------------------------------------------------------ */
/* Artefact issu d'une sortie d'outil                                  */
/* ------------------------------------------------------------------ */

/** Détecte le type d'artefact adapté à la sortie d'un outil de création. */
export function inferArtifactType(toolName: string, output: unknown): "code" | "document" | "table" | "image" | "report" | "file" | "audio" {
  const outputStr = typeof output === "string" ? output : JSON.stringify(output ?? {});
  if (/data:audio|audio\/|voice\.speak/i.test(outputStr) || toolName.includes("voice")) return "audio";
  if (/image|png|jpe?g|webp/i.test(outputStr)) return "image";
  if (toolName.includes("zip")) return "file";
  if (/```|function |const |class |import /.test(outputStr)) return "code";
  if (/\|.*\|/.test(outputStr) && outputStr.split("\n").filter((l) => l.includes("|")).length > 2) return "table";
  return "document";
}

export async function artifactFromToolOutput(params: {
  userId: string;
  conversationId: string;
  projectId?: string;
  runId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  output: unknown;
}): Promise<ConversationArtifact | null> {
  const outputRecord = (params.output && typeof params.output === "object" ? params.output : {}) as Record<string, unknown>;
  const content =
    typeof params.output === "string"
      ? params.output
      : typeof outputRecord.content === "string"
        ? outputRecord.content
        : typeof outputRecord.markdown === "string"
          ? outputRecord.markdown
          : undefined;
  const url = typeof outputRecord.url === "string" ? outputRecord.url : undefined;
  // Voix générée (voice.speak) : l'audio arrive en data URI. Il est copié
  // dans le stockage permanent quand R2 est configuré, sinon conservé en
  // data URI (bornée) — l'utilisateur obtient un artefact AUDIO lisible et
  // téléchargeable au lieu d'un base64 tronqué dans la timeline.
  const audioDataUri = typeof outputRecord.audioDataUri === "string" && outputRecord.audioDataUri.startsWith("data:audio/")
    ? outputRecord.audioDataUri
    : undefined;
  // Task 113 — l'outil voice.speak a DÉJÀ archivé l'audio en permanence
  // (champ `url` = clé R2 users/<uid>/permanent/ai-audio/…) : on la RÉUTILISE
  // comme storagePath de l'artefact au lieu de re-uploader une deuxième
  // copie — moins d'I/O et surtout PLUS JAMAIS d'artefact audio sans clé
  // résolvable (l'ancien catch muet produisait un artefact dont l'`url`
  // brute n'était pas une URL : lecteur audio muet pour l'utilisateur).
  const toolPermanentKey =
    typeof outputRecord.url === "string" && outputRecord.url.startsWith(`users/${params.userId}/permanent/`)
      ? outputRecord.url
      : undefined;
  let audioStoragePath: string | undefined;
  let audioInlineContent: string | undefined;
  if (audioDataUri && !toolPermanentKey) {
    try {
      const [header, base64] = audioDataUri.split(",");
      const mime = header.slice(5).replace(/;base64$/, "") || "audio/mpeg";
      const buffer = Buffer.from(base64 ?? "", "base64");
      if (buffer.length > 0 && isR2Configured()) {
        const ext = mime.includes("wav") ? "wav" : mime.includes("ogg") ? "ogg" : "mp3";
        const key = `users/${params.userId}/permanent/ai-audio/${Date.now()}-${randomUUID()}.${ext}`;
        await uploadToR2(key, buffer, mime);
        audioStoragePath = key;
      } else if (buffer.length > 0 && audioDataUri.length <= 600_000) {
        audioInlineContent = audioDataUri;
      }
    } catch (audioError) {
      // Task 113 — incident JOURNALISÉ (plus de catch muet) : l'audio reste
      // livrable via le data URI inline si la taille le permet.
      console.warn(
        "[conversation] persistance R2 de l'audio voice.speak échouée — repli inline si possible :",
        audioError instanceof Error ? audioError.message : String(audioError),
      );
      if (audioDataUri.length <= 600_000) audioInlineContent = audioDataUri;
    }
  }
  // Les livrables de documents (artifact.create) exposent `storageKey` —
  // même contrat que path/key : le fichier reste téléchargeable depuis le
  // panneau des artefacts (service signé ou repli inline sans R2).
  const storagePath =
    typeof outputRecord.path === "string"
      ? outputRecord.path
      : typeof outputRecord.key === "string"
        ? outputRecord.key
        : typeof outputRecord.storageKey === "string"
          ? outputRecord.storageKey
          : undefined;
  if (!content && !url && !storagePath && !audioStoragePath && !toolPermanentKey && !audioInlineContent) return null;

  const inputTitle = typeof params.toolInput.title === "string" ? params.toolInput.title : undefined;
  const inputFilename = typeof params.toolInput.filename === "string" ? params.toolInput.filename : typeof params.toolInput.name === "string" ? params.toolInput.name : undefined;
  const isAudioArtifact = Boolean(audioStoragePath || toolPermanentKey || audioInlineContent);
  const type = isAudioArtifact
    ? "audio"
    : inferArtifactType(params.toolName, params.output ?? "");
  const note = isAudioArtifact
    ? "Audio généré par la voix IA"
    : `Produit par l'outil ${params.toolName}`;
  return createArtifact({
    userId: params.userId,
    conversationId: params.conversationId,
    projectId: params.projectId,
    runId: params.runId,
    type,
    title: (inputTitle || inputFilename || `Artefact — ${params.toolName}`).slice(0, 200),
    language: typeof params.toolInput.language === "string" ? params.toolInput.language : undefined,
    filename: inputFilename ?? (type === "audio" ? `voix-${Date.now()}.mp3` : undefined),
    content: audioInlineContent ?? content,
    // Task 113 — la clé permanente du tool (archivage à la source) prime :
    // l'artefact est TOUJOURS résolvable via /api/storage/permanent.
    storagePath: audioStoragePath ?? toolPermanentKey ?? storagePath,
    url,
    note,
  });
}
