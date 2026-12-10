// supabase/functions/estimate-duration/index.ts
// HTTP transport adapter for duration estimation Edge Function.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createLogger, isAppError } from "../_shared/core/errors.ts";
import { GeminiProvider } from "../_shared/core/llm/geminiProvider.ts";
import { buildRouterOverridesFromEnv, DefaultModelRouter } from "../_shared/core/models.ts";
import { parsePlainObject, requireNonEmptyString } from "../_shared/core/validation.ts";
import { estimatePathwayDurationWorkflow } from "../_shared/services/aiWorkflows.ts";
import { loadUserOptimizationPrefs } from "../_shared/services/usageLedger.ts";
import { buildCorsHeaders, jsonResponse, requireAuthenticatedUser } from "../_shared/security.ts";

const logger = createLogger("estimate-duration");
const router = new DefaultModelRouter(buildRouterOverridesFromEnv(Deno.env.toObject()));

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, corsHeaders);
  }

  const authCheck = await requireAuthenticatedUser(req, corsHeaders, 20);
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const bodyJson = parsePlainObject(await req.json());
    const goal = requireNonEmptyString(bodyJson.goal, "goal", 500);
    const apiKey = Deno.env.get("GEMINI_API_KEY") || "";

    if (!apiKey) {
      return jsonResponse(
        {
          recommended_months: 6,
          reasoning:
            "Achieving production-level proficiency typically requires 4-6 months of consistent deliberate practice.",
        },
        200,
        corsHeaders
      );
    }

    const provider = new GeminiProvider({ apiKey, router, logger });
    const userPrefs = await loadUserOptimizationPrefs(authCheck.supabaseAdmin, authCheck.userId);
    const result = await estimatePathwayDurationWorkflow(
      {
        provider,
        router,
        logger,
        db: authCheck.supabaseAdmin,
        userId: authCheck.userId,
        requestId: crypto.randomUUID(),
        routingMode: userPrefs.routingMode,
        optimizationEnabled: userPrefs.optimizationEnabled,
      },
      { goal }
    );

    return jsonResponse(result, 200, corsHeaders);
  } catch (error) {
    if (isAppError(error)) {
      return jsonResponse({ error: error.message }, error.status, corsHeaders);
    }
    logger.error("estimate_duration_error", { error });
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Internal server error" },
      500,
      corsHeaders
    );
  }
});
