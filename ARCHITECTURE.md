# Milestone AI — System Architecture

> Current Stage: **Phase 5 — Official MCP Server (Streamable HTTP + stdio CLI) Complete** (`100% Free & Open-Source Infrastructure`)

## Architectural Overview

Milestone AI separates browser UI state, transport/auth wrappers, MCP server adapters, domain AI workflows, adaptive hybrid + graph retrieval (`pgvector` + FTS + Postgres recursive graph traversal), token optimization, and runtime-agnostic core interfaces while remaining deployable on 100% free-tier infrastructure (Vercel Hobby, Supabase Free Tier, Google Gemini AI Studio Free Tier, and GitHub Actions public repo CI).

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
│   Pages & Hooks (/knowledge Graph, /analytics, /settings│ MCP snippets) │
│   Adapters: constants.js, gemini.js, tokenTelemetry.js  │               │
└───────────────┬─────────────────────────────────────────▼───────────────┘
                │ Supabase Auth JWT / RLS                 │ HTTPS / SSE (JWT)
                ▼                                         ▼
┌──────────────────────────────┐      ┌───────────────────────────────────┐
│  Supabase Postgres 17 (RLS)  │      │   Supabase Edge Functions (Deno)  │
│  • profiles, user_stats      │      │   Thin HTTP / CORS / Auth Layer:  │
│  • user_settings (+routing)  │      │   • mcp-server (Streamable HTTP)  │
│  • roadmaps, milestones      │      │   • gemini-proxy                  │
│  • deliverables, resources   │      │   • chat-mentor (GraphRAG + SSE)  │
│  • chat_messages             │      │   • knowledge-base (Ingest/Graph) │
│  • push/notification tables  │      │   • token-analytics               │
│  • token_usage_logs          │      │   • estimate-duration / roadmap   │
│  • conversation_memory       │      │   • send-push-notification        │
│  • knowledge_documents/chunks│      └─────────────────┬─────────────────┘
│  • knowledge_entities / rels │                        │
│  • entity_chunk_mentions     │                        ▼
│  • retrieval_events          │  ┌───────────────────────────────────────┐
└──────────────────────────────┘  │ Shared Services (_shared/services/)   │
                                  │ • aiWorkflows.ts (GraphRAG+Token+SSE) │
                                  │ • ragService.ts (Ingest + Retriever)  │
                                  │ • usageLedger.ts (Logs & Memory)      │
                                  └─────────────────────┬─────────────────┘
                                                        │
                                                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│         Runtime-Agnostic Core (supabase/functions/_shared/core/)        │
│   • types.ts           — LLMProvider, ModelRouter, TokenManager,        │
│                          ToolExecutor (MCP-ready), Retriever (GraphRAG) │
│   • models.ts          — Catalog, complexity classifier & routing modes │
│   • contextOptimizer.ts— AdaptiveTokenManager (dedup, window, chunks)   │
│   • promptTemplates.ts — Prefix-first templates + baseline reference    │
│   • rag/ingestion.ts   — Normalization, SHA-256 hash & metadata extract │
│   • rag/chunking.ts    — Fixed, Recursive, Structure-Aware & Semantic   │
│   • rag/graphExtractor — Entity, typed relation & chunk mention builder │
│   • rag/graphRetriever — Multi-hop bidirectional BFS + seed matching    │
│   • rag/queryRouter.ts — Intent classification (direct/lex/vec/graph)   │
│   • rag/reranker.ts    — BM25-like + Cosine + Graph MMR + Citations     │
│   • tokenEstimator.ts / benchmark.ts / errors.ts / validation.ts        │
│   • llm/geminiProvider.ts (Chat + 768d EmbedBatch) & mockProvider.ts    │
└───────────────────────────────────────┬─────────────────────────────────┘
                                        │ REST / SSE + embedContent
                                        ▼
                       Google Gemini v1beta API (Free Tier)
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

## Core Interfaces Ready for Subsequent Phases

Defined cleanly in `supabase/functions/_shared/core/types.ts` with zero premature database tables or UI chrome:

- **`LLMProvider` & `ModelRouter`:** Decouples task execution from Google Gemini (`GeminiProvider`) so tests and benchmarks run offline via `MockLLMProvider`, and future tasks (`summarization`, `query_classification`, `embedding`) route to the lightest viable free-tier model.
- **`TokenManager` (`AdaptiveTokenManager` & `BaselineTokenManager`):** Parses Gemini `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`, `thoughtsTokenCount`) with explicit `'provider' | 'estimated'` source attribution. Implemented full Phase 2 optimization: message deduplication, constraint/fact extraction into rolling `conversation_memory`, complexity-scaled sliding-window selection, older-turn compression, prefix-first templates, chunk overlap deduplication, and Supabase Postgres `token_usage_logs` persistence.
- **`ModelRouter` (`DefaultModelRouter` + `classifyQueryComplexity`):** Supports configurable user routing profiles (`auto`, `eco`, `balanced`, `pro`), routes simple queries to `gemini-3.5-flash-lite`, scales `mentor_chat` `maxOutputTokens` by complexity, and skips retired `2.0`/`2.5`/`text-embedding-004` endpoints.
- **`ToolExecutor`:** Models trust tiers (`internal_read`, `internal_compute`, `external_mcp_read`, `external_mcp_mutating`), schema validation, confirmation gates, and untrusted output marking for Phases 5–6 (MCP server/client & agent loop).
- **`Retriever` (`AdaptiveRetriever` & `core/rag/*`):** Implements Phase 3 Adaptive Hybrid RAG + Phase 4 Graph-Enhanced Retrieval: 4 configurable chunking strategies, SHA-256 versioning, Postgres `pgvector` (`768`-dim `gemini-embedding-001`) + `tsvector` GIN hybrid RRF, entity & typed relationship indexing (`knowledge_entities`, `knowledge_relationships`, `entity_chunk_mentions`), bounded multi-hop recursive CTE traversal (`traverse_knowledge_graph()` / `traverseGraphInMemory()`), MMR reranking, confidence fallback, and `<knowledge_graph_paths>` + `[1]` citation grounding.

---

## Security & Free-Tier Guardrails

1. **Zero Client Secret Exposure:** `GEMINI_API_KEY` exists solely in Supabase Edge Function secrets; client bundles carry only public Supabase URL/publishable key and public VAPID key.
2. **Origin-Scoped CORS + Auth:** Edge Functions enforce allowlisted origins and Supabase JWT verification (`requireAuthenticatedUser`), paired with per-user sliding-window rate limits.
3. **Log Redaction:** `createLogger()` automatically scrubs Bearer JWTs, `AIza...` Gemini keys, `?key=` query strings, and sensitive keys (`authorization`, `apiKey`, `token`, `secret`, `password`) prior to serialization.
4. **100% Free-Tier Constraints:**
   - **Google Gemini Free Tier:** Subject to per-model RPM/RPD quotas; failover chain cascades automatically across Flash / Flash-Lite / Pro tiers and `MockLLMProvider` handles offline tests.
   - **Supabase Free Tier:** Relational Postgres 17 + RLS + Edge Functions + Storage (`50MiB` upload cap config) require no credit card or paid S3 Vector Buckets.
   - **Tooling & CI:** `vitest` (MIT), `typescript` (Apache-2.0), `oxlint` (MIT), and GitHub Actions (free on public repositories).
