# API Reference, Environment Variables & Deployment Guide

This guide covers all configuration variables, database migrations, Supabase Edge Function endpoints, and production deployment steps on a `100% Free-Tier` stack.

---

## 1. Environment Variables

### Client / Vite Variables (`.env.local` — Safe for browser bundle)
Copy [`.env.example`](../.env.example) to `.env.local`:

| Variable | Required | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL` | Yes | Public Supabase project REST/Auth URL |
| `VITE_SUPABASE_ANON_KEY` | Yes | Public Supabase publishable / anon JWT key (RLS-restricted) |
| `VITE_VAPID_PUBLIC_KEY` | Optional | Public Web Push VAPID key for PWA push subscriptions |

> **Security Rule:** Never define `VITE_GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `VAPID_PRIVATE_KEY` in client `.env*` files or Vite environment variables.

### Server / Edge Secrets (Supabase Vault / CLI `supabase secrets set`)

| Secret / Variable | Required For | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | AI workflows | Google AI Studio Free Tier key (`GeminiProvider`) |
| `SUPABASE_URL` | Auto-injected | Edge-to-Postgres client URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Auto-injected | Server-side inserts into telemetry, evaluation & isolated `mcp_server_secrets` |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Web Push | Used strictly inside `send-push-notification` Edge Function |
| `VAPID_SUBJECT` | Optional | Contact URI (`mailto:...`) for VAPID claims |
| `ALLOWED_EXTRA_ORIGINS` | Optional | Comma-separated extra HTTPS origins appended to CORS allowlist |
| `ALLOW_LOCAL_MCP_HTTP` | Local dev only | Set `"true"` only in local test environments to permit `http://localhost` external MCP targets |

### Local MCP CLI Variables (`npm run mcp:stdio` / `npm run mcp:http`)

| Variable | Required | Purpose |
|---|---|---|
| `MILESTONE_USER_JWT` | For DB/user tools | Signed-in Supabase user access token so local CLI runs under RLS |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | For DB/user tools | Connects `mcp/localRuntime.mjs` to Supabase Postgres |
| `GEMINI_API_KEY` | For LLM tools | Optional local key for `summarize_content` and `chat_completion` |
| `MCP_HTTP_PORT` | Optional | Overrides default `8787` port for `npm run mcp:http` |

---

## 2. Chronological SQL Migrations (`supabase/migrations/`)

Run all 12 migrations in exact timestamp order via Supabase Dashboard SQL Editor or `npx supabase db push`:

