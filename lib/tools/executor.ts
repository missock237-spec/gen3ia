import { checkPermission, DEFAULT_PERMISSION_POLICY, type PermissionPolicy } from "./permission";
import { recordToolAudit } from "./audit";
import { ToolRegistry } from "./registry";
import { createDefaultToolRegistry } from "./default-registry";
import type { ToolCall, ToolContext, ToolResult } from "./types";
import { DEFAULT_EXECUTION_POLICY, type ExecutionPolicy } from "@/lib/security/execution-policy";
import { authorizeTool } from "@/lib/security/tool-permissions";
import { consentCategoryForTool, decideConsent, getToolConsentsAvecEtat } from "@/lib/security/tool-consents";
import { assertExecutionNotStopped } from "@/lib/security/emergency-stop";
import { recordAuditEventSafe } from "@/lib/security/audit-events";
import { executeSandbox } from "@/lib/sandbox/client";
import type { SandboxLimits, SandboxRuntime } from "@/lib/sandbox/types";

export interface ToolApprovalService {
  requestApproval(params: { userId: string; toolId: string; input: unknown; reason: string }): Promise<boolean>;
}

export interface ExecuteToolRequest {
  userId: string;
  executionId: string;
  projectId?: string;
  toolName: string;
  input: unknown;
  signal?: AbortSignal;
  policy?: ExecutionPolicy;
}

const toolRegistry = createDefaultToolRegistry();
const DEFAULT_SANDBOX_LIMITS: SandboxLimits = {
  timeoutMs: 30_000,
  memoryMb: 512,
  cpu: 1,
  maxOutputBytes: 1_000_000,
};

function parseSandboxInput(input: unknown) {
  if (!input || typeof input !== "object") throw new Error("code.execute input must be an object");
  const value = input as Record<string, unknown>;
  if (value.runtime !== "node" && value.runtime !== "python") throw new Error("Invalid sandbox runtime");
  if (typeof value.code !== "string" || value.code.length < 1 || value.code.length > 500_000) throw new Error("Invalid sandbox code");
  const limits = { ...DEFAULT_SANDBOX_LIMITS, ...(value.limits as Partial<SandboxLimits> | undefined) };
  if (!Number.isInteger(limits.timeoutMs) || limits.timeoutMs < 100 || limits.timeoutMs > 120_000) throw new Error("Invalid sandbox timeout");
  if (!Number.isInteger(limits.memoryMb) || limits.memoryMb < 64 || limits.memoryMb > 2_048) throw new Error("Invalid sandbox memory limit");
  if (typeof limits.cpu !== "number" || limits.cpu < 0.1 || limits.cpu > 2) throw new Error("Invalid sandbox CPU limit");
  if (!Number.isInteger(limits.maxOutputBytes) || limits.maxOutputBytes < 1_024 || limits.maxOutputBytes > 10_000_000) throw new Error("Invalid sandbox output limit");
  return { runtime: value.runtime as SandboxRuntime, code: value.code, input: value.input, limits };
}

/** Piste d'audit inopérante = ne doit JAMAIS interrompre l'exécution métier. */async function auditToolExecutionSafe(params: {
  userId: string;
  executionId: string;
  projectId?: string;
  toolName: string;
  input: unknown;
  status: ToolResult["status"];
  output?: unknown;
  error?: string;
  latencyMs: number;
}): Promise<void> {
  try {
    await recordToolAudit({
      userId: params.userId,
      executionId: params.executionId,
      projectId: params.projectId,
      toolId: params.toolName,
      input: params.input,
      result: {
        callId: `exec_${params.executionId}_${params.toolName}`,
        toolId: params.toolName,
        status: params.status,
        ...(params.output !== undefined ? { output: params.output } : {}),
        ...(params.error ? { error: params.error } : {}),
        latencyMs: params.latencyMs,
        executedAt: new Date().toISOString(),
      },
    });
  } catch (auditError) {
    console.warn("[tools] audit non persisté:", auditError instanceof Error ? auditError.message : auditError);
  }
}

