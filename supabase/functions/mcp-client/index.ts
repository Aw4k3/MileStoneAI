// supabase/functions/mcp-client/index.ts
// Authenticated Edge Function managing user external MCP server connections, dynamic tool discovery, trust policies & traces.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createLogger } from "../_shared/core/errors.ts";
import { parsePlainObject, requireNonEmptyString } from "../_shared/core/validation.ts";
import {
  deleteUserMcpServer,
  discoverAndSaveMcpServer,
  listUserAgentExecutions,
  listUserMcpServers,
  registerUserMcpServer,
  updateUserMcpServerSettings,
} from "../_shared/mcp/clientService.ts";
import {
  buildCorsHeaders,
  handleEdgeError,
  jsonResponse,
  readJsonObjectWithLimit,
  requireAuthenticatedUser,
} from "../_shared/security.ts";

const logger = createLogger("mcp-client");
const allowLocalHttp = Deno.env.get("ALLOW_LOCAL_MCP_HTTP") === "true";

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
    const action = typeof body.action === "string" ? body.action.trim() : "list";
    const payload = parsePlainObject(body.payload);

    switch (action) {
      case "list": {
        const [servers, executions] = await Promise.all([
          listUserMcpServers(authCheck.supabaseAdmin, authCheck.userId),
          listUserAgentExecutions(authCheck.supabaseAdmin, authCheck.userId, 25),
        ]);
        return jsonResponse({ servers, executions }, 200, corsHeaders);
      }

      case "register": {
        const res = await registerUserMcpServer(
          authCheck.supabaseAdmin,
          authCheck.userId,
          payload,
          { allowLocalHttp, logger }
        );
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }

      case "discover": {
        const serverId = requireNonEmptyString(payload.serverId ?? payload.id, "serverId", 80);
        const res = await discoverAndSaveMcpServer(
          authCheck.supabaseAdmin,
          authCheck.userId,
          serverId,
          { allowLocalHttp, logger }
        );
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }

      case "update": {
        const serverId = requireNonEmptyString(payload.serverId ?? payload.id, "serverId", 80);
        const server = await updateUserMcpServerSettings(
          authCheck.supabaseAdmin,
          authCheck.userId,
          serverId,
          payload
        );
        return jsonResponse({ server }, 200, corsHeaders);
      }

      case "delete": {
        const serverId = requireNonEmptyString(payload.serverId ?? payload.id, "serverId", 80);
        const res = await deleteUserMcpServer(
          authCheck.supabaseAdmin,
          authCheck.userId,
          serverId
        );
        return jsonResponse(res as unknown as Record<string, unknown>, 200, corsHeaders);
      }

      default:
        return jsonResponse({ error: `Unknown mcp-client action: ${action}` }, 400, corsHeaders);
    }
  } catch (error) {
    return handleEdgeError(
      error,
      logger,
      "mcp_client_error",
      corsHeaders,
      "Unable to process MCP client request right now."
    );
  }
});
