// supabase/functions/_shared/core/requestSecurity.ts
// Runtime-agnostic HTTP request size limits, CORS/security headers, and secret-safe error responses.

import { extractPublicErrorMessage, isAppError, type StructuredLogger } from './errors.ts';

export const DEFAULT_MAX_REQUEST_BYTES = 262_144; // 256 KB
export const MAX_INGEST_REQUEST_BYTES = 1_048_576; // 1 MB for document ingestion

const BASE_ALLOWED_ORIGINS = [
  'https://milestonegen.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

export function resolveAllowedOrigins(extraOriginsCsv = ''): Set<string> {
  const allowed = new Set(BASE_ALLOWED_ORIGINS);
  for (const raw of String(extraOriginsCsv || '').split(',')) {
    const clean = raw.trim().replace(/\/+$/, '');
    if (clean.startsWith('https://') || clean.startsWith('http://localhost:')) {
      allowed.add(clean);
    }
  }
  return allowed;
}

export function buildHardenedCorsHeaders(
  req: Request,
  extraOriginsCsv = ''
): Record<string, string> {
  const allowedOrigins = resolveAllowedOrigins(extraOriginsCsv);
  const origin = req.headers.get('Origin') || '';
  const allowedOrigin = allowedOrigins.has(origin) ? origin : 'https://milestonegen.vercel.app';

  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
}

export function buildJsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      ...extraHeaders,
      'Content-Type': 'application/json',
    },
  });
}

async function readBodyBytesCapped(req: Request, maxBytes: number): Promise<Uint8Array | null> {
  const declaredLength = req.headers.get('content-length');
  if (declaredLength !== null) {
    const n = Number(declaredLength);
    if (Number.isFinite(n) && n > maxBytes) {
      return null;
    }
  }

  if (!req.body) {
    return new Uint8Array(0);
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readJsonObjectWithLimit(
  req: Request,
  corsHeaders: Record<string, string>,
  options: { maxBytes?: number; allowEmpty?: boolean } = {}
): Promise<{ data: Record<string, unknown> } | { errorResponse: Response }> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_REQUEST_BYTES;
  const bytes = await readBodyBytesCapped(req, maxBytes);

  if (bytes === null) {
    return {
      errorResponse: buildJsonResponse(
        { error: `Request payload too large (maximum ${Math.round(maxBytes / 1024)} KB allowed).` },
        413,
        corsHeaders
      ),
    };
  }

  const rawText = new TextDecoder().decode(bytes).trim();
  if (!rawText) {
    if (options.allowEmpty) {
      return { data: {} };
    }
    return {
      errorResponse: buildJsonResponse({ error: 'Request body must not be empty.' }, 400, corsHeaders),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      errorResponse: buildJsonResponse({ error: 'Malformed JSON request body.' }, 400, corsHeaders),
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      errorResponse: buildJsonResponse(
        { error: 'Request body must be a JSON object.' },
        400,
        corsHeaders
      ),
    };
  }

  return { data: parsed as Record<string, unknown> };
}

export function handleEdgeError(
  error: unknown,
  logger: StructuredLogger,
  logEvent: string,
  corsHeaders: Record<string, string>,
  fallbackPublicMessage = 'Internal server error'
): Response {
  if (isAppError(error)) {
    const status = error.code === 'PROVIDER_ERROR' ? 502 : error.status;
    logger.warn(`${logEvent}_app_error`, { code: error.code, status, reason: error.message });
    return buildJsonResponse({ error: error.publicMessage }, status, corsHeaders);
  }

  logger.error(logEvent, { error });
  const safeMsg = extractPublicErrorMessage(error);
  return buildJsonResponse(
    { error: safeMsg || fallbackPublicMessage },
    500,
    corsHeaders
  );
}
