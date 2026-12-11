// supabase/functions/_shared/mcp/clientService.ts
// Official @modelcontextprotocol/sdk Client adapter for discovering & executing external MCP tools safely.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import {
  buildQualifiedToolName,
  normalizeServerSlug,
  normalizeToolInputSchema,
  sanitizeHeaderName,
  sanitizeToolDescription,
  sanitizeUntrustedToolOutput,
  summarizeToolArgs,
  validateExternalMcpUrl,
  validateJsonSchemaArgs,
} from '../core/agent/security.ts';
import { AppError, redactSensitiveString, type StructuredLogger } from '../core/errors.ts';
import type {
  AgentToolTraceEntry,
  ExternalMcpServerRecord,
  ExternalMcpToolDescriptor,
  ExternalMcpTrustMode,
} from '../core/types.ts';
import { clampInt, parsePlainObject, requireNonEmptyString } from '../core/validation.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type McpClientDbLike = { from: (table: string) => any; rpc?: (fn: string, params?: any) => any };

export type McpTransportFactory = (server: {
  id?: string;
  endpointUrl: string;
  authHeaderName?: string;
  authHeaderValue?: string;
}) => Transport | Promise<Transport>;

export interface McpOutboundOptions {
  allowLocalHttp?: boolean;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  transportFactory?: McpTransportFactory;
  logger?: StructuredLogger;
  signal?: AbortSignal;
}

const VALID_TRUST_MODES = new Set<ExternalMcpTrustMode>([
  'ask_every_time',
  'trusted_read_only',
  'trusted_all',
  'disabled',
]);

export function normalizeTrustMode(raw: unknown): ExternalMcpTrustMode {
  const s = String(raw ?? 'ask_every_time').trim() as ExternalMcpTrustMode;
  return VALID_TRUST_MODES.has(s) ? s : 'ask_every_time';
}

function formatAuthHeaderValue(headerName: string, rawValue: string): string {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return '';
  if (headerName.toLowerCase() === 'authorization' && !/\s/.test(trimmed)) {
    return `Bearer ${trimmed}`;
  }
  return trimmed;
}

function createSsrfGuardedFetch(
  baseFetch: typeof fetch,
  allowLocalHttp: boolean
): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
    validateExternalMcpUrl(rawUrl, { allowLocalHttp });
    return baseFetch(input, init);
  };
}

function buildTransportForServer(
  server: {
    id?: string;
    endpointUrl: string;
    authHeaderName?: string;
    authHeaderValue?: string;
  },
  options: McpOutboundOptions
): Transport | Promise<Transport> {
  if (options.transportFactory) {
    return options.transportFactory(server);
  }

  const allowLocalHttp = Boolean(options.allowLocalHttp);
  const safeUrl = validateExternalMcpUrl(server.endpointUrl, { allowLocalHttp });
  const headers: Record<string, string> = {};
  if (server.authHeaderValue && server.authHeaderValue.trim()) {
    const headerName = sanitizeHeaderName(server.authHeaderName || 'Authorization');
    headers[headerName] = formatAuthHeaderValue(headerName, server.authHeaderValue);
  }

  const baseFetch = options.fetchFn ?? fetch;
  return new StreamableHTTPClientTransport(new URL(safeUrl), {
    requestInit: Object.keys(headers).length > 0 ? { headers } : undefined,
    redirectPolicy: 'same-origin',
    fetch: createSsrfGuardedFetch(baseFetch, allowLocalHttp),
  });
}

function extractCallToolTextAndStructured(rawResult: unknown): {
  text: string;
  structuredContent?: Record<string, unknown>;
  isError: boolean;
} {
  if (!rawResult || typeof rawResult !== 'object') {
    return { text: String(rawResult ?? ''), isError: false };
  }
  const obj = rawResult as Record<string, unknown>;
  if ('toolResult' in obj && !Array.isArray(obj.content)) {
    return {
      text: JSON.stringify(obj.toolResult),
      isError: false,
    };
  }
  const contentList = Array.isArray(obj.content) ? obj.content : [];
  const textParts: string[] = [];
  for (const part of contentList) {
    if (!part || typeof part !== 'object') continue;
    const item = part as Record<string, unknown>;
    if (item.type === 'text' && typeof item.text === 'string') {
      textParts.push(item.text);
    } else if (item.type === 'resource' && item.resource && typeof item.resource === 'object') {
      const res = item.resource as Record<string, unknown>;
      if (typeof res.text === 'string') textParts.push(res.text);
    } else if (item.type === 'resource_link') {
      textParts.push(`[Resource: ${String(item.name || item.uri || 'link')}]`);
    }
  }
  const structuredContent =
    obj.structuredContent &&
    typeof obj.structuredContent === 'object' &&
    !Array.isArray(obj.structuredContent)
      ? (obj.structuredContent as Record<string, unknown>)
      : undefined;

  const fallbackText =
    textParts.join('\n').trim() ||
    (structuredContent ? JSON.stringify(structuredContent) : JSON.stringify(obj));

  return {
    text: fallbackText,
    structuredContent,
    isError: Boolean(obj.isError),
  };
}

