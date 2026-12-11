// supabase/functions/_shared/security.ts
// Shared CORS restriction, payload size guard, Supabase JWT authentication, and per-user rate guard.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildHardenedCorsHeaders,
  buildJsonResponse,
  DEFAULT_MAX_REQUEST_BYTES,
  handleEdgeError,
  MAX_INGEST_REQUEST_BYTES,
  readJsonObjectWithLimit,
} from "./core/requestSecurity.ts";

export {
  DEFAULT_MAX_REQUEST_BYTES,
  handleEdgeError,
  MAX_INGEST_REQUEST_BYTES,
  readJsonObjectWithLimit,
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const ALLOWED_EXTRA_ORIGINS = Deno.env.get("ALLOWED_EXTRA_ORIGINS") || "";

// Best-effort in-isolate sliding-window rate limiter per authenticated user
const rateWindowMap = new Map<string, number[]>();

export function buildCorsHeaders(req: Request): Record<string, string> {
  return buildHardenedCorsHeaders(req, ALLOWED_EXTRA_ORIGINS);
}

export function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders: Record<string, string> = {}
) {
  return buildJsonResponse(body, status, corsHeaders, extraHeaders);
}

export async function requireAuthenticatedUser(
  req: Request,
  corsHeaders: Record<string, string>,
  maxRequestsPerMinute = 25
): Promise<
  | { userId: string; supabaseAdmin: ReturnType<typeof createClient> }
  | { errorResponse: Response }
> {
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

  if (!token || token === SUPABASE_ANON_KEY || token.startsWith("sb_publishable_")) {
    return {
      errorResponse: jsonResponse(
        { error: "Authentication required. Please sign in to use AI services." },
        401,
        corsHeaders
      ),
    };
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return {
      errorResponse: jsonResponse(
        { error: "Server authentication configuration missing." },
        500,
        corsHeaders
      ),
    };
  }

  const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user?.id) {
    return {
      errorResponse: jsonResponse(
        { error: "Invalid or expired user session. Please sign in again." },
        401,
        corsHeaders
      ),
    };
  }

  const userId = data.user.id;
  const now = Date.now();
  const cutoff = now - 60_000;

  if (rateWindowMap.size > 1000) {
    for (const [key, timestamps] of rateWindowMap.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        rateWindowMap.delete(key);
      } else {
        rateWindowMap.set(key, active);
      }
    }
  }

  const recent = (rateWindowMap.get(userId) || []).filter((ts) => ts > cutoff);

  if (recent.length >= maxRequestsPerMinute) {
    return {
      errorResponse: jsonResponse(
        { error: "Rate limit exceeded. Please wait a minute before sending more AI requests." },
        429,
        corsHeaders,
        { "Retry-After": "60" }
      ),
    };
  }

  recent.push(now);
  rateWindowMap.set(userId, recent);

  return { userId, supabaseAdmin };
}
