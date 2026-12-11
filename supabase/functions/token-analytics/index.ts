// supabase/functions/token-analytics/index.ts
// Authenticated Edge endpoint for unified LLM, Retrieval, Agent/MCP observability and Phase 7 evaluations.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { runTokenOptimizationBenchmarkSuite } from "../_shared/core/benchmark.ts";
import { createLogger } from "../_shared/core/errors.ts";
import { runFullEvaluationSuite } from "../_shared/core/evaluation/runner.ts";
import { clampInt } from "../_shared/core/validation.ts";
import {
  buildPlatformObservabilityBundle,
  persistEvaluationRun,
  type AgentExecutionLogRow,
  type EvaluationRunSummaryRow,
  type RetrievalLogRow,
} from "../_shared/services/observabilityService.ts";
import type { TokenLogRow } from "../_shared/services/usageLedger.ts";
import {
  buildCorsHeaders,
  handleEdgeError,
  jsonResponse,
  readJsonObjectWithLimit,
  requireAuthenticatedUser,
} from "../_shared/security.ts";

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
    const parsedBody = await readJsonObjectWithLimit(req, corsHeaders, { allowEmpty: true });
    if ("errorResponse" in parsedBody) {
      return parsedBody.errorResponse;
    }
    const body = parsedBody.data;
    const action = typeof body.action === "string" ? body.action.trim() : "summary";

    if (action === "benchmark") {
      const report = runTokenOptimizationBenchmarkSuite();
      return jsonResponse({ report } as unknown as Record<string, unknown>, 200, corsHeaders);
    }

    if (action === "evaluate") {
      const report = await runFullEvaluationSuite();
      const persisted = await persistEvaluationRun(
        authCheck.supabaseAdmin,
        authCheck.userId,
        report,
        logger
      );
      return jsonResponse(
        { report, persisted } as unknown as Record<string, unknown>,
        200,
        corsHeaders
      );
    }

    const days = clampInt(body.days, 1, 365, 30);
    const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    const [tokenRes, retrievalRes, agentRes, evalRes] = await Promise.allSettled([
      authCheck.supabaseAdmin
        .from("token_usage_logs")
        .select("*")
        .eq("user_id", authCheck.userId)
        .gte("created_at", cutoffIso)
        .order("created_at", { ascending: false })
        .limit(500),
      authCheck.supabaseAdmin
        .from("retrieval_events")
        .select("*")
        .eq("user_id", authCheck.userId)
        .gte("created_at", cutoffIso)
        .order("created_at", { ascending: false })
        .limit(300),
      authCheck.supabaseAdmin
        .from("agent_tool_executions")
        .select("*")
        .eq("user_id", authCheck.userId)
        .gte("created_at", cutoffIso)
        .order("created_at", { ascending: false })
        .limit(300),
      authCheck.supabaseAdmin
        .from("evaluation_runs")
        .select("id, created_at, suite_name, dataset_version, summary")
        .eq("user_id", authCheck.userId)
        .order("created_at", { ascending: false })
        .limit(10),
    ]);

    const tokenData = tokenRes.status === "fulfilled" ? tokenRes.value : { data: null, error: null };
    if (tokenData.error) {
      logger.warn("token_analytics_query_notice", { reason: tokenData.error.message });
    }

    const tokenRows = (Array.isArray(tokenData.data) ? tokenData.data : []) as TokenLogRow[];
    const retrievalRows = (
      retrievalRes.status === "fulfilled" && !retrievalRes.value.error && Array.isArray(retrievalRes.value.data)
        ? retrievalRes.value.data
        : []
    ) as RetrievalLogRow[];
    const agentRows = (
      agentRes.status === "fulfilled" && !agentRes.value.error && Array.isArray(agentRes.value.data)
        ? agentRes.value.data
        : []
    ) as AgentExecutionLogRow[];
    const evaluationRows = (
      evalRes.status === "fulfilled" && !evalRes.value.error && Array.isArray(evalRes.value.data)
        ? evalRes.value.data
        : []
    ) as EvaluationRunSummaryRow[];

    const bundle = buildPlatformObservabilityBundle({
      tokenRows,
      retrievalRows,
      agentRows,
      evaluationRows,
    });

    return jsonResponse(
      {
        summary: bundle.llmSummary,
        retrievalSummary: bundle.retrievalSummary,
        agentSummary: bundle.agentSummary,
        recentEvaluations: bundle.recentEvaluations,
        storageReady: !tokenData.error,
        ...(tokenData.error ? { notice: tokenData.error.message } : {}),
        windowDays: days,
      } as unknown as Record<string, unknown>,
      200,
      corsHeaders
    );
  } catch (error) {
    return handleEdgeError(error, logger, "token_analytics_error", corsHeaders, "Internal server error");
  }
});
