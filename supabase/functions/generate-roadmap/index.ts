// supabase/functions/generate-roadmap/index.ts
// HTTP transport adapter for legacy structured roadmap generator endpoint (kept backward-compatible).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createLogger, isAppError } from "../_shared/core/errors.ts";
import { GeminiProvider } from "../_shared/core/llm/geminiProvider.ts";
import { buildRouterOverridesFromEnv, DefaultModelRouter } from "../_shared/core/models.ts";
import { clampInt, parsePlainObject } from "../_shared/core/validation.ts";
import { generateRoadmapWorkflow } from "../_shared/services/aiWorkflows.ts";
import { loadUserOptimizationPrefs } from "../_shared/services/usageLedger.ts";
import { buildCorsHeaders, jsonResponse, requireAuthenticatedUser } from "../_shared/security.ts";

const logger = createLogger("generate-roadmap");
const router = new DefaultModelRouter(buildRouterOverridesFromEnv(Deno.env.toObject()));

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, corsHeaders);
  }

  const authCheck = await requireAuthenticatedUser(req, corsHeaders, 15);
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  if (!apiKey) {
    return jsonResponse({ error: "GEMINI_API_KEY secret is not configured." }, 500, corsHeaders);
  }

  try {
    const payload = parsePlainObject(await req.json());
    const targetMonths = clampInt(payload.targetMonths ?? payload.duration_months, 1, 24, 3);
    const provider = new GeminiProvider({ apiKey, router, logger });
    const userPrefs = await loadUserOptimizationPrefs(authCheck.supabaseAdmin, authCheck.userId);
    const resultJson = (await generateRoadmapWorkflow(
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
      { ...payload, targetMonths }
    )) as Record<string, unknown>;

    if (Array.isArray(resultJson.milestones)) {
      const totalMs = resultJson.milestones.length;
      resultJson.milestones = resultJson.milestones.map((rawM: unknown, idx: number) => {
        const m = (rawM && typeof rawM === "object" ? rawM : {}) as Record<string, unknown>;
        const tasks = Array.isArray(m.tasks) ? m.tasks : [];
        const deliverables = Array.isArray(m.deliverables)
          ? m.deliverables
          : tasks.map((t: unknown) =>
              typeof t === "string" ? t : String((t as { title?: string })?.title || "")
            );
        const normalizedTasks =
          tasks.length > 0
            ? tasks
            : deliverables.map((d: unknown, dIdx: number) => ({
                id: `t${idx + 1}_${dIdx + 1}`,
                title: typeof d === "string" ? d : String((d as { title?: string })?.title || ""),
                description:
                  typeof d === "string"
                    ? d
                    : String((d as { description?: string; title?: string })?.description || (d as { title?: string })?.title || ""),
              }));

        return {
          ...m,
          id: m.id || `m${idx + 1}`,
          month_range:
            m.month_range ||
            `Month ${Math.floor(idx / Math.max(1, Math.floor(totalMs / targetMonths))) + 1}`,
          tasks: normalizedTasks,
          deliverables,
          resources: (Array.isArray(m.resources) ? m.resources : []).map((rawR: unknown) => {
            const r = (rawR && typeof rawR === "object" ? rawR : {}) as Record<string, unknown>;
            return {
              ...r,
              url:
                r.url ||
                (r.search_query
                  ? `https://www.youtube.com/results?search_query=${encodeURIComponent(String(r.search_query))}`
                  : "https://developer.mozilla.org/"),
            };
          }),
        };
      });
    }

    return jsonResponse(resultJson, 200, corsHeaders);
  } catch (error) {
    if (isAppError(error)) {
      return jsonResponse({ error: error.message }, error.status, corsHeaders);
    }
    logger.error("generate_roadmap_error", { error });
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Internal server error" },
      500,
      corsHeaders
    );
  }
});
