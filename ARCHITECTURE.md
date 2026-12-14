# Milestone AI — System Architecture

> Current Stage: **Phase 8 — Security Hardening & Production Readiness Complete** (`100% Free & Open-Source Infrastructure`)

> See [docs/PLATFORM_ARCHITECTURE.md](docs/PLATFORM_ARCHITECTURE.md) for the complete 24-table ER diagram, React route map, and Edge Function breakdown, and [docs/FUTURE_ARCHITECTURE_ROADMAP.md](docs/FUTURE_ARCHITECTURE_ROADMAP.md) for planned V2 specifications (`[Planned]`).

## Architectural Overview

Milestone AI separates browser UI state, transport/auth wrappers, bidirectional MCP interoperability (server & external client), controlled agentic tool orchestration, adaptive hybrid + graph retrieval (`pgvector` + FTS + Postgres recursive graph traversal), token optimization, and runtime-agnostic core interfaces while remaining deployable on 100% free-tier infrastructure (Vercel Hobby, Supabase Free Tier, Google Gemini AI Studio Free Tier, and GitHub Actions public repo CI).

```
┌─────────────────────────────────────────────────────────────────────────┐
│             External MCP Clients (Claude, Cursor, IDEs, Agents)         │
│       Streamable HTTP (/functions/v1/mcp-server · localhost:8787)       │
│       or Local stdio Subprocess (npm run mcp:stdio -> mcp/stdio.mjs)    │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ Official @modelcontextprotocol/sdk (MIT)
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│           Milestone AI MCP Server (_shared/mcp/serverFactory.ts)        │
│   9 Verified Tools · 7 Tenant-Safe Resources · 4 Workflow Prompts       │
│   CfWorkerJsonSchemaValidator · Zod Schemas · SlidingWindowRateLimiter  │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ Reuses Domain Workflows                 │
                ▼                                         │
┌─────────────────────────────────────────────────────────┼───────────────┐
│                    React 19 + Vite 8 PWA Frontend       │               │
│   Pages & Hooks (/knowledge Graph, /analytics, /settings│ MCP Client/   │
│   Server Manager, /chat Agent Traces & Tool Confirm)    │               │
└───────────────┬─────────────────────────────────────────▼───────────────┘
                │ Supabase Auth JWT / RLS                 │ HTTPS / SSE (JWT)
                ▼                                         ▼
┌──────────────────────────────┐      ┌───────────────────────────────────┐
│  Supabase Postgres 17 (RLS)  │      │   Supabase Edge Functions (Deno)  │
│  • profiles, user_stats      │      │   Thin HTTP / CORS / Auth Layer:  │
│  • user_settings (+routing)  │      │   • mcp-server (Streamable HTTP)  │
│  • roadmaps, milestones      │      │   • mcp-client (External MCP CRUD)│
│  • deliverables, resources   │      │   • chat-mentor (Agent+RAG+SSE)   │
│  • chat_messages             │      │   • gemini-proxy                  │
│  • push/notification tables  │      │   • knowledge-base (Ingest/Graph) │
│  • token_usage_logs          │      │   • token-analytics               │
│  • conversation_memory       │      │   • estimate-duration / roadmap   │
│  • knowledge_documents/chunks│      │   • send-push-notification        │
│  • knowledge_entities / rels │      └─────────────────┬─────────────────┘
│  • entity_chunk_mentions     │                        │
│  • mcp_server_connections    │                        ▼
│  • mcp_server_secrets (svc)  │  ┌───────────────────────────────────────┐
│  • agent_tool_executions     │  │ Shared Services (_shared/services/)   │
│  • evaluation_runs           │  │ • aiWorkflows.ts (Agent+GraphRAG+SSE) │
└──────────────────────────────┘  │ • agentToolsService.ts (6 Internal +  │
                                  │   External MCP Tool Wiring)           │
                                  │ • observabilityService.ts (Metrics)   │
                                  │ • ragService.ts / usageLedger.ts      │
                                  └─────────────────────┬─────────────────┘
                                                        │
                                                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│         Runtime-Agnostic Core (supabase/functions/_shared/core/)        │
│   • types.ts           — LLMProvider (+tools), ModelRouter, Agent/MCP   │
│   • agent/             — UnifiedToolRegistry, runControlledAgentLoop,   │
│                          SSRF Guard, CfWorker Validator, Prompt Fence   │
│   • evaluation/        — Recall@K/MRR/nDCG, Citation/Faithfulness,      │
│                          Offline Dataset & Baseline-vs-Adaptive Runner  │
│   • models.ts          — Catalog, complexity classifier & routing modes │
│   • contextOptimizer.ts— AdaptiveTokenManager (dedup, window, chunks)   │
│   • promptTemplates.ts — Prefix-first templates + baseline reference    │
│   • rag/*              — Ingestion, 4 Chunkers, QueryRouter, GraphRAG   │
│   • tokenEstimator.ts / benchmark.ts / errors.ts / validation.ts        │
│   • llm/geminiProvider.ts (Chat + Tools + EmbedBatch) & mockProvider.ts │
└───────────────────┬────────────────────────────────────┬────────────────┘
                    │ REST / SSE + functionDeclarations  │ Streamable HTTP
                    ▼                                    ▼ (SSRF-guarded)
       Google Gemini v1beta API (Free Tier)      External HTTPS MCP Servers
```

---

## Layer Boundaries

