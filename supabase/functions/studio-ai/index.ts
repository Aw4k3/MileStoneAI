// supabase/functions/studio-ai/index.ts
// Authenticated Edge Function powering Blueprint Studio AI generation, single-milestone regeneration,
// and independent learner AI rebalancing with live resource URL verification.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createLogger } from "../_shared/core/errors.ts";
import { GeminiProvider } from "../_shared/core/llm/geminiProvider.ts";
import { buildRouterOverridesFromEnv, DefaultModelRouter } from "../_shared/core/models.ts";
import { parsePlainObject } from "../_shared/core/validation.ts";
import {
  generateStudioBlueprintWorkflow,
  rebalanceLearnerBlueprintWorkflow,
  regenerateStudioMilestoneWorkflow,
} from "../_shared/services/studioWorkflows.ts";
import { loadUserOptimizationPrefs } from "../_shared/services/usageLedger.ts";
import {
  buildCorsHeaders,
  handleEdgeError,
  jsonResponse,
  readJsonObjectWithLimit,
  requireAuthenticatedUser,
} from "../_shared/security.ts";

const logger = createLogger("studio-ai");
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

  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  if (!apiKey) {
    return jsonResponse(
      { error: "GEMINI_API_KEY secret is not configured on Supabase." },
      500,
      corsHeaders
    );
  }

  try {
    const parsedBody = await readJsonObjectWithLimit(req, corsHeaders);
    if ("errorResponse" in parsedBody) {
      return parsedBody.errorResponse;
    }

    const body = parsedBody.data;
    const action = typeof body.action === "string" ? body.action.trim() : "";
    const payload = parsePlainObject(body.payload);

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
    };

    switch (action) {
      case "generate_blueprint": {
        const res = await generateStudioBlueprintWorkflow(deps, payload);
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }
      case "regenerate_milestone": {
        const res = await regenerateStudioMilestoneWorkflow(deps, payload);
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }
      case "rebalance_learner_blueprint": {
        const res = await rebalanceLearnerBlueprintWorkflow(deps, payload);
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }
      default:
        return jsonResponse({ error: `Unknown studio-ai action: ${action}` }, 400, corsHeaders);
    }
  } catch (error) {
    return handleEdgeError(error, logger, "studio_ai_error", corsHeaders, "Internal server error");
  }
});
