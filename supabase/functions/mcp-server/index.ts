// supabase/functions/mcp-server/index.ts
// Authenticated Supabase Edge Function exposing Milestone AI via official MCP Streamable HTTP transport.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createLogger } from "../_shared/core/errors.ts";
import { GeminiProvider } from "../_shared/core/llm/geminiProvider.ts";
import { buildRouterOverridesFromEnv, DefaultModelRouter } from "../_shared/core/models.ts";
import { handleMcpWebRequest } from "../_shared/mcp/httpHandler.ts";
import { loadUserOptimizationPrefs } from "../_shared/services/usageLedger.ts";
import { buildCorsHeaders, requireAuthenticatedUser } from "../_shared/security.ts";

const logger = createLogger("mcp-server");
const router = new DefaultModelRouter(buildRouterOverridesFromEnv(Deno.env.toObject()));

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  return await handleMcpWebRequest(
    req,
    async (incomingReq: Request) => {
      const authCheck = await requireAuthenticatedUser(incomingReq, corsHeaders, 45);
      if ("errorResponse" in authCheck) {
        return { errorResponse: authCheck.errorResponse };
      }

      const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
      const provider = apiKey ? new GeminiProvider({ apiKey, router, logger }) : null;
      const userPrefs = await loadUserOptimizationPrefs(authCheck.supabaseAdmin, authCheck.userId);

      return {
        context: {
          userId: authCheck.userId,
          authMode: "supabase_jwt",
          db: authCheck.supabaseAdmin,
          provider,
          router,
          logger,
          routingMode: userPrefs.routingMode,
          optimizationEnabled: userPrefs.optimizationEnabled,
        },
      };
    },
    {
      corsHeaders,
      enableJsonResponse: true,
      logger,
    }
  );
});