| Layer | Location | Responsibilities | Forbidden Coupling |
|---|---|---|---|
| **UI & Client Adapters** | `src/pages/`, `src/hooks/`, `src/lib/` | React rendering, optimistic/local cache, Supabase client queries, Edge HTTP calls | Direct Gemini API keys or duplicated routing/pacing math |
| **HTTP Edge Adapters** | `supabase/functions/*/index.ts` | CORS origin checks, JWT auth + sliding rate limits (`_shared/security.ts`), HTTP request parsing | Embedded prompts, fetch retry loops, hardcoded model arrays |
| **Domain Workflows** | `supabase/functions/_shared/services/` | Prompt construction, schema normalization, turn merging, SSE framing | `Deno.*` globals or raw `fetch` against upstream LLM URLs |
| **Core Primitives** | `supabase/functions/_shared/core/` | Strict interfaces (`types.ts`), model catalog/router (`models.ts`), validators (`validation.ts`), redacted logging (`errors.ts`), token parsing (`tokenEstimator.ts`), provider adapters (`llm/*`) | Runtime-specific imports (`node:*`, `https://deno.land/*`, browser `window`) |

---

## Core Interfaces & Subsystems

Defined cleanly in `supabase/functions/_shared/core/types.ts` with strong contracts across Edge, Node CLI, Browser, and Vitest:

- **`LLMProvider` & `ModelRouter`:** Decouples task execution from Google Gemini (`GeminiProvider` with REST/SSE, `embedBatch`, and native OpenAPI-sanitized `functionDeclarations` tool calling) so tests and benchmarks run offline via `MockLLMProvider`.
- **`TokenManager` (`AdaptiveTokenManager` & `BaselineTokenManager`):** Parses Gemini `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`, `thoughtsTokenCount`) with explicit `'provider' | 'estimated'` source attribution. Implements Phase 2 optimization and tracks agent `tool_tokens` inside Postgres `token_usage_logs`.
- **`ModelRouter` (`DefaultModelRouter` + `classifyQueryComplexity`):** Supports configurable user routing profiles (`auto`, `eco`, `balanced`, `pro`), routes simple queries to `gemini-3.5-flash-lite`, scales `mentor_chat` `maxOutputTokens` by complexity, and skips retired `2.0`/`2.5`/`text-embedding-004` endpoints.
- **`ToolExecutor` (`UnifiedToolRegistry` + `runControlledAgentLoop` + `clientService`):** Implements Phase 5 MCP Server and Phase 6 External MCP Client (`@modelcontextprotocol/sdk` Streamable HTTP with SSRF guards, isolated `mcp_server_secrets`, `CfWorkerJsonSchemaValidator` argument checks, `ask_every_time` / `trusted_read_only` / `trusted_all` policies, loop/timeout bounds, and `agent_tool_executions` audit logs).
- **`Retriever` (`AdaptiveRetriever` & `core/rag/*`):** Implements Phase 3 Adaptive Hybrid RAG + Phase 4 Graph-Enhanced Retrieval: 4 configurable chunking strategies, SHA-256 versioning, Postgres `pgvector` (`768`-dim `gemini-embedding-001`) + `tsvector` GIN hybrid RRF, entity & typed relationship indexing (`knowledge_entities`, `knowledge_relationships`, `entity_chunk_mentions`), bounded multi-hop recursive CTE traversal (`traverse_knowledge_graph()` / `traverseGraphInMemory()`), MMR reranking, confidence fallback, and `<knowledge_graph_paths>` + `[1]` citation grounding.
- **Blueprint Studio (`studioWorkflows.ts`, `studio-ai`, `useBlueprintStudio`, `usePublicBlueprint`, `brandedQr.js`):** Separates creator master curriculums (`studio_blueprints`, `studio_milestones` owned under creator RLS) from independent per-learner enrollments (`roadmaps.source_blueprint_id`, `milestones.source_studio_milestone_id`) so public visitors can inspect published blueprints without login via the `SECURITY DEFINER` `get_public_blueprint(p_slug)` RPC (zero `anon` table grants, zero creator PII exposed), while authenticated learners get isolated progress, AI Mentor chats, and AI Rebalancing plus live HTTP resource verification (`verifyAndFilterStudioResources`) and EC-H `1024px` official-logo PNG QR codes (`brandedQr.js`).

---

## Security & Free-Tier Guardrails

1. **Zero Client Secret Exposure:** `GEMINI_API_KEY` exists solely in Supabase Edge Function secrets; client bundles carry only public Supabase URL/publishable key and public VAPID key.
2. **Origin-Scoped CORS, Caps & Auth:** Edge Functions enforce allowlisted origins, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, streaming byte-capped `readJsonObjectWithLimit()` (`413` over `256 KB` / `1 MB` ingest), Supabase JWT verification (`requireAuthenticatedUser`), and per-user sliding-window rate limits (`429` + `Retry-After`).
3. **Database Least Privilege (`20261211050000_security_hardening.sql`):** Revokes legacy `anon` and `PUBLIC` privileges on schema `public`, enforces explicit `WITH CHECK` ownership policies, locks RPC `search_path`, and isolates `mcp_server_secrets` to `service_role`.
4. **Log & Error Redaction:** `createLogger()` and `handleEdgeError()` automatically scrub Bearer JWTs, `AIza...` Gemini keys, `?key=` query strings, and sensitive fields prior to serialization or HTTP error delivery.
5. **100% Free-Tier Constraints:**
   - **Google Gemini Free Tier:** Subject to per-model RPM/RPD quotas; failover chain cascades automatically across Flash / Flash-Lite / Pro tiers and `MockLLMProvider` handles offline tests.
   - **Supabase Free Tier:** Relational Postgres 17 + RLS + Edge Functions + Storage (`50MiB` upload cap config) require no credit card or paid S3 Vector Buckets.
   - **Tooling & CI:** `vitest` (MIT), `typescript` (Apache-2.0), `oxlint` (MIT), and GitHub Actions (free on public repositories).
