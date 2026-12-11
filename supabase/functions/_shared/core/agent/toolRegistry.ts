// supabase/functions/_shared/core/agent/toolRegistry.ts
// Unified registry managing internal tools + dynamically discovered external MCP tools with trust & schema gates.

import { redactSensitiveString } from '../errors.ts';
import { estimateTextTokens } from '../tokenEstimator.ts';
import type {
  AgentToolTraceEntry,
  ConfirmedToolDecision,
  ExternalMcpServerRecord,
  ExternalMcpToolDescriptor,
  ExternalMcpTrustMode,
  JsonSchemaObject,
  LLMToolDeclaration,
  PendingToolConfirmation,
  ToolDefinition,
  ToolExecutionContext,
  ToolExecutionResult,
  ToolExecutor,
  ToolInvocation,
  ToolTrustLevel,
} from '../types.ts';
import { clampInt } from '../validation.ts';
import {
  buildQualifiedToolName,
  normalizeToolInputSchema,
  sanitizeToolDescription,
  sanitizeUntrustedToolOutput,
  summarizeToolArgs,
  validateJsonSchemaArgs,
} from './security.ts';

export type InternalToolHandler = (
  args: Record<string, unknown>,
  context: ToolExecutionContext
) => Promise<unknown>;

export type ExternalMcpInvokeFn = (params: {
  server: ExternalMcpServerRecord;
  tool: ExternalMcpToolDescriptor;
  args: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignal;
}) => Promise<{
  ok: boolean;
  status: 'success' | 'error' | 'timeout';
  serializedOutput: string;
  summary: string;
  error?: string;
  latencyMs: number;
}>;

export interface RegisteredToolEntry {
  definition: ToolDefinition;
  source: 'internal' | 'external_mcp';
  originalToolName: string;
  serverId?: string;
  serverName?: string;
  trustMode?: ExternalMcpTrustMode;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  executeInternal?: InternalToolHandler;
  externalServer?: ExternalMcpServerRecord;
  externalDescriptor?: ExternalMcpToolDescriptor;
}

export interface RegistryExecutionOutcome extends ToolExecutionResult {
  trace: AgentToolTraceEntry;
  pendingConfirmation?: PendingToolConfirmation;
}