/**
 * Connects to an external MCP server, runs protocol initialize + tools/list,
 * preserves any existing per-tool enable flags, and cleanly closes the transport.
 */
export async function discoverExternalMcpTools(
  server: {
    id?: string;
    slug: string;
    endpointUrl: string;
    authHeaderName?: string;
    authHeaderValue?: string;
    existingTools?: ExternalMcpToolDescriptor[];
  },
  options: McpOutboundOptions = {}
): Promise<ExternalMcpToolDescriptor[]> {
  const timeoutMs = clampInt(options.timeoutMs, 1500, 15000, 8000);
  const client = new Client(
    { name: 'milestone-ai-client', version: '1.6.0' },
    {
      capabilities: {},
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
    }
  );

  const transport = await buildTransportForServer(server, options);
  const priorEnabledMap = new Map<string, boolean>();
  for (const existing of server.existingTools || []) {
    priorEnabledMap.set(existing.name, existing.enabled !== false);
  }

  try {
    await client.connect(transport, { timeout: timeoutMs, signal: options.signal });
    const listed = await client.listTools(undefined, {
      timeout: timeoutMs,
      signal: options.signal,
    });
    const tools = Array.isArray(listed?.tools) ? listed.tools : [];

    return tools.slice(0, 60).map((tool) => {
      const readOnlyHint = tool.annotations?.readOnlyHint === true;
      const destructiveHint = tool.annotations?.destructiveHint === true;
      const previouslyEnabled = priorEnabledMap.get(tool.name);
      return {
        name: String(tool.name),
        qualifiedName: buildQualifiedToolName(server.slug, String(tool.name)),
        description: sanitizeToolDescription(tool.description),
        inputSchema: normalizeToolInputSchema(tool.inputSchema),
        readOnlyHint,
        destructiveHint,
        enabled: previouslyEnabled !== undefined ? previouslyEnabled : true,
      };
    });
  } finally {
    await client.close().catch(() => {});
  }
}

/**
 * Executes a single discovered external MCP tool with strict schema validation,
 * timeout enforcement, socket cleanup, and untrusted output sanitization.
 */
