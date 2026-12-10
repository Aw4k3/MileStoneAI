# Milestone AI — MCP Server Guide

Milestone AI exposes its core capabilities—adaptive hybrid + GraphRAG retrieval, document inspection, token-optimized grounded chat, deterministic text/graph analysis, and usage telemetry—through an official **Model Context Protocol (MCP)** server powered by `@modelcontextprotocol/sdk` (MIT) and `zod` (MIT).

Both transports share the exact same runtime-agnostic server definition in [`supabase/functions/_shared/mcp/serverFactory.ts`](../supabase/functions/_shared/mcp/serverFactory.ts):

1. **Streamable HTTP Transport (Remote & Local HTTP):**
   - **Supabase Edge Function:** `POST /functions/v1/mcp-server` (`supabase/functions/mcp-server/index.ts`) — stateless JSON-RPC responses with Supabase JWT authentication, RLS tenant isolation, 256 KB body caps, and per-user sliding-window rate limits.
   - **Local Node 24 HTTP Server:** `npm run mcp:http` (`mcp/http.mjs`) — exposes `http://127.0.0.1:8787/mcp` with stateful `Mcp-Session-Id` tracking and origin-restricted CORS.
2. **Local `stdio` CLI Transport (Desktop IDEs & Agents):**
   - **Entrypoint:** `npm run mcp:stdio` (`mcp/stdio.mjs`) — runs natively on Node 24 over standard input/output while routing structured JSON logs strictly to `stderr`.

---

## Exposed MCP Primitives

### Tools (`9`)

| Tool Name | Auth / Dependencies | Purpose & Structured Output |
|---|---|---|
| `get_available_capabilities` | Safe offline | Returns server metadata, supported RAG/GraphRAG strategies, active model list, and runtime status booleans (`llmConfigured`, `databaseConnected`) with zero secrets. |
| `get_model_information` | Safe offline | Lists active Gemini free-tier models (`tier`, context window, output limit, JSON/streaming support, and routing policies); optionally includes `retiredModels`. |
| `analyze_text` | Safe offline | Deterministic token count (`estimateTextTokens`), recommended chunking strategy (`selectChunkingStrategy`), chunk preview, GraphRAG entity/relationship extraction (`extractDocumentGraph`), and optional query routing preview. |
| `get_token_usage` | Authenticated user (`+DB`) | Aggregates the signed-in user's `token_usage_logs` window (`1..365` days), savings percent, and optional reproducible baseline benchmark (`includeBenchmark: true`). |
| `search_documents` | Authenticated user + DB | Lists user-owned `knowledge_documents`, filtered optionally by `roadmapId` and title/source substring. |
| `retrieve_document` | Authenticated user + DB | Returns document metadata and ordered chunks strictly for a document owned by the signed-in user (`user_id` enforced). |
| `query_knowledge_base` | Authenticated user + DB | Executes `AdaptiveRetriever` (`auto`, `lexical`, `dense_vector`, `hybrid`, `graph`, or `direct`), MMR reranking, citation assembly, and GraphRAG `graphPaths`. |
| `summarize_content` | LLM (`GEMINI_API_KEY`) | Runs Eco-tier `summarization` completion over untrusted-tagged input and records usage in `token_usage_logs`. |
| `chat_completion` | Authenticated user + LLM | Executes `mentorChatWorkflow` with token optimization, rolling memory, Adaptive/GraphRAG retrieval grounding, and usage telemetry. |

### Resources (`7`)

- `milestone://config/capabilities` — Non-secret server capability flags and transport status.
- `milestone://models/catalog` — Full active + retired model catalog and task routing policies.
- `milestone://usage/summary` — User-scoped 30-day token usage summary + baseline benchmark suite report.
- `milestone://knowledge/documents` — User-scoped list of indexed documents.
- `milestone://knowledge/graph` — User-scoped canonical Knowledge Graph entities and relationships.
- `milestone://roadmaps` — Authenticated user's active/completed learning blueprints (`id`, `title`, `difficulty`, `duration_months`, `pacing`, `status`).
- `milestone://knowledge/document/{documentId}` — Dynamic `ResourceTemplate` with `list` discovery and `documentId` completion for reading a single owned document + chunks.