/**
 * M2 (audit) — Exécute un outil sous PLAFOND TEMPOREL armé
 * (policy.maxToolExecutionMs) : un outil bloquant ne peut plus pendre
 * indéfiniment. Idiome répliqué de lib/agents/runtime/secure-tool-executor.ts
 * : AbortController + setTimeout, signal externe combiné (annulation
 * utilisateur propagée au controller), nettoyage systématique en finally
 * (clearTimeout + removeEventListener). Au plafond, rejet HONNÊTE en FR →
 * même forme que les autres échecs (catch existant → audit « failed »).
 * Plafond non armable (≤ 0 / NaN) → exécution directe sans plafond.
 */
async function executerAvecPlafondOutil<T>(
  params: {
    plafondMs: number;
    nomOutil: string;
    signalExterne?: AbortSignal;
  },
  executer: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const { plafondMs, nomOutil, signalExterne } = params;
  if (!Number.isFinite(plafondMs) || plafondMs <= 0) {
    return executer(signalExterne ?? new AbortController().signal);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), plafondMs);
  const onAbort = () => controller.abort();
  signalExterne?.addEventListener("abort", onAbort, { once: true });
  try {
    const promesseOutil = executer(controller.signal);
    // Évite un rejet non géré si l'outil échoue APRÈS la résolution du race.
    promesseOutil.catch(() => undefined);
    return await Promise.race([
      promesseOutil,
      new Promise<never>((_, rejeter) => {
        controller.signal.addEventListener(
          "abort",
          () => {
            rejeter(
              new Error(
                signalExterne?.aborted
                  ? "Execution cancelled"
                  : `Outil « ${nomOutil} » interrompu : plafond d'exécution de ${plafondMs} ms dépassé (aucun résultat garanti — l'outil peut poursuivre en arrière-plan sans être attendu).`,
              ),
            );
          },
          { once: true },
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signalExterne?.removeEventListener("abort", onAbort);
  }
}

export async function executeTool(request: ExecuteToolRequest) {
  const policy = request.policy ?? DEFAULT_EXECUTION_POLICY;
  const startedAt = Date.now();

  try {
    // Kill switch utilisateur : l'arrêt d'urgence s'applique à TOUTES les
    // surfaces d'exécution (moteur conversationnel, /api/tools/execute…).
    // Audit 25-c : l'interrupteur n'était branché que sur le runtime agents.
    await assertExecutionNotStopped({ userId: request.userId, executionId: request.executionId });

    authorizeTool(policy, request.toolName);

    // Consentement utilisateur PAR CATÉGORIE (Task 42, axe 3) : troisième
    // couche d'autorisation, au-dessus des permissions de politique. Un
    // réglage « deny » bloque l'appel AVANT toute exécution, y compris les
    // surfaces HITL (« always » ne pré-approuve JAMAIS une écriture — voir
    // decideConsent : pré-approbation limitée aux lectures externes).
    // M1 (audit) : plus de fail-open silencieux — getToolConsentsAvecEtat
    // signale la dégradation ; tout « deny » connu du cache reste BLOQUANT
    // (fail-closed) ; sans « deny » connu, comportement « ask » conservé.
    const { consents, degrade } = await getToolConsentsAvecEtat(request.userId);
    if (degrade) {
      console.error(
        `[tools] lecture des consentements indisponible (panne d'infrastructure) — fail-closed sur tout « deny » connu : ${request.toolName}`,
      );
      recordAuditEventSafe({
        actorId: request.userId,
        action: "tool.consents_read_degraded",
        outcome: "failed",
        targetType: "tool",
        targetId: request.toolName,
        metadata: { executionId: request.executionId },
      });
    }
    const consent = decideConsent(request.toolName, consents);
    if (!consent.allowed) {
      throw new Error(
        degrade
          ? `Outil « ${request.toolName} » bloqué : la catégorie « ${consent.category} » est refusée dans vos consentements — refus conservé (fail-closed) tant que la relecture est indisponible.`
          : `Outil « ${request.toolName} » bloqué : la catégorie « ${consent.category} » est refusée dans vos consentements (Paramètres → Outils).`,
      );
    }

    if (request.signal?.aborted) throw new Error("Execution cancelled");

    if (request.toolName === "code.execute") {
      const sandbox = parseSandboxInput(request.input);
      const result = await executeSandbox({
        executionId: request.executionId,
        userId: request.userId,
        runtime: sandbox.runtime,
        code: sandbox.code,
        input: sandbox.input,
        limits: sandbox.limits,
        network: "none",
      });
      await auditToolExecutionSafe({
        userId: request.userId,
        executionId: request.executionId,
        projectId: request.projectId,
        toolName: request.toolName,
        input: request.input,
        status: "success",
        output: "[sandbox result]",
        latencyMs: Date.now() - startedAt,
      });
      return { success: true, output: result };
    }

    const tool = toolRegistry.get(request.toolName);
    if (!tool) {
      await auditToolExecutionSafe({
        userId: request.userId,
        executionId: request.executionId,
        projectId: request.projectId,
        toolName: request.toolName,
        input: request.input,
        status: "failed",
        error: `Unknown tool: ${request.toolName}`,
        latencyMs: Date.now() - startedAt,
      });
      return { success: false, error: `Unknown tool: ${request.toolName}` };
    }
    const parsedInput = tool.inputSchema.parse(request.input);
    // M2 — plafond temporel armé sur l'exécution de l'outil : au plafond,
    // rejet honnête FR qui suit le chemin d'échec existant (audit « failed »).
    const output = await executerAvecPlafondOutil(
      {
        plafondMs: policy.maxToolExecutionMs,
        nomOutil: request.toolName,
        signalExterne: request.signal,
      },
      (signal) =>
        tool.execute(parsedInput, {
          userId: request.userId,
          executionId: request.executionId,
          projectId: request.projectId,
          signal,
        }),
    );
    await auditToolExecutionSafe({
      userId: request.userId,
      executionId: request.executionId,
      projectId: request.projectId,
      toolName: request.toolName,
      input: request.input,
      status: "success",
      output: "[tool output]",
      latencyMs: Date.now() - startedAt,
    });
    return { success: true, output };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool execution failed";
    await auditToolExecutionSafe({
      userId: request.userId,
      executionId: request.executionId,
      projectId: request.projectId,
      toolName: request.toolName,
      input: request.input,
      status: "failed",
      error: message,
      latencyMs: Date.now() - startedAt,
    });
    return { success: false, error: message };
  }
}

export class ToolExecutor {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly approvalService?: ToolApprovalService,
    private readonly policy: PermissionPolicy = DEFAULT_PERMISSION_POLICY,
  ) {}

  async execute(call: ToolCall, context: ToolContext): Promise<ToolResult> {
    const startedAt = Date.now();
    let result: ToolResult;
    try {
      const tool = this.registry.get(call.toolId);
      if (!tool) throw new Error(`Unknown tool: ${call.toolId}`);
      const permission = checkPermission(tool.risk, this.policy);
      if (!permission.allowed) {
        result = { callId: call.id, toolId: call.toolId, status: "denied", error: "Tool execution denied by policy.", latencyMs: Date.now() - startedAt, executedAt: new Date().toISOString() };
        await recordToolAudit({ ...context, toolId: call.toolId, input: call.input, result });
        return result;
      }
      if (permission.requiresApproval) {
        if (!this.approvalService) throw new Error("Human approval is required but no approval service is configured.");
        const approved = await this.approvalService.requestApproval({ userId: context.userId, toolId: call.toolId, input: call.input, reason: permission.reason });
        if (!approved) {
          result = { callId: call.id, toolId: call.toolId, status: "denied", error: "User denied the requested action.", latencyMs: Date.now() - startedAt, executedAt: new Date().toISOString() };
          await recordToolAudit({ ...context, toolId: call.toolId, input: call.input, result });
          return result;
        }
      }
      const parsedInput = tool.inputSchema.parse(call.input);
      const output = await tool.execute(parsedInput, context);
      result = { callId: call.id, toolId: call.toolId, status: "success", output, latencyMs: Date.now() - startedAt, executedAt: new Date().toISOString() };
    } catch (error) {
      result = { callId: call.id, toolId: call.toolId, status: "failed", error: error instanceof Error ? error.message : "Tool execution failed.", latencyMs: Date.now() - startedAt, executedAt: new Date().toISOString() };
    }
    await recordToolAudit({ ...context, toolId: call.toolId, input: call.input, result });
    return result;
  }
}
