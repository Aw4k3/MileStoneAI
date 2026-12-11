// supabase/functions/gemini-proxy/index.ts
// HTTP/CORS/Auth transport adapter delegating to shared AI workflows and GeminiProvider.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createLogger, isAppError } from "../_shared/core/errors.ts";
import { GeminiProvider } from "../_shared/core/llm/geminiProvider.ts";
import { buildRouterOverridesFromEnv, DefaultModelRouter } from "../_shared/core/models.ts";
import { parsePlainObject } from "../_shared/core/validation.ts";
import {
  buildMissingKeyFallbackPayload,
  compilePathwayWorkflow,
  estimateDurationWorkflow,
  estimatePathwayDurationWorkflow,
  generateRoadmapWorkflow,
  generateTitleWorkflow,
  mentorChatWorkflow,
  microQuizWorkflow,
  rebalanceScheduleWorkflow,
  suggestTitlesWorkflow,
} from "../_shared/services/aiWorkflows.ts";
import { loadUserOptimizationPrefs } from "../_shared/services/usageLedger.ts";
import { buildCorsHeaders, jsonResponse, requireAuthenticatedUser } from "../_shared/security.ts";

const logger = createLogger("gemini-proxy");
const router = new DefaultModelRouter(buildRouterOverridesFromEnv(Deno.env.toObject()));
const allowLocalMcpHttp = Deno.env.get("ALLOW_LOCAL_MCP_HTTP") === "true";

serve(async (req: Request) => {
  const reqCorsHeaders = buildCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: reqCorsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, reqCorsHeaders);
  }

  const authCheck = await requireAuthenticatedUser(req, reqCorsHeaders, 30);
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const body = parsePlainObject(await req.json());
    const action = typeof body.action === "string" ? body.action.trim() : "";
    const payload = parsePlainObject(body.payload);

    if (!action) {
      return jsonResponse({ error: "Missing 'action' in request body." }, 400, reqCorsHeaders);
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
    if (!apiKey) {
      const fallback = buildMissingKeyFallbackPayload(action, payload);
      return jsonResponse(fallback.body as Record<string, unknown>, fallback.status, reqCorsHeaders);
    }

    const provider = new GeminiProvider({ apiKey, router, logger });
    const userPrefs = await loadUserOptimizationPrefs(authCheck.supabaseAdmin, authCheck.userId);
    const deps = {
      provider,
      router,
      logger,
      db: authCheck.supabaseAdmin,
      userId: authCheck.userId,
      requestId: crypto.randomUUID(),
      routingMode: userPrefs.routingMode,
      optimizationEnabled: userPrefs.optimizationEnabled,
      mcpOutboundOptions: { allowLocalHttp: allowLocalMcpHttp, logger },
    };

    let result: Record<string, unknown>;
    switch (action) {
      case "generate_title":
        result = await generateTitleWorkflow(deps, payload);
        break;
      case "suggest_titles":
        result = await suggestTitlesWorkflow(deps, payload);
        break;
      case "generate_roadmap":
        result = await generateRoadmapWorkflow(deps, payload);
        break;
      case "chat":
        result = await mentorChatWorkflow(deps, payload);
        break;
      case "micro_quiz":
        result = await microQuizWorkflow(deps, payload);
        break;
      case "estimate_duration":
        result = await estimateDurationWorkflow(deps, payload);
        break;
      case "estimate_pathway_duration":
        result = await estimatePathwayDurationWorkflow(deps, payload);
        break;
      case "compile_pathway":
        result = await compilePathwayWorkflow(deps, payload);
        break;
      case "rebalance":
        result = await rebalanceScheduleWorkflow(deps, payload);
        break;
      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400, reqCorsHeaders);
    }

    logger.info("proxy_action_completed", {
      userId: authCheck.userId,
      action,
      modelUsed: result.model_used,
    });

    return jsonResponse(result, 200, reqCorsHeaders);
  } catch (error) {
    if (isAppError(error)) {
      logger.warn("proxy_action_app_error", { code: error.code, message: error.message });
      return jsonResponse({ error: error.message }, error.status, reqCorsHeaders);
    }
    const message = error instanceof Error ? error.message : "Internal Edge Function Error";
    logger.error("proxy_action_error", { error });
    return jsonResponse({ error: message }, 500, reqCorsHeaders);
  }
});
