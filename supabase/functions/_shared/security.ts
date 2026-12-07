// supabase/functions/_shared/security.ts
// Shared CORS restriction, Supabase JWT authentication, and per-user rate guard

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";

const ALLOWED_ORIGINS = new Set([
  "https://milestonegen.vercel.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173",
]);

// Best-effort in-isolate sliding-window rate limiter per authenticated user
const rateWindowMap = new Map<string, number[]>();

export function buildCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") || "";
  const allowedOrigin = ALLOWED_ORIGINS.has(origin)
    ? origin
    : "https://milestonegen.vercel.app";

  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export async function requireAuthenticatedUser(
  req: Request,
  corsHeaders: Record<string, string>,
  maxRequestsPerMinute = 25
): Promise<{ userId: string; supabaseAdmin: ReturnType<typeof createClient> } | { errorResponse: Response }> {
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
        corsHeaders
      ),
    };
  }

  recent.push(now);
  rateWindowMap.set(userId, recent);

  return { userId, supabaseAdmin };
}
