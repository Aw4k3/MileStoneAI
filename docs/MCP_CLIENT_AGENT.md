# Milestone AI — MCP Client & Controlled Agent Guide

Milestone AI acts as both an **MCP Server** ([docs/MCP_SERVER.md](MCP_SERVER.md)) and an **MCP Client + Controlled Agent Platform** powered by `@modelcontextprotocol/sdk` (MIT) and `@cfworker/json-schema` (MIT).

---

## Architecture Overview

1. **SSRF-Safe External MCP Client (`_shared/core/agent/security.ts`, `_shared/mcp/clientService.ts`):**
   - Connects over `StreamableHTTPClientTransport` (`@modelcontextprotocol/sdk/client/streamableHttp.js`) with `CfWorkerJsonSchemaValidator` (zero `eval` CSP risk on Deno v2 Edge).
   - **SSRF Protection (`validateExternalMcpUrl`):** Rejects non-HTTPS schemes (`http://`), embedded URL credentials, `.local` / `.internal` hostnames, loopback/private IPv4 CIDRs (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, numeric/hex IP obfuscations), and loopback/ULA/link-local IPv6 (`::1`, `fc00::/7`, `fe80::/10`, `::ffff:`) on every request + enforces `redirectPolicy: 'same-origin'`.
   - **Credential Isolation:** External Bearer / API tokens are saved exclusively in `public.mcp_server_secrets` (`REVOKE ALL FROM anon, authenticated, PUBLIC`) and read only inside trusted Supabase Edge Functions (`mcp-client`, `chat-mentor`, `gemini-proxy`).
   - **Dynamic Discovery (`discoverExternalMcpTools`):** Negotiates capabilities (`tools/list`), sanitizes tool descriptions against embedded prompt-injection directives, validates schemas, and records `readOnlyHint` / `destructiveHint` hints.

2. **Unified Tool Registry (`_shared/core/agent/toolRegistry.ts`, `_shared/services/agentToolsService.ts`):**
   - **6 Verified Internal Tools:**
     - `analyze_study_pacing` (`internal_compute`): Calculates weekly deliverables & hour budgets over active roadmap context.
     - `search_knowledge_base` (`internal_read`): Adaptive Hybrid RAG + GraphRAG search via `AdaptiveRetriever`.
     - `list_user_documents` (`internal_read`): Lists owned indexed Knowledge Base documents.
     - `retrieve_document_chunks` (`internal_read`): Fetches full document sections and ordered chunks.
     - `inspect_knowledge_graph` (`internal_read`): Queries canonical entities and typed relationships.
     - `get_token_usage_summary` (`internal_read`): Aggregates `token_usage_logs` consumption & savings.
   - **External MCP Tools:** Registered dynamically per enabled server under qualified Gemini-safe names (`mcp_<serverSlug>__<toolName>`), validated before execution using `@cfworker/json-schema` `Validator`.
   - **Permission & Trust Policies:**
     - `ask_every_time` *(default)*: Pauses with `confirmation_required` (`PendingToolConfirmation`) before any external MCP tool executes; requires explicit **Approve & Run Tool** in Chat UI.
     - `trusted_read_only`: Auto-executes external tools annotated `readOnlyHint: true` (and not `destructiveHint`), while pausing for confirmation on mutating/unannotated tools.
     - `trusted_all`: Permits all enabled tools on that user-approved server within loop & timeout limits.
     - `disabled`: Blocks all tools from that server.

3. **Controlled Agent Orchestrator (`_shared/core/agent/agentOrchestrator.ts`):**
   - **Zero-Waste Intent Gate (`shouldInvokeAgentLoop`):** Casual greetings and ordinary single-turn questions bypass tool selection cleanly (`0` extra LLM calls, `0` tool tokens).
   - **Native Gemini Function Calling (`geminiProvider.ts`):** Sanitizes arbitrary JSON Schemas (`sanitizeSchemaForGemini`) for Gemini `functionDeclarations`, handles `functionCall` / `functionResponse` turns, and supports offline `MockLLMProvider` tests.
   - **Safeguards:** Bounded iterations (`maxIterations = 4`, cap `6`), bounded tool calls (`maxToolCalls = 6`, cap `8`), duplicate `(tool, args)` loop blocker, `10s` per-tool timeout (`1` automatic retry on idempotent read-only tools only), `18s` wall-clock cap, and `<tool_output untrusted_data="true">` injection fences.
   - **Observability:** Accounts `toolTokens` into `token_usage_logs` and writes every trace step (`status`, `latency_ms`, sanitized args/output summary) into `public.agent_tool_executions`.

---

## Managing External MCP Servers (`/settings` & `/functions/v1/mcp-client`)

Authenticated users manage external Streamable HTTP servers in **Settings → External MCP servers (Agent client)** or via Edge actions:
- `list`: Returns owned connections (without secrets) and recent `agent_tool_executions`.
- `register`: Validates URL against SSRF rules, isolates token in `mcp_server_secrets`, and runs initial `tools/list` discovery.
- `discover`: Re-connects to refresh `discovered_tools` and status.
- `update`: Updates `enabled`, `trustMode`, per-tool `toggleToolName`/`toolEnabled`, or token rotation.
- `delete`: Removes connection and cascades secret deletion.

Deploy Edge Function once:

```bash
npx supabase functions deploy mcp-client
```
