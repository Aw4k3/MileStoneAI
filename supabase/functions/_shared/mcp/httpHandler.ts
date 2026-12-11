// supabase/functions/_shared/mcp/httpHandler.ts
// Web-Standard Streamable HTTP adapter for Milestone AI MCP Server (Deno Edge & Node HTTP compatible).

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createLogger, extractPublicErrorMessage, type StructuredLogger } from '../core/errors.ts';
import {
  DEFAULT_MCP_MAX_REQUESTS_PER_MINUTE,
  SlidingWindowRateLimiter,
  sharedMcpRateLimiter,
} from './rateLimiter.ts';
import {
  createMilestoneMcpServer,
  type McpRuntimeContext,
} from './serverFactory.ts';

export const DEFAULT_MAX_MCP_BODY_BYTES = 262_144; // 256 KB

const MCP_ALLOWED_METHODS = 'GET, POST, DELETE, OPTIONS';
const MCP_ALLOWED_HEADERS =
  'authorization, x-client-info, apikey, content-type, mcp-session-id, last-event-id, mcp-protocol-version';
const MCP_EXPOSED_HEADERS = 'mcp-session-id, mcp-protocol-version';

export interface McpHttpSessionStore {
  get(sessionId: string):
    | {
        transport: WebStandardStreamableHTTPServerTransport;
        userId: string;
        createdAt: number;
        lastSeenAt: number;
      }
    | undefined;
  set(
    sessionId: string,
    entry: {
      transport: WebStandardStreamableHTTPServerTransport;
      userId: string;
      createdAt: number;
      lastSeenAt: number;
    }
  ): void;
  delete(sessionId: string): boolean;
}

export interface HandleMcpWebOptions {
  /** Base CORS headers (e.g. Access-Control-Allow-Origin from security helper). */
  corsHeaders?: Record<string, string>;
  /** Stateful session map for multi-request sessions; omit for stateless serverless Edge isolates. */
  sessions?: McpHttpSessionStore;
  /** Optional custom rate limiter; defaults to shared sliding-window limiter. */
  rateLimiter?: SlidingWindowRateLimiter;
  maxRequestsPerMinute?: number;
  maxBodyBytes?: number;
  enableJsonResponse?: boolean;
  logger?: StructuredLogger;
}

function withMcpCorsHeaders(
  response: Response,
  baseCorsHeaders: Record<string, string> = {}
): Response {
  const merged = new Headers(response.headers);
  for (const [k, v] of Object.entries(baseCorsHeaders)) {
    merged.set(k, v);
  }
  merged.set('Access-Control-Allow-Methods', MCP_ALLOWED_METHODS);
  merged.set('Access-Control-Allow-Headers', MCP_ALLOWED_HEADERS);
  merged.set('Access-Control-Expose-Headers', MCP_EXPOSED_HEADERS);

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}

function jsonRpcErrorResponse(
  status: number,
  code: number,
  message: string,
  corsHeaders: Record<string, string> = {},
  extraHeaders: Record<string, string> = {}
): Response {
  const headers = new Headers(corsHeaders);
  headers.set('Content-Type', 'application/json');
  headers.set('Access-Control-Allow-Methods', MCP_ALLOWED_METHODS);
  headers.set('Access-Control-Allow-Headers', MCP_ALLOWED_HEADERS);
  headers.set('Access-Control-Expose-Headers', MCP_EXPOSED_HEADERS);
  for (const [k, v] of Object.entries(extraHeaders)) {
    headers.set(k, v);
  }
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code, message },
      id: null,
    }),
    { status, headers }
  );
}

/**
 * Handles an incoming Streamable HTTP MCP request (`OPTIONS`, `POST`, `GET`, `DELETE`),
 * enforcing CORS, payload caps, authentication context, and per-user rate limits.
 */