export async function invokeExternalMcpTool(
  server: {
    id: string;
    name: string;
    slug: string;
    endpointUrl: string;
    authHeaderName?: string;
    authHeaderValue?: string;
  },
  toolDescriptor: ExternalMcpToolDescriptor,
  rawArgs: unknown,
  options: McpOutboundOptions = {}
): Promise<{
  ok: boolean;
  status: 'success' | 'error' | 'timeout';
  serializedOutput: string;
  summary: string;
  error?: string;
  latencyMs: number;
}> {
  const startedAt = Date.now();
  const validated = validateJsonSchemaArgs(toolDescriptor.inputSchema, rawArgs);
  if (!validated.valid) {
    return {
      ok: false,
      status: 'error',
      serializedOutput: '',
      summary: '',
      error: validated.error,
      latencyMs: Date.now() - startedAt,
    };
  }

  const timeoutMs = clampInt(options.timeoutMs, 1000, 15000, 10000);
  const client = new Client(
    { name: 'milestone-ai-client', version: '1.6.0' },
    {
      capabilities: {},
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
    }
  );

  let transport: Transport | null = null;
  try {
    transport = await buildTransportForServer(server, options);
    await client.connect(transport, { timeout: timeoutMs, signal: options.signal });
    const rawResult = await client.callTool(
      {
        name: toolDescriptor.name,
        arguments: validated.args,
      },
      undefined,
      { timeout: timeoutMs, signal: options.signal }
    );

    const parsed = extractCallToolTextAndStructured(rawResult);
    const sanitized = sanitizeUntrustedToolOutput(
      toolDescriptor.qualifiedName,
      parsed.structuredContent ?? parsed.text
    );

    if (parsed.isError) {
      return {
        ok: false,
        status: 'error',
        serializedOutput: sanitized.serialized,
        summary: sanitized.summary,
        error: redactSensitiveString(parsed.text).slice(0, 260) || 'External MCP tool reported error.',
        latencyMs: Date.now() - startedAt,
      };
    }

    return {
      ok: true,
      status: 'success',
      serializedOutput: sanitized.serialized,
      summary: sanitized.summary,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isTimeout = /timeout|timed out|abort/i.test(rawMsg);
    return {
      ok: false,
      status: isTimeout ? 'timeout' : 'error',
      serializedOutput: '',
      summary: '',
      error: redactSensitiveString(rawMsg).slice(0, 260),
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    await client.close().catch(() => {});
  }
}

function mapDbRowToServerRecord(row: Record<string, unknown>): ExternalMcpServerRecord {
  const rawTools = Array.isArray(row.discovered_tools) ? row.discovered_tools : [];
  const discoveredTools: ExternalMcpToolDescriptor[] = rawTools
    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
    .map((t) => ({
      name: String(t.name || ''),
      qualifiedName: String(
        t.qualifiedName || buildQualifiedToolName(String(row.slug || 'mcp'), String(t.name || 'tool'))
      ),
      description: sanitizeToolDescription(t.description),
      inputSchema: normalizeToolInputSchema(t.inputSchema),
      readOnlyHint: t.readOnlyHint === true,
      destructiveHint: t.destructiveHint === true,
      enabled: t.enabled !== false,
    }))
    .filter((t) => Boolean(t.name));

  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name || 'MCP Server'),
    slug: String(row.slug || 'mcp_server'),
    endpointUrl: String(row.endpoint_url || ''),
    transportType: 'streamable_http',
    trustMode: normalizeTrustMode(row.trust_mode),
    enabled: row.enabled !== false,
    status:
      row.status === 'connected' || row.status === 'error' || row.status === 'disabled'
        ? row.status
        : 'pending',
    lastError: row.last_error ? redactSensitiveString(String(row.last_error)) : '',
    lastDiscoveredAt: typeof row.last_discovered_at === 'string' ? row.last_discovered_at : null,
    discoveredTools,
    hasAuth: Boolean(row.has_auth),
    authHeaderName: String(row.auth_header_name || 'Authorization'),
    createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

export async function listUserMcpServers(
  db: McpClientDbLike,
  userId: string
): Promise<ExternalMcpServerRecord[]> {
  const { data, error } = await db
    .from('mcp_server_connections')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });
  if (error) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Failed to list external MCP servers: ${error.message || 'unknown error'}`,
    });
  }
  return Array.isArray(data) ? data.map((row) => mapDbRowToServerRecord(row)) : [];
}

export async function loadUserEnabledMcpServersForAgent(
  db: McpClientDbLike,
  userId: string
): Promise<{
  servers: ExternalMcpServerRecord[];
  secretsByServerId: Map<string, string>;
}> {
  const { data, error } = await db
    .from('mcp_server_connections')
    .select('*')
    .eq('user_id', userId)
    .eq('enabled', true);

  if (error || !Array.isArray(data) || data.length === 0) {
    return { servers: [], secretsByServerId: new Map() };
  }

  const servers = data
    .map((row) => mapDbRowToServerRecord(row))
    .filter((s) => s.enabled && s.trustMode !== 'disabled' && s.discoveredTools.some((t) => t.enabled));

  const secretsByServerId = new Map<string, string>();
  const authServerIds = servers.filter((s) => s.hasAuth).map((s) => s.id);
  if (authServerIds.length > 0) {
    const { data: secretRows } = await db
      .from('mcp_server_secrets')
      .select('server_id, auth_header_value')
      .eq('user_id', userId);
    if (Array.isArray(secretRows)) {
      for (const sRow of secretRows) {
        if (sRow?.server_id && typeof sRow.auth_header_value === 'string') {
          secretsByServerId.set(String(sRow.server_id), sRow.auth_header_value);
        }
      }
    }
  }

  return { servers, secretsByServerId };
}

export async function registerUserMcpServer(
  db: McpClientDbLike,
  userId: string,
  rawPayload: unknown,
  options: McpOutboundOptions = {}
): Promise<{ server: ExternalMcpServerRecord; discoveryError?: string }> {
  const payload = parsePlainObject(rawPayload);
  const name = requireNonEmptyString(payload.name, 'server name', 80);
  const endpointUrl = validateExternalMcpUrl(payload.endpointUrl ?? payload.endpoint_url, {
    allowLocalHttp: options.allowLocalHttp,
  });
  const trustMode = normalizeTrustMode(payload.trustMode ?? payload.trust_mode);
  const authHeaderName = sanitizeHeaderName(payload.authHeaderName ?? payload.auth_header_name ?? 'Authorization');
  const rawToken = typeof (payload.authToken ?? payload.auth_token) === 'string'
    ? String(payload.authToken ?? payload.auth_token).trim()
    : '';
  const hasAuth = Boolean(rawToken);
  const slugBase = normalizeServerSlug(name);
  const uniqueSuffix = Date.now().toString(36).slice(-4);
  const slug = slugBase.length <= 35 ? `${slugBase}_${uniqueSuffix}` : `${slugBase.slice(0, 34)}_${uniqueSuffix}`;

  const { data: inserted, error } = await db
    .from('mcp_server_connections')
    .insert({
      user_id: userId,
      name,
      slug,
      endpoint_url: endpointUrl,
      transport_type: 'streamable_http',
      trust_mode: trustMode,
      enabled: payload.enabled !== false,
      status: payload.enabled === false ? 'disabled' : 'pending',
      has_auth: hasAuth,
      auth_header_name: authHeaderName,
    })
    .select('*')
    .single();

  if (error || !inserted) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Unable to save external MCP server: ${error?.message || 'insert failed'}`,
    });
  }

  if (hasAuth) {
    await db.from('mcp_server_secrets').upsert({
      server_id: inserted.id,
      user_id: userId,
      auth_header_value: rawToken,
    });
  }

  const record = mapDbRowToServerRecord(inserted);
  const shouldDiscover = payload.autoDiscover !== false;
  if (!shouldDiscover) {
    return { server: record };
  }

  return await discoverAndSaveMcpServer(db, userId, record.id, options);
}

