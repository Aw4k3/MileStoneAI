// supabase/functions/chat-mentor/index.ts
// HTTP/SSE transport adapter for context-aware streaming AI Mentor.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createLogger, isAppError } from "../_shared/core/errors.ts";
import { GeminiProvider } from "../_shared/core/llm/geminiProvider.ts";
import { buildRouterOverridesFromEnv, DefaultModelRouter } from "../_shared/core/models.ts";
import { parsePlainObject } from "../_shared/core/validation.ts";
import { createMentorSseStream } from "../_shared/services/aiWorkflows.ts";
import { loadUserOptimizationPrefs } from "../_shared/services/usageLedger.ts";
import { buildCorsHeaders, jsonResponse, requireAuthenticatedUser } from "../_shared/security.ts";

const logger = createLogger("chat-mentor");
const router = new DefaultModelRouter(buildRouterOverridesFromEnv(Deno.env.toObject()));
const allowLocalMcpHttp = Deno.env.get("ALLOW_LOCAL_MCP_HTTP") === "true";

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

  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  if (!apiKey) {
    return jsonResponse(
      { error: "GEMINI_API_KEY secret is not configured on Supabase." },
      500,
      corsHeaders
    );
  }

  try {
    const payload = parsePlainObject(await req.json());
    const provider = new GeminiProvider({ apiKey, router, logger });
    const userPrefs = await loadUserOptimizationPrefs(authCheck.supabaseAdmin, authCheck.userId);
    const { stream, modelUsed } = await createMentorSseStream(
      {
        provider,
        router,
        logger,
        db: authCheck.supabaseAdmin,
        userId: authCheck.userId,
        requestId: crypto.randomUUID(),
        routingMode: userPrefs.routingMode,
        optimizationEnabled: userPrefs.optimizationEnabled,
        mcpOutboundOptions: { allowLocalHttp: allowLocalMcpHttp, logger },
      },
      payload,
      { signal: req.signal, userId: authCheck.userId }
    );

    return new Response(stream, {
      headers: {
        ...corsHeaders,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Mentor-Model": modelUsed,
      },
    });
  } catch (error) {
    if (isAppError(error)) {
      const status = error.code === "PROVIDER_ERROR" ? 502 : error.status;
      return jsonResponse({ error: error.message }, status, corsHeaders);
    }
    logger.error("chat_mentor_error", { error });
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Internal error in chat-mentor" },
      500,
      corsHeaders
    );
  }
});