export async function handleMcpWebRequest(
  req: Request,
  resolveContext: (req: Request) => Promise<{ context: McpRuntimeContext } | { errorResponse: Response }>,
  options: HandleMcpWebOptions = {}
): Promise<Response> {
  const corsHeaders = options.corsHeaders || {};
  const logger = options.logger ?? createLogger('mcp-http');

  if (req.method === 'OPTIONS') {
    return withMcpCorsHeaders(new Response('ok', { status: 204 }), corsHeaders);
  }

  if (req.method !== 'POST' && req.method !== 'GET' && req.method !== 'DELETE') {
    return jsonRpcErrorResponse(405, -32000, `Method ${req.method} not allowed.`, corsHeaders);
  }

  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_MCP_BODY_BYTES;
  const declaredLen = Number(req.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLen) && declaredLen > maxBodyBytes) {
    return jsonRpcErrorResponse(
      413,
      -32000,
      `MCP payload exceeds maximum ${maxBodyBytes} bytes.`,
      corsHeaders
    );
  }

  const resolved = await resolveContext(req);
  if ('errorResponse' in resolved) {
    return withMcpCorsHeaders(resolved.errorResponse, corsHeaders);
  }

  const context = resolved.context;
  const limiter = options.rateLimiter ?? context.rateLimiter ?? sharedMcpRateLimiter;
  const maxRpm = options.maxRequestsPerMinute ?? context.maxCallsPerMinute ?? DEFAULT_MCP_MAX_REQUESTS_PER_MINUTE;
  const rate = limiter.check(`http:${context.userId || 'anon'}`, maxRpm);
  if (!rate.allowed) {
    return jsonRpcErrorResponse(
      429,
      -32000,
      `Rate limit exceeded. Retry in ${rate.retryAfterSeconds}s.`,
      corsHeaders,
      { 'Retry-After': String(rate.retryAfterSeconds) }
    );
  }

  let parsedBody: unknown = undefined;
  if (req.method === 'POST') {
    const rawText = await req.text();
    const byteLen = new TextEncoder().encode(rawText).byteLength;
    if (byteLen > maxBodyBytes) {
      return jsonRpcErrorResponse(
        413,
        -32000,
        `MCP payload exceeds maximum ${maxBodyBytes} bytes.`,
        corsHeaders
      );
    }
    try {
      parsedBody = rawText ? JSON.parse(rawText) : {};
    } catch {
      return jsonRpcErrorResponse(400, -32700, 'Parse error: Invalid JSON body.', corsHeaders);
    }
  }

  const sessions = options.sessions;
  const incomingSessionId = req.headers.get('mcp-session-id') || '';

  // Stateful session reuse (Node local HTTP mode)
  if (sessions && incomingSessionId) {
    const existing = sessions.get(incomingSessionId);
    if (!existing) {
      return jsonRpcErrorResponse(404, -32001, 'MCP session not found.', corsHeaders);
    }
    if (existing.userId !== (context.userId || '')) {
      return jsonRpcErrorResponse(403, -32001, 'Forbidden session access.', corsHeaders);
    }
    existing.lastSeenAt = Date.now();
    const res = await existing.transport.handleRequest(req, { parsedBody });
    if (req.method === 'DELETE' && res.status < 400) {
      sessions.delete(incomingSessionId);
    }
    return withMcpCorsHeaders(res, corsHeaders);
  }

  const statefulInit = Boolean(sessions) && req.method === 'POST';
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: statefulInit ? () => crypto.randomUUID() : undefined,
    enableJsonResponse: options.enableJsonResponse ?? !statefulInit,
    maxRequestBodySize: maxBodyBytes,
    onsessioninitialized: statefulInit
      ? (sessionId) => {
          sessions?.set(sessionId, {
            transport,
            userId: context.userId || '',
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          });
        }
      : undefined,
    onsessionclosed: statefulInit
      ? (sessionId) => {
          sessions?.delete(sessionId);
        }
      : undefined,
  });

  const server = createMilestoneMcpServer({
    ...context,
    rateLimiter: limiter,
    logger,
  });
  await server.connect(transport);

  try {
    const response = await transport.handleRequest(req, { parsedBody });
    return withMcpCorsHeaders(response, corsHeaders);
  } catch (err) {
    logger.error('mcp_http_handle_error', { error: err });
    return jsonRpcErrorResponse(
      500,
      -32603,
      extractPublicErrorMessage(err) || 'Internal MCP transport error.',
      corsHeaders
    );
  } finally {
    // Clean up ephemeral per-request stateless transports once JSON response is produced
    if (!statefulInit && req.method === 'POST') {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  }
}