export async function discoverAndSaveMcpServer(
  db: McpClientDbLike,
  userId: string,
  serverId: string,
  options: McpOutboundOptions = {}
): Promise<{ server: ExternalMcpServerRecord; discoveryError?: string }> {
  const { data: row, error } = await db
    .from('mcp_server_connections')
    .select('*')
    .eq('id', serverId)
    .eq('user_id', userId)
    .single();

  if (error || !row) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      status: 404,
      message: 'MCP server connection not found.',
    });
  }

  const existing = mapDbRowToServerRecord(row);
  let authHeaderValue = '';
  if (existing.hasAuth) {
    const { data: sec } = await db
      .from('mcp_server_secrets')
      .select('auth_header_value')
      .eq('server_id', existing.id)
      .eq('user_id', userId)
      .single();
    authHeaderValue = typeof sec?.auth_header_value === 'string' ? sec.auth_header_value : '';
  }

  try {
    const tools = await discoverExternalMcpTools(
      {
        id: existing.id,
        slug: existing.slug,
        endpointUrl: existing.endpointUrl,
        authHeaderName: existing.authHeaderName,
        authHeaderValue,
        existingTools: existing.discoveredTools,
      },
      options
    );
    const nowIso = new Date().toISOString();
    const { data: updated } = await db
      .from('mcp_server_connections')
      .update({
        status: existing.enabled ? 'connected' : 'disabled',
        last_error: '',
        last_discovered_at: nowIso,
        discovered_tools: tools,
      })
      .eq('id', existing.id)
      .eq('user_id', userId)
      .select('*')
      .single();

    return {
      server: updated ? mapDbRowToServerRecord(updated) : { ...existing, status: 'connected', discoveredTools: tools },
    };
  } catch (err) {
    const msg = redactSensitiveString(err instanceof Error ? err.message : String(err)).slice(0, 300);
    const { data: updated } = await db
      .from('mcp_server_connections')
      .update({
        status: 'error',
        last_error: msg,
      })
      .eq('id', existing.id)
      .eq('user_id', userId)
      .select('*')
      .single();

    return {
      server: updated ? mapDbRowToServerRecord(updated) : { ...existing, status: 'error', lastError: msg },
      discoveryError: msg,
    };
  }
}

