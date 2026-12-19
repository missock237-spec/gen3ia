import { NextRequest, NextResponse } from "next/server";
import { errorStatus } from "@/lib/security/http-errors";
import { z } from "zod";
import { randomUUID } from "crypto";

// SYSTÈME AGENT RÉSERVÉ (demande n°5) : lancement de missions fermé aux
// utilisateurs standard (403 « réservé au système IA ») — admin conservé.
// Le chemin IA légitime reste l'activation interne (lib/agents/system-activation.ts)
// et le suivi de mission /api/agents/runs/[runId].
import { requireAgentSystemAccess } from "@/lib/security/agent-system-access";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import {
  AgentRuntime,
  RuntimePlanSchema,
} from "@/lib/agents/runtime";
import { executionLogger, safeError } from "@/lib/observability/logger";
import { recordExecutionMetrics } from "@/lib/observability/otel";
import { buildPlanExecutionPolicy } from "@/lib/agents/runtime/plan-policy";
import { tickQueueConfigured, enqueueMissionTick } from "@/lib/queue/tick-queue";
import {
  createQueuedMission,
  markMissionEnqueueFailed,
} from "@/lib/queue/mission-queue";
import { assertOrgAttach } from "@/lib/tenants/resource-access";
import { OutcomeContractSchema } from "@/lib/agents/outcome-contract";
import { applyOutcomeCredit, shouldCreditOutcomeFailure } from "@/lib/billing/outcome-credits";
import { captureMissionEscrow, reserveMissionEscrow } from "@/lib/billing/mission-escrow";
import { recordFailureClusters } from "@/lib/agents/evolution";
import { requiertCreditsOu402 } from "@/lib/billing/effort";

/**
 * Exécution d'un agent (API développeur + interne).
 *
 * Deux modes (recommandation A de l'audit de production — file d'attente des
 * tâches longues, désormais portée par la FILE DE TICKS R2) :
 *
 *  - ASYNC (défaut quand la file est configurée) : la mission est
 *    enregistrée (document `missionQueue`) et enfilée ; la réponse 202
 *    renvoie immédiatement `runId` + URLs de suivi (polling SSE/status).
 *    L'exécution se fait PAR TRANCHES dans /api/queue/mission-tick : une
 *    mission de plusieurs minutes survit aux fenêtres serverless (60 s),
 *    le client peut se déconnecter sans la tuer.
 *  - SYNC (fallback : file non configurée, ou `mode:"sync"` explicite) :
 *    exécution dans la requête comme avant — compatibilité totale avec les
 *    intégrations existantes. `maxDuration = 300` (Task 124 : 60 s coupaient
 *    les missions synchrones multi-étapes ; le runtime checkpointe après
 *    chaque étape, un kill plateforme ne perd jamais le travail payé).
 */

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const RunAgentSchema = z.object({
  objective: z.string().min(3).max(50_000),
  projectId: z.string().trim().min(1).max(128).optional(),
  /** Organisation propriétaire de la mission (Task 58) : l'appelant doit en être membre (validation AVANT toute écriture). */
  orgId: z.string().trim().min(1).max(128).optional(),
  plan: RuntimePlanSchema
    .omit({ executionId: true, objective: true })
    .optional(),
  /** Contrat de résultat (concepts #1/#2) : critères d'acceptation mesurables — la mission ne sera « completed » que s'ils sont vérifiés ; un échec déclenche un avoir automatique. */
  outcomeContract: OutcomeContractSchema.optional(),
  /** « auto » (défaut) : async si la file est configurée, sinon sync. */
  mode: z.enum(["auto", "async", "sync"]).optional(),
});

