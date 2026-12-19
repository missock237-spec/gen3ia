import { checkPermission, DEFAULT_PERMISSION_POLICY, type PermissionPolicy } from "./permission";
import { recordToolAudit } from "./audit";
import { ToolRegistry } from "./registry";
import { createDefaultToolRegistry } from "./default-registry";
import type { ToolCall, ToolContext, ToolResult } from "./types";
// GARDE D'ENDURANCE (session 11 — audit outils) : timeout universel,
// annulation forcée, plafond de sortie, métriques, single-flight, cache
// TTL des déterministes, limite de débit — pour TOUS les outils d'un coup.
import {
  CacheEndurance,
  LimiteDebit,
  executerSousGarde,
  metriquesEndurance,
} from "./endurance";
import { DEFAULT_EXECUTION_POLICY, type ExecutionPolicy } from "@/lib/security/execution-policy";
import { authorizeTool } from "@/lib/security/tool-permissions";
import { decideConsent, getToolConsents } from "@/lib/security/tool-consents";
import { assertExecutionNotStopped } from "@/lib/security/emergency-stop";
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
/** Garde d'endurance partagée du process (cache/métriques/débit). */
const endurance = {
  cache: new CacheEndurance(),
  limites: new LimiteDebit(),
  metriques: metriquesEndurance,
};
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

/** Piste d'audit inopérante = ne doit JAMAIS interrompre l'exécution métier. */
async function auditToolExecutionSafe(params: {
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
    try {
      const consents = await getToolConsents(request.userId);
      const consent = decideConsent(request.toolName, consents);
      if (!consent.allowed) {
        throw new Error(
          `Outil « ${request.toolName} » bloqué : la catégorie « ${consent.category} » est refusée dans vos consentements (Paramètres → Outils).`,
        );
      }
    } catch (consentError) {
      if (consentError instanceof Error && consentError.message.includes("consentements")) throw consentError;
      // Échec de lecture des consentements : ne JAMAIS bloquer l'exécution
      // pour une panne d'infrastructure (comportement par défaut = ask).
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
    // GARDE D'ENDURANCE : timeout universel (statut « timeout » réel),
    // annulation forcée même si l'outil ignore le signal, plafond de
    // sortie tronqué honnêtement, single-flight, cache des déterministes,
    // limite de débit par outil, métriques p50/p95.
    const garde = await executerSousGarde(
      tool,
      parsedInput,
      {
        userId: request.userId,
        executionId: request.executionId,
        projectId: request.projectId,
        signal: request.signal,
      },
      endurance,
      (entree, contexte) => tool.execute(entree as never, contexte),
    );
    const latence = Date.now() - startedAt;
    if (garde.statut === "success") {
      await auditToolExecutionSafe({
        userId: request.userId,
        executionId: request.executionId,
        projectId: request.projectId,
        toolName: request.toolName,
        input: request.input,
        status: "success",
        output: "[tool output]",
        latencyMs: latence,
      });
      return { success: true, output: garde.output };
    }
    await auditToolExecutionSafe({
      userId: request.userId,
      executionId: request.executionId,
      projectId: request.projectId,
      toolName: request.toolName,
      input: request.input,
      status: garde.statut,
      error: garde.error,
      latencyMs: latence,
    });
    return { success: false, error: garde.error };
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
