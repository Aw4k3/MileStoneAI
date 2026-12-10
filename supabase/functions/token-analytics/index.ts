// supabase/functions/token-analytics/index.ts
// Authenticated Edge endpoint for aggregated token usage metrics and reproducible optimization benchmarks.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { runTokenOptimizationBenchmarkSuite } from "../_shared/core/benchmark.ts";
import { createLogger } from "../_shared/core/errors.ts";
import { clampInt, parsePlainObject } from "../_shared/core/validation.ts";
import { aggregateTokenAnalytics, type TokenLogRow } from "../_shared/services/usageLedger.ts";
import { buildCorsHeaders, jsonResponse, requireAuthenticatedUser } from "../_shared/security.ts";

const logger = createLogger("token-analytics");

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, corsHeaders);
  }

  const authCheck = await requireAuthenticatedUser(req, corsHeaders, 30);
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const body = parsePlainObject(await req.json().catch(() => ({})));
    const action = typeof body.action === "string" ? body.action.trim() : "summary";

    if (action === "benchmark") {
      const report = runTokenOptimizationBenchmarkSuite();
      return jsonResponse({ report } as unknown as Record<string, unknown>, 200, corsHeaders);
    }

    const days = clampInt(body.days, 1, 365, 30);
    const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const { data, error } = await authCheck.supabaseAdmin
      .from("token_usage_logs")
      .select("*")
      .eq("user_id", authCheck.userId)
      .gte("created_at", cutoffIso)
      .order("created_at", { ascending: false })
      .limit(500);

    if (error) {
      logger.warn("token_analytics_query_notice", { reason: error.message });
      return jsonResponse(
        {
          summary: aggregateTokenAnalytics([]),
          storageReady: false,
          notice: error.message,
        },
        200,
        corsHeaders
      );
    }

    const rows = (Array.isArray(data) ? data : []) as TokenLogRow[];
    return jsonResponse(
      {
        summary: aggregateTokenAnalytics(rows),
        storageReady: true,
        windowDays: days,
      },
      200,
      corsHeaders
    );
  } catch (error) {
    logger.error("token_analytics_error", { error });
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Internal server error" },
      500,
      corsHeaders
    );
  }
});