export async function updateUserMcpServerSettings(
  db: McpClientDbLike,
  userId: string,
  serverId: string,
  rawUpdates: unknown
): Promise<ExternalMcpServerRecord> {
  const updates = parsePlainObject(rawUpdates);
  const { data: row, error } = await db
    .from('mcp_server_connections')
    .select('*')
    .eq('id', serverId)
    .eq('user_id', userId)
    .single();

  if (error || !row) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      status: 404,
      message: 'MCP server connection not found.',
    });
  }

  const current = mapDbRowToServerRecord(row);
  const patch: Record<string, unknown> = {};

  if (typeof updates.enabled === 'boolean') {
    patch.enabled = updates.enabled;
    if (!updates.enabled) {
      patch.status = 'disabled';
    } else if (current.status === 'disabled') {
      patch.status = current.lastDiscoveredAt ? 'connected' : 'pending';
    }
  }

  if (updates.trustMode !== undefined || updates.trust_mode !== undefined) {
    patch.trust_mode = normalizeTrustMode(updates.trustMode ?? updates.trust_mode);
  }

  if (typeof updates.toggleToolName === 'string' && typeof updates.toolEnabled === 'boolean') {
    patch.discovered_tools = current.discoveredTools.map((t) =>
      t.name === updates.toggleToolName ? { ...t, enabled: Boolean(updates.toolEnabled) } : t
    );
  }

  if (typeof updates.authToken === 'string') {
    const nextToken = updates.authToken.trim();
    patch.has_auth = Boolean(nextToken);
    if (nextToken) {
      await db.from('mcp_server_secrets').upsert({
        server_id: current.id,
        user_id: userId,
        auth_header_value: nextToken,
      });
    } else {
      await db.from('mcp_server_secrets').delete().eq('server_id', current.id).eq('user_id', userId);
    }
  }

  const { data: updated, error: updErr } = await db
    .from('mcp_server_connections')
    .update(patch)
    .eq('id', current.id)
    .eq('user_id', userId)
    .select('*')
    .single();

  if (updErr || !updated) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Failed to update MCP server settings: ${updErr?.message || 'unknown error'}`,
    });
  }

  return mapDbRowToServerRecord(updated);
}

export async function deleteUserMcpServer(
  db: McpClientDbLike,
  userId: string,
  serverId: string
): Promise<{ deleted: true; id: string }> {
  const { error } = await db
    .from('mcp_server_connections')
    .delete()
    .eq('id', serverId)
    .eq('user_id', userId);
  if (error) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Unable to delete MCP server: ${error.message || 'unknown error'}`,
    });
  }
  return { deleted: true, id: serverId };
}

export async function recordAgentToolExecutions(
  db: McpClientDbLike | null | undefined,
  params: {
    userId: string;
    roadmapId?: string | null;
    requestId: string;
    traces: AgentToolTraceEntry[];
  },
  logger?: StructuredLogger
): Promise<void> {
  if (!db || !params.userId || !params.traces.length) return;
  try {
    const rows = params.traces.map((t) => ({
      user_id: params.userId,
      roadmap_id: params.roadmapId || null,
      request_id: params.requestId,
      server_id: t.serverId || null,
      tool_source: t.source,
      tool_name: t.toolName,
      qualified_name: t.qualifiedName,
      trust_level: t.trustLevel,
      status: t.status,
      latency_ms: Math.max(0, Math.round(t.latencyMs || 0)),
      args_summary: t.argsSummary || summarizeToolArgs({}),
      output_summary: t.resultSummary || '',
      error_message: t.error ? redactSensitiveString(t.error).slice(0, 300) : '',
    }));
    await db.from('agent_tool_executions').insert(rows);
  } catch (err) {
    logger?.warn('agent_trace_persist_notice', {
      reason: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function listUserAgentExecutions(
  db: McpClientDbLike,
  userId: string,
  limit = 25
) {
  const safeLimit = clampInt(limit, 1, 100, 25);
  const { data, error } = await db
    .from('agent_tool_executions')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(safeLimit);

  if (error) {
    throw new AppError({
      code: 'INTERNAL_ERROR',
      message: `Failed to fetch agent tool traces: ${error.message || 'unknown error'}`,
    });
  }
  return Array.isArray(data) ? data : [];
}
