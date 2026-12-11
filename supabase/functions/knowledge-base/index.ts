// supabase/functions/knowledge-base/index.ts
// Authenticated HTTP adapter for Phase 3 Adaptive Hybrid RAG: ingestion, document lifecycle, and hybrid search.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createLogger } from "../_shared/core/errors.ts";
import { GeminiProvider } from "../_shared/core/llm/geminiProvider.ts";
import { buildRouterOverridesFromEnv, DefaultModelRouter } from "../_shared/core/models.ts";
import { assembleGroundedContext } from "../_shared/core/rag/reranker.ts";
import type { RetrievalStrategy } from "../_shared/core/types.ts";
import { parsePlainObject, requireNonEmptyString } from "../_shared/core/validation.ts";
import {
  AdaptiveRetriever,
  deleteDocumentWorkflow,
  getDocumentDetailWorkflow,
  getKnowledgeGraphWorkflow,
  ingestDocumentWorkflow,
  listDocumentsWorkflow,
} from "../_shared/services/ragService.ts";
import {
  buildCorsHeaders,
  handleEdgeError,
  jsonResponse,
  MAX_INGEST_REQUEST_BYTES,
  readJsonObjectWithLimit,
  requireAuthenticatedUser,
} from "../_shared/security.ts";

const logger = createLogger("knowledge-base");
const router = new DefaultModelRouter(buildRouterOverridesFromEnv(Deno.env.toObject()));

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
    const parsedBody = await readJsonObjectWithLimit(req, corsHeaders, {
      maxBytes: MAX_INGEST_REQUEST_BYTES,
      allowEmpty: true,
    });
    if ("errorResponse" in parsedBody) {
      return parsedBody.errorResponse;
    }
    const body = parsedBody.data;
    const action = typeof body.action === "string" ? body.action.trim() : "list";
    const payload = parsePlainObject(body.payload);

    const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
    const provider = apiKey ? new GeminiProvider({ apiKey, router, logger }) : undefined;
    const deps = {
      db: authCheck.supabaseAdmin,
      userId: authCheck.userId,
      provider,
      logger,
    };

    switch (action) {
      case "ingest": {
        const res = await ingestDocumentWorkflow(deps, payload);
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }
      case "list": {
        const res = await listDocumentsWorkflow(deps, payload);
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }
      case "get": {
        const res = await getDocumentDetailWorkflow(deps, payload);
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }
      case "delete": {
        const res = await deleteDocumentWorkflow(deps, payload);
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }
      case "graph": {
        const res = await getKnowledgeGraphWorkflow(deps, payload);
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }
      case "search": {
        const query = requireNonEmptyString(payload.query, "search query", 500);
        const strategyHint =
          typeof payload.strategy === "string" && payload.strategy !== "auto"
            ? (payload.strategy as RetrievalStrategy)
            : undefined;
        const retriever = new AdaptiveRetriever({
          db: authCheck.supabaseAdmin,
          provider,
          logger,
          activeMilestone: typeof payload.activeMilestone === "string" ? payload.activeMilestone : undefined,
          blueprintTitle: typeof payload.blueprintTitle === "string" ? payload.blueprintTitle : undefined,
          enableLlmQueryRewrite: Boolean(provider),
        });
        const retrieval = await retriever.retrieve({
          userId: authCheck.userId,
          query,
          roadmapId: typeof payload.roadmapId === "string" ? payload.roadmapId : undefined,
          topK: typeof payload.topK === "number" ? payload.topK : 5,
          strategyHint,
        });
        const assembled = assembleGroundedContext(retrieval.chunks, { query });
        return jsonResponse(
          {
            ...retrieval,
            contextBlock: assembled.contextBlock,
            retrievedContextTokens: assembled.retrievedContextTokens,
          } as unknown as Record<string, unknown>,
          200,
          corsHeaders
        );
      }
      default:
        return jsonResponse({ error: `Unknown knowledge-base action: ${action}` }, 400, corsHeaders);
    }
  } catch (error) {
    return handleEdgeError(error, logger, "knowledge_base_error", corsHeaders, "Internal server error");
  }
});