1. [`20261120000000_init_schema.sql`](../supabase/migrations/20261120000000_init_schema.sql) — `profiles`, `user_stats`, `user_settings`, `roadmaps`, `milestones`, `deliverables`, `resources`, `chat_messages`, triggers & base RLS
2. [`20261120000001_grant_permissions.sql`](../supabase/migrations/20261120000001_grant_permissions.sql) — Legacy initial grants (later locked down in migration #10)
3. [`20261120000002_add_email_to_profiles.sql`](../supabase/migrations/20261120000002_add_email_to_profiles.sql) — Email sync on `profiles` & `handle_new_user()`
4. [`20261125000000_rich_blueprint_columns.sql`](../supabase/migrations/20261125000000_rich_blueprint_columns.sql) — Rich deliverable, quiz & week offset columns
5. [`20261126000000_push_notifications.sql`](../supabase/migrations/20261126000000_push_notifications.sql) — `push_subscriptions` & idempotent `notification_events`
6. [`20261211000000_token_optimization.sql`](../supabase/migrations/20261211000000_token_optimization.sql) — `token_usage_logs`, `conversation_memory`, `routing_mode` & `token_optimization_enabled`
7. [`20261211010000_adaptive_rag.sql`](../supabase/migrations/20261211010000_adaptive_rag.sql) — `pgvector`, `knowledge-files` bucket, `knowledge_documents`, `knowledge_chunks`, `retrieval_events`, `hybrid_search_chunks()`
8. [`20261211020000_graph_rag.sql`](../supabase/migrations/20261211020000_graph_rag.sql) — `knowledge_entities`, `knowledge_relationships`, `entity_chunk_mentions`, `traverse_knowledge_graph()`
9. [`20261211030000_mcp_client_agent.sql`](../supabase/migrations/20261211030000_mcp_client_agent.sql) — `mcp_server_connections`, service-role `mcp_server_secrets`, `agent_tool_executions`
10. [`20261211040000_observability_benchmarks.sql`](../supabase/migrations/20261211040000_observability_benchmarks.sql) — `token_usage_logs` status/retry columns & `evaluation_runs`
11. [`20261211050000_security_hardening.sql`](../supabase/migrations/20261211050000_security_hardening.sql) — Revokes legacy `anon`/`PUBLIC` privileges, locks `search_path`, enforces `WITH CHECK` policies
12. [`20261212000000_blueprint_studio.sql`](../supabase/migrations/20261212000000_blueprint_studio.sql) — `studio_blueprints`, `studio_milestones`, enrollment columns (`source_blueprint_id`, `source_studio_milestone_id`), and `get_public_blueprint(p_slug)` zero-PII public RPC

---

## 3. Supabase Edge Functions API Reference

All 10 Edge Functions require `Authorization: Bearer <SUPABASE_USER_JWT>`, enforce origin-allowlisted CORS, and enforce streaming body byte caps (`413` over limit):

| Function | Route | Supported Actions / Behavior | Max Body |
|---|---|---|---|
| `gemini-proxy` | `POST /functions/v1/gemini-proxy` | `generate_title`, `suggest_titles`, `generate_roadmap`, `chat`, `micro_quiz`, `estimate_duration`, `estimate_pathway_duration`, `compile_pathway`, `rebalance` | `256 KB` |
| `chat-mentor` | `POST /functions/v1/chat-mentor` | SSE streaming AI Mentor with RAG grounding, controlled agent tool loop (`agentMode`, `confirmedToolCall`), `telemetry` & `done` events | `256 KB` |
| `estimate-duration` | `POST /functions/v1/estimate-duration` | Dedicated goal duration estimator (returns `recommended_months`, `reasoning`, `usage`) | `256 KB` |
| `generate-roadmap` | `POST /functions/v1/generate-roadmap` | Legacy backward-compatible roadmap generator entrypoint | `256 KB` |
| `knowledge-base` | `POST /functions/v1/knowledge-base` | `ingest`, `list`, `get`, `delete`, `graph`, `search` (Adaptive Hybrid RAG + GraphRAG) | `1 MB` |
| `token-analytics` | `POST /functions/v1/token-analytics` | `summary`, `observability` (LLM + Retrieval + Agent bundles), `benchmark`, `evaluate` | `256 KB` |
| `mcp-server` | `POST /functions/v1/mcp-server` | Official `@modelcontextprotocol/sdk` Streamable HTTP JSON-RPC server (`tools/*`, `resources/*`, `prompts/*`) | `256 KB` |
| `mcp-client` | `POST /functions/v1/mcp-client` | `list`, `register`, `discover`, `update`, `delete` external HTTPS MCP servers & tool execution audit logs | `256 KB` |
| `studio-ai` | `POST /functions/v1/studio-ai` | `generate_blueprint`, `regenerate_milestone`, `rebalance_learner_blueprint` with live SSRF-safe URL verification | `256 KB` |
| `send-push-notification` | `POST /functions/v1/send-push-notification` | Idempotent milestone/streak/badge Web Push dispatcher + test push | `256 KB` |

See `/docs` inside the live app for interactive cURL copy snippets and live Edge health probes.

---

## 4. Production Deployment Checklist

```bash
# 1. Verify code quality, types, tests, evaluation suite, and PWA build
npm run lint
npm run typecheck
npm test
npm run evaluate
npm run build

# 2. Apply Supabase migrations (Dashboard SQL Editor or CLI)
npx supabase db push

# 3. Deploy Edge Functions & Secrets
npx supabase secrets set GEMINI_API_KEY=your-gemini-api-key
npx supabase functions deploy gemini-proxy chat-mentor estimate-duration generate-roadmap knowledge-base token-analytics mcp-server mcp-client studio-ai send-push-notification --import-map supabase/functions/deno.json --no-verify-jwt
```

Frontend deploys automatically from GitHub `main` on Vercel Hobby using [`vercel.json`](../vercel.json) SPA rewrites and security headers.