### Prompts (`4`)

- `analyze_document` (`title`, `text`, optional `focus`)
- `research_assistant` (`topic`, optional `roadmapId`)
- `summarize_material` (`content`, optional `audience`, optional `maxBullets`)
- `knowledge_base_qa` (`question`, optional `roadmapId`)

---

## Connecting External MCP Clients

### Option A: Local `stdio` (Claude Desktop, Cursor, Antigravity Desktop)

Requires **Node.js `>= 22.18`** (tested on Node `v24.22.0`).

```json
{
  "mcpServers": {
    "milestone-ai": {
      "command": "node",
      "args": ["mcp/stdio.mjs"],
      "cwd": "D:/MilestoneAI",
      "env": {
        "SUPABASE_URL": "https://your-project-ref.supabase.co",
        "SUPABASE_ANON_KEY": "your-supabase-anon-key",
        "MILESTONE_USER_JWT": "<YOUR_SUPABASE_USER_ACCESS_TOKEN>",
        "GEMINI_API_KEY": "<OPTIONAL_FREE_GEMINI_KEY_FOR_LLM_TOOLS>"
      }
    }
  }
}
```

> Without `SUPABASE_URL` / `MILESTONE_USER_JWT` / `GEMINI_API_KEY`, deterministic tools (`get_available_capabilities`, `get_model_information`, `analyze_text`), public catalog resources, and all 4 workflow prompts remain usable offline. User-scoped DB and LLM tools cleanly return structured `AUTH_ERROR` / `CONFIGURATION_ERROR` results instead of failing ambiguously.

### Option B: Remote Streamable HTTP (Supabase Edge Function)

Deploy once with Supabase CLI:

```bash
npx supabase functions deploy mcp-server
```

Connect from any Streamable HTTP MCP client:

```json
{
  "mcpServers": {
    "milestone-ai-remote": {
      "url": "https://<project-ref>.supabase.co/functions/v1/mcp-server",
      "headers": {
        "Authorization": "Bearer <YOUR_SUPABASE_USER_ACCESS_TOKEN>"
      }
    }
  }
}
```

### Option C: Local Streamable HTTP Server (`npm run mcp:http`)

Start a local stateful Streamable HTTP endpoint at `http://127.0.0.1:8787/mcp`:

```bash
npm run mcp:http
```

Health check: `GET http://127.0.0.1:8787/health`.

---

## Security Boundaries

- **JWT & Tenant Isolation:** Remote Edge requests verify `Authorization: Bearer <user-jwt>` via `supabaseAdmin.auth.getUser(token)` (rejecting `anon` and `sb_publishable_*` keys with HTTP `401`). All queries filter explicitly by `.eq('user_id', userId)` under Postgres RLS.
- **No Secret Leakage:** `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and user JWTs are scrubbed by `createLogger()` prior to stderr/console output and never exposed by any resource or tool.
- **Input Validation & Rate Limits:** All tool inputs are validated with Zod (`4.x`) schemas; Streamable HTTP requests enforce a `256 KB` maximum body size (`413`) and a per-user sliding-window limit (`429` with `Retry-After`).
- **Verification:** External `@modelcontextprotocol/sdk/client` tests verify live discovery, tool execution, cross-tenant denial, session hijack protection (`403`), rate limiting (`429`), and subprocess `stdio` communication in [`tests/mcp/mcpServer.test.ts`](../tests/mcp/mcpServer.test.ts) and [`tests/mcp/mcpStdioE2E.test.ts`](../tests/mcp/mcpStdioE2E.test.ts).