function makeConfirmationId(qualifiedName: string, args: Record<string, unknown>): string {
  const sig = `${qualifiedName}:${JSON.stringify(args || {})}`;
  let h = 2166136261;
  for (let i = 0; i < sig.length; i += 1) {
    h ^= sig.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `confirm_${(h >>> 0).toString(36)}_${Date.now().toString(36).slice(-4)}`;
}

function doesTrustRequireConfirmation(
  trustMode: ExternalMcpTrustMode,
  readOnlyHint: boolean,
  destructiveHint: boolean
): { allowed: boolean; needsConfirmation: boolean; reason: string } {
  if (trustMode === 'disabled') {
    return {
      allowed: false,
      needsConfirmation: false,
      reason: 'External MCP server is disabled by policy.',
    };
  }
  if (destructiveHint && trustMode !== 'trusted_all') {
    return {
      allowed: true,
      needsConfirmation: true,
      reason: 'External MCP tool is marked destructive and requires explicit user approval.',
    };
  }
  if (trustMode === 'ask_every_time') {
    return {
      allowed: true,
      needsConfirmation: true,
      reason: 'Server trust policy is set to ask before every external tool execution.',
    };
  }
  if (trustMode === 'trusted_read_only') {
    if (readOnlyHint && !destructiveHint) {
      return { allowed: true, needsConfirmation: false, reason: 'Trusted read-only MCP tool.' };
    }
    return {
      allowed: true,
      needsConfirmation: true,
      reason: 'Tool may modify external state (not annotated readOnlyHint); confirmation required.',
    };
  }
  // trusted_all
  return { allowed: true, needsConfirmation: false, reason: 'Server explicitly trusted by user.' };
}

export class UnifiedToolRegistry implements ToolExecutor {
  private readonly entries = new Map<string, RegisteredToolEntry>();
  private externalInvokeFn?: ExternalMcpInvokeFn;

  constructor(options: { externalInvokeFn?: ExternalMcpInvokeFn } = {}) {
    this.externalInvokeFn = options.externalInvokeFn;
  }

  setExternalInvoker(fn: ExternalMcpInvokeFn) {
    this.externalInvokeFn = fn;
  }

  registerInternalTool(params: {
    name: string;
    description: string;
    inputSchema: JsonSchemaObject;
    trustLevel?: 'internal_read' | 'internal_compute';
    timeoutMs?: number;
    handler: InternalToolHandler;
  }) {
    const cleanName = String(params.name).trim();
    const trustLevel: ToolTrustLevel = params.trustLevel ?? 'internal_read';
    this.entries.set(cleanName, {
      definition: {
        name: cleanName,
        description: sanitizeToolDescription(params.description),
        inputSchema: normalizeToolInputSchema(params.inputSchema),
        trustLevel,
        requiresConfirmation: false,
        timeoutMs: clampInt(params.timeoutMs, 1000, 15000, 8000),
        source: 'milestone_internal',
      },
      source: 'internal',
      originalToolName: cleanName,
      readOnlyHint: true,
      destructiveHint: false,
      executeInternal: params.handler,
    });
  }

  registerExternalServers(servers: ExternalMcpServerRecord[]): number {
    let added = 0;
    for (const server of servers) {
      if (!server.enabled || server.trustMode === 'disabled') continue;
      for (const tool of server.discoveredTools || []) {
        if (!tool.enabled) continue;
        let qualified =
          tool.qualifiedName || buildQualifiedToolName(server.slug, tool.name);
        if (this.entries.has(qualified)) {
          qualified = buildQualifiedToolName(`${server.slug}_${added + 1}`, tool.name);
        }
        const readOnly = tool.readOnlyHint === true && !tool.destructiveHint;
        const trustLevel: ToolTrustLevel = readOnly
          ? 'external_mcp_read'
          : 'external_mcp_mutating';
        const policy = doesTrustRequireConfirmation(
          server.trustMode,
          tool.readOnlyHint,
          tool.destructiveHint
        );

        this.entries.set(qualified, {
          definition: {
            name: qualified,
            description: `[MCP: ${server.name}] ${sanitizeToolDescription(tool.description, 260)}`,
            inputSchema: normalizeToolInputSchema(tool.inputSchema),
            trustLevel,
            requiresConfirmation: policy.needsConfirmation,
            timeoutMs: 10_000,
            source: `external_mcp:${server.id}`,
          },
          source: 'external_mcp',
          originalToolName: tool.name,
          serverId: server.id,
          serverName: server.name,
          trustMode: server.trustMode,
          readOnlyHint: tool.readOnlyHint,
          destructiveHint: tool.destructiveHint,
          externalServer: server,
          externalDescriptor: tool,
        });
        added += 1;
      }
    }
    return added;
  }

  listTools(): ToolDefinition[] {
    return Array.from(this.entries.values()).map((e) => e.definition);
  }

  hasExternalTools(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.source === 'external_mcp') return true;
    }
    return false;
  }

  getToolEntry(name: string): RegisteredToolEntry | undefined {
    return this.entries.get(name);
  }

  toLLMDeclarations(maxTools = 24): LLMToolDeclaration[] {
    return Array.from(this.entries.values())
      .slice(0, maxTools)
      .map((entry) => ({
        name: entry.definition.name,
        description: entry.definition.description,
        parameters: entry.definition.inputSchema,
      }));
  }

  estimateDeclarationsTokens(maxTools = 24): number {
    const declarations = this.toLLMDeclarations(maxTools);
    if (declarations.length === 0) return 0;
    return estimateTextTokens(JSON.stringify(declarations));
  }

  async execute(
    invocation: ToolInvocation,
    context: ToolExecutionContext
  ): Promise<ToolExecutionResult> {
    return await this.executeWithTrace(invocation, context, 1);
  }

  async executeWithTrace(
    invocation: ToolInvocation,
    context: ToolExecutionContext,
    step: number,
    confirmedDecision?: ConfirmedToolDecision | null
  ): Promise<RegistryExecutionOutcome> {
    const startedAt = Date.now();
    const entry = this.entries.get(invocation.toolName);
    const argsObj =
      invocation.args && typeof invocation.args === 'object' && !Array.isArray(invocation.args)
        ? invocation.args
        : {};
    const argsSummary = summarizeToolArgs(argsObj);

    if (!entry) {
      const errMsg = `Requested tool '${invocation.toolName}' is not registered.`;
      return {
        toolName: invocation.toolName,
        ok: false,
        output: null,
        error: errMsg,
        latencyMs: Date.now() - startedAt,
        untrusted: true,
        trace: {
          step,
          toolName: invocation.toolName,
          qualifiedName: invocation.toolName,
          source: 'internal',
          trustLevel: 'internal_read',
          status: 'error',
          latencyMs: Date.now() - startedAt,
          argsSummary,
          error: errMsg,
        },
      };
    }

    // 1. Validate arguments against strict JSON schema before checking policy or touching network
    const validation = validateJsonSchemaArgs(entry.definition.inputSchema, argsObj);
    if (!validation.valid) {
      return {
        toolName: entry.definition.name,
        ok: false,
        output: null,
        error: validation.error,
        latencyMs: Date.now() - startedAt,
        untrusted: true,
        trace: {
          step,
          toolName: entry.originalToolName,
          qualifiedName: entry.definition.name,
          source: entry.source,
          serverId: entry.serverId,
          serverName: entry.serverName,
          trustLevel: entry.definition.trustLevel,
          status: 'error',
          latencyMs: Date.now() - startedAt,
          argsSummary,
          error: validation.error,
        },
      };
    }

    // 2. Enforce external MCP permission & confirmation policy
    const matchesDecision =
      confirmedDecision &&
      (confirmedDecision.qualifiedName === entry.definition.name ||
        confirmedDecision.qualifiedName === entry.originalToolName);

    if (entry.source === 'external_mcp') {
      const policy = doesTrustRequireConfirmation(
        entry.trustMode ?? 'ask_every_time',
        entry.readOnlyHint,
        entry.destructiveHint
      );

      if (!policy.allowed) {
        return {
          toolName: entry.definition.name,
          ok: false,
          output: null,
          error: policy.reason,
          latencyMs: Date.now() - startedAt,
          untrusted: true,
          trace: {
            step,
            toolName: entry.originalToolName,
            qualifiedName: entry.definition.name,
            source: 'external_mcp',
            serverId: entry.serverId,
            serverName: entry.serverName,
            trustLevel: entry.definition.trustLevel,
            status: 'denied',
            latencyMs: Date.now() - startedAt,
            argsSummary,
            error: policy.reason,
          },
        };
      }

      if (matchesDecision && !confirmedDecision!.approved) {
        const denyMsg = `User denied execution of external MCP tool '${entry.originalToolName}'.`;
        return {
          toolName: entry.definition.name,
          ok: false,
          output: null,
          error: denyMsg,
          latencyMs: Date.now() - startedAt,
          untrusted: true,
          trace: {
            step,
            toolName: entry.originalToolName,
            qualifiedName: entry.definition.name,
            source: 'external_mcp',
            serverId: entry.serverId,
            serverName: entry.serverName,
            trustLevel: entry.definition.trustLevel,
            status: 'denied',
            latencyMs: Date.now() - startedAt,
            argsSummary,
            error: denyMsg,
          },
        };
      }

      if (policy.needsConfirmation && !context.confirmed && !(matchesDecision && confirmedDecision!.approved)) {
        const pending: PendingToolConfirmation = {
          confirmationId: makeConfirmationId(entry.definition.name, validation.args),
          toolName: entry.originalToolName,
          qualifiedName: entry.definition.name,
          serverId: entry.serverId,
          serverName: entry.serverName,
          trustLevel: entry.definition.trustLevel,
          args: validation.args,
          reason: policy.reason,
        };
        return {
          toolName: entry.definition.name,
          ok: false,
          output: null,
          error: 'CONFIRMATION_REQUIRED',
          latencyMs: Date.now() - startedAt,
          untrusted: true,
          pendingConfirmation: pending,
          trace: {
            step,
            toolName: entry.originalToolName,
            qualifiedName: entry.definition.name,
            source: 'external_mcp',
            serverId: entry.serverId,
            serverName: entry.serverName,
            trustLevel: entry.definition.trustLevel,
            status: 'confirmation_required',
            latencyMs: Date.now() - startedAt,
            argsSummary,
            error: policy.reason,
          },
        };
      }
    }

    // 3. Execute internal or external MCP tool with timeout + single retry on idempotent reads
    const maxAttempts =
      entry.source === 'internal' || (entry.source === 'external_mcp' && entry.readOnlyHint && !entry.destructiveHint)
        ? 2
        : 1;

    let lastError = '';
    let lastStatus: 'error' | 'timeout' = 'error';

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (context.signal?.aborted) {
        return {
          toolName: entry.definition.name,
          ok: false,
          output: null,
          error: 'Request aborted before tool execution.',
          latencyMs: Date.now() - startedAt,
          untrusted: true,
          trace: {
            step,
            toolName: entry.originalToolName,
            qualifiedName: entry.definition.name,
            source: entry.source,
            serverId: entry.serverId,
            serverName: entry.serverName,
            trustLevel: entry.definition.trustLevel,
            status: 'timeout',
            latencyMs: Date.now() - startedAt,
            argsSummary,
            error: 'Aborted',
          },
        };
      }

      if (entry.source === 'internal' && entry.executeInternal) {
        const timeoutMs = entry.definition.timeoutMs;
        let timerId: ReturnType<typeof setTimeout> | undefined;
        try {
          const timeoutPromise = new Promise<never>((_, reject) => {
            timerId = setTimeout(() => reject(new Error(`Tool '${entry.originalToolName}' timed out after ${timeoutMs}ms`)), timeoutMs);
          });
          const rawOutput = await Promise.race([
            entry.executeInternal(validation.args, context),
            timeoutPromise,
          ]);
          const sanitized = sanitizeUntrustedToolOutput(entry.definition.name, rawOutput);
          const latencyMs = Date.now() - startedAt;
          return {
            toolName: entry.definition.name,
            ok: true,
            output: sanitized.serialized,
            latencyMs,
            untrusted: true,
            trace: {
              step,
              toolName: entry.originalToolName,
              qualifiedName: entry.definition.name,
              source: 'internal',
              trustLevel: entry.definition.trustLevel,
              status: 'success',
              latencyMs,
              argsSummary,
              resultSummary: sanitized.summary,
            },
          };
        } catch (err) {
          lastError = redactSensitiveString(err instanceof Error ? err.message : String(err)).slice(0, 260);
          lastStatus = /timeout|timed out|abort/i.test(lastError) ? 'timeout' : 'error';
          if (lastStatus !== 'timeout' || attempt >= maxAttempts) {
            const latencyMs = Date.now() - startedAt;
            return {
              toolName: entry.definition.name,
              ok: false,
              output: null,
              error: lastError,
              latencyMs,
              untrusted: true,
              trace: {
                step,
                toolName: entry.originalToolName,
                qualifiedName: entry.definition.name,
                source: 'internal',
                trustLevel: entry.definition.trustLevel,
                status: lastStatus,
                latencyMs,
                argsSummary,
                error: lastError,
              },
            };
          }
        } finally {
          if (timerId !== undefined) clearTimeout(timerId);
        }
      } else if (entry.source === 'external_mcp' && entry.externalServer && entry.externalDescriptor) {
        if (!this.externalInvokeFn) {
          const errMsg = 'External MCP invoker is not configured in this runtime.';
          return {
            toolName: entry.definition.name,
            ok: false,
            output: null,
            error: errMsg,
            latencyMs: Date.now() - startedAt,
            untrusted: true,
            trace: {
              step,
              toolName: entry.originalToolName,
              qualifiedName: entry.definition.name,
              source: 'external_mcp',
              serverId: entry.serverId,
              serverName: entry.serverName,
              trustLevel: entry.definition.trustLevel,
              status: 'error',
              latencyMs: Date.now() - startedAt,
              argsSummary,
              error: errMsg,
            },
          };
        }

        const extRes = await this.externalInvokeFn({
          server: entry.externalServer,
          tool: entry.externalDescriptor,
          args: validation.args,
          timeoutMs: entry.definition.timeoutMs,
          signal: context.signal,
        });
        if (extRes.ok) {
          const latencyMs = Date.now() - startedAt;
          return {
            toolName: entry.definition.name,
            ok: true,
            output: extRes.serializedOutput,
            latencyMs,
            untrusted: true,
            trace: {
              step,
              toolName: entry.originalToolName,
              qualifiedName: entry.definition.name,
              source: 'external_mcp',
              serverId: entry.serverId,
              serverName: entry.serverName,
              trustLevel: entry.definition.trustLevel,
              status: 'success',
              latencyMs,
              argsSummary,
              resultSummary: extRes.summary,
            },
          };
        }
        lastError = extRes.error || 'External MCP tool failed.';
        lastStatus = extRes.status === 'timeout' ? 'timeout' : 'error';
        if (lastStatus !== 'timeout' || attempt >= maxAttempts) {
          const latencyMs = Date.now() - startedAt;
          return {
            toolName: entry.definition.name,
            ok: false,
            output: extRes.serializedOutput || null,
            error: lastError,
            latencyMs,
            untrusted: true,
            trace: {
              step,
              toolName: entry.originalToolName,
              qualifiedName: entry.definition.name,
              source: 'external_mcp',
              serverId: entry.serverId,
              serverName: entry.serverName,
              trustLevel: entry.definition.trustLevel,
              status: lastStatus,
              latencyMs,
              argsSummary,
              error: lastError,
            },
          };
        }
      }
    }

    const latencyMs = Date.now() - startedAt;
    return {
      toolName: entry.definition.name,
      ok: false,
      output: null,
      error: lastError || 'Tool execution failed.',
      latencyMs,
      untrusted: true,
      trace: {
        step,
        toolName: entry.originalToolName,
        qualifiedName: entry.definition.name,
        source: entry.source,
        serverId: entry.serverId,
        serverName: entry.serverName,
        trustLevel: entry.definition.trustLevel,
        status: lastStatus,
        latencyMs,
        argsSummary,
        error: lastError || 'Tool execution failed.',
      },
    };
  }
}