export async function POST(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  const log = executionLogger({ requestId });
  const startedAt = Date.now();

  try {
    const user = await requireAgentSystemAccess(request);
    // Même classe de coût que /api/agents/[id]/run (12/5min) et
    // /api/v1/agents/[agentId]/run (30/5min) : l'entrée SDK/interne sans
    // limite pourrait enfiler des centaines de missions facturées.
    const limit = await enforceRateLimit(`mission-run:${user.uid}`, { limit: 30, windowMs: 5 * 60 * 1000 });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Trop d'executions rapprochees. Reessayez dans quelques minutes.", requestId },
        { status: 429, headers: { "x-request-id": requestId, "retry-after": String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))) } },
      );
    }
    const body = await request.json();
    const parsed = RunAgentSchema.safeParse(body);

    if (!parsed.success) {
      log.warn({ event: "agent.request.invalid", issues: parsed.error.issues }, "Invalid agent request");
      return NextResponse.json(
        { error: parsed.error.flatten(), requestId },
        { status: 400, headers: { "x-request-id": requestId } },
      );
    }

    if (parsed.data.projectId) {
      const { getDeveloperProject } = await import("@/lib/developer/projects");
      if (!(await getDeveloperProject(user.uid, parsed.data.projectId))) {
        return NextResponse.json({ error: "Projet introuvable ou inaccessible", requestId }, { status: 403 });
      }
    }

    // Cloisonnement multi-tenant (Task 58) : l'orgId explicite n'est accepté
    // que si l'appelant est membre de l'organisation — garde AVANT toute
    // écriture (file ou exécution).
    if (parsed.data.orgId) {
      try {
        await assertOrgAttach(user.uid, parsed.data.orgId);
      } catch {
        return NextResponse.json({ error: "Organisation introuvable ou accès refusé", requestId }, { status: 403 });
      }
    }

    const executionId = randomUUID();
    const executionLog = log.child({ executionId, userId: user.uid, projectId: parsed.data.projectId, ...(parsed.data.orgId ? { orgId: parsed.data.orgId } : {}) });

    // EFFORT DE REQUÊTE (demande utilisateur) : 10 crédits/jour par run
    // d'agent — débit AVANT l'exécution (le séquestre wallet des missions
    // reste séparé : argent réel ≠ crédits journaliers).
    const garde = await requiertCreditsOu402({
      userId: user.uid,
      effort: "agent_run",
      reference: `agent_run_${user.uid}_${executionId}`,
      metadata: { requestId },
    });
    if (garde) return garde;

    const plan = parsed.data.plan ?? {
      steps: [
        {
          id: "step_1",
          type: "llm",
          name: "Execute objective",
          description: parsed.data.objective,
          dependencies: [],
          status: "pending",
          input: {},
          skillIds: [],
          maxRetries: 2,
          timeoutMs: 120_000,
          sideEffect: false,
          requiresApproval: false,
        },
      ],
      maxConcurrency: 4,
      maxIterations: 10,
    };

    const runtimePlan = {
      ...plan,
      executionId,
      objective: parsed.data.objective,
    };

    // ---- File d'attente (mode async) --------------------------------
    const wantsAsync = parsed.data.mode === "async" || (parsed.data.mode !== "sync" && tickQueueConfigured());
    if (wantsAsync && tickQueueConfigured()) {
      const runId = randomUUID();
      // ESCROW V2 (Task 114-a) : le frais de résultat est RÉSERVÉ au
      // lancement — fonds insuffisants → 402 canonique, AUCUNE mission créée.
      // Panne d'infrastructure → fail-soft (capture en rattrapage prévue).
      const escrow = await reserveMissionEscrow({ userId: user.uid, executionId, runId });
      if (!escrow.ok) {
        executionLog.warn({ event: "execution.escrow.rejected", reason: escrow.reason }, "Escrow refusé — mission non créée");
        return NextResponse.json(
          {
            error: "Solde insuffisant pour lancer cette mission. Rechargez votre portefeuille.",
            reason: "insufficient_funds",
            requestId,
          },
          { status: 402, headers: { "x-request-id": requestId } },
        );
      }
      try {
        await createQueuedMission({
          runId,
          executionId,
          userId: user.uid,
          objective: parsed.data.objective,
          ...(parsed.data.projectId ? { projectId: parsed.data.projectId } : {}),
          ...(parsed.data.orgId ? { orgId: parsed.data.orgId } : {}),
          ...(parsed.data.outcomeContract ? { outcomeContract: parsed.data.outcomeContract } : {}),
          plan: runtimePlan,
        });
        // ORIGINE CANONIQUE (fix CodeQL request-forgery) : enqueueMissionTick
        // résout GEN3IA_APP_ORIGIN en interne (allowlist serveur).
        const published = await enqueueMissionTick(runId);
        executionLog.info(
          { event: "execution.queued", runId, messageId: published.ok ? published.messageId : undefined, steps: runtimePlan.steps.length },
          "Mission enfilée (exécution par tranches)",
        );
        return NextResponse.json(
          {
            runId,
            executionId,
            requestId,
            status: "queued",
            async: true,
            statusUrl: `/api/agents/runs/${runId}`,
            streamUrl: `/api/agents/runs/${runId}/stream`,
            pollSeconds: 2,
          },
          { status: 202, headers: { "x-request-id": requestId } },
        );
      } catch (error) {
        // Enfilement impossible (création ou publish) : échec HONNÊTE — la
        // mission est marquée failed dans la file (si le document existe) et
        // on ne bascule PAS silencieusement en sync : l'appelant a demandé
        // une exécution détachée (client mobile, mission > 60 s), un
        // démarrage synchrone serait coupé par la plateforme sans qu'il le
        // sache.
        if (parsed.data.mode === "async") {
          await markMissionEnqueueFailed(runId, error);
          // ESCROW V2 : enfilement impossible → mission échue → le frais
          // réservé est LIBÉRÉ (fail-soft).
          await captureMissionEscrow({ userId: user.uid, executionId, missionStatus: "failed", runId }).catch(() => undefined);
          executionLog.error({ event: "execution.enqueue.failed", runId, error: safeError(error) }, "Enfilement impossible");
          return NextResponse.json(
            {
              error: `File d'attente indisponible : ${error instanceof Error ? error.message : String(error)}`,
              requestId,
            },
            { status: 502, headers: { "x-request-id": requestId } },
          );
        }
        // mode auto : repli synchrone assumé (compatibilité intégrations).
        executionLog.warn({ event: "execution.enqueue.fallback", error: safeError(error) }, "File indisponible — repli synchrone");
      }
    }

    // ---- Exécution synchrone (fallback / explicite) ------------------
    executionLog.info(
      {
        event: "execution.started",
        stepCount: runtimePlan.steps.length,
        maxConcurrency: runtimePlan.maxConcurrency,
        maxIterations: runtimePlan.maxIterations,
      },
      "Agent execution started",
    );

    const runtime = new AgentRuntime({
      userId: user.uid,
      projectId: parsed.data.projectId,
      objective: parsed.data.objective,
      plan: runtimePlan,
      signal: request.signal,
      // FIX A1 (rapport de tests) — POLICY DÉRIVÉE DU PLAN sur le chemin
      // SYNCHRONE aussi : sans elle, la policy par défaut (allowedTools: [])
      // refuse toute étape tool/research (« Tool not allowed: web.search »)
      // alors même que le chemin enfilé (mission-tick) applique cette
      // politique depuis Task 114. Les deux chemins sont désormais alignés.
      policy: buildPlanExecutionPolicy(runtimePlan),
      // Cloisonnement multi-tenant (Task 58) : mission d'organisation.
      orgId: parsed.data.orgId,
      // Contrat de résultat (concepts #1/#2) : la porte de sortie bloque
      // « completed » tant que les critères ne sont pas vérifiés.
      ...(parsed.data.outcomeContract ? { outcomeContract: parsed.data.outcomeContract } : {}),
    });

    let state;
    try {
      state = await runtime.run();
    } catch (error) {
      // ESCROW V2 : mission échue → le frais réservé est LIBÉRÉ (fail-soft),
      // puis l'erreur est re-propagée au catch central (contrat inchangé).
      await captureMissionEscrow({ userId: user.uid, executionId, missionStatus: "failed" }).catch(() => undefined);
      throw error;
    }
    // ESCROW V2 : capture (réussite) / libération (échec/annulation) du frais
    // de résultat — idempotent et fail-soft (jamais bloquant pour la réponse).
    await captureMissionEscrow({ userId: user.uid, executionId, missionStatus: state.status });
    const durationMs = Date.now() - startedAt;

    // Avoir automatique (concept #2) : mission sous contrat terminée en
    // échec → les frais réels sont remboursés (plafonnés, idempotent,
    // fail-soft). Fire-and-forget assumé : l'avoir ne bloque JAMAIS la
    // réponse de l'exécution.
    if (shouldCreditOutcomeFailure({ contractPresent: Boolean(parsed.data.outcomeContract), missionStatus: state.status })) {
      void applyOutcomeCredit({
        userId: user.uid,
        executionId,
        totalChargeMinor: state.billing?.totalChargeMinor ?? 0,
        missionStatus: state.status,
      }).catch(() => undefined);
    }

    // AUTO-ÉVOLUTION (concept #10) : échecs → clusters de leçons (fail-soft).
    if (state.status === "failed") {
      void recordFailureClusters(state, { ...(parsed.data.orgId ? { orgId: parsed.data.orgId } : {}) }).catch(() => undefined);
    }

    // Métriques OTel (Task 59) : coût par organisation (no-op si export désactivé).
    recordExecutionMetrics({
      executionId,
      status: state.status,
      orgId: parsed.data.orgId,
      userId: user.uid,
      traceId: requestId,
      chargeMinor: state.billing?.totalChargeMinor ?? 0,
      providerCostEur: state.billing?.totalProviderCostEur ?? 0,
      inputTokens: state.billing?.llmInputTokens ?? 0,
      outputTokens: state.billing?.llmOutputTokens ?? 0,
      durationMs,
    });

    executionLog.info(
      {
        event: "execution.completed",
        status: state.status,
        durationMs,
        outputCount: state.outputs.length,
        observationCount: state.observations.length,
      },
      "Agent execution completed",
    );

    return NextResponse.json(
      {
        executionId,
        requestId,
        status: state.status,
        outputs: state.outputs,
        observations: state.observations,
        async: false,
      },
      { headers: { "x-request-id": requestId } },
    );
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    log.error(
      { event: "execution.failed", durationMs, error: safeError(error) },
      "Agent runtime error",
    );

    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Agent execution failed",
        requestId,
      },
      { status: errorStatus(error, 500), headers: { "x-request-id": requestId } },
    );
  }
}
