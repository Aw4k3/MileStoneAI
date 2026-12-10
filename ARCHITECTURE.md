# Milestone AI — System Architecture

> Current Stage: **Phase 3 — Adaptive Hybrid RAG Complete** (`100% Free & Open-Source Infrastructure`)

## Architectural Overview

Milestone AI separates browser UI state, transport/auth wrappers, domain AI workflows, adaptive retrieval (`pgvector` + FTS), token optimization, and runtime-agnostic core interfaces while remaining deployable on 100% free-tier infrastructure (Vercel Hobby, Supabase Free Tier, Google Gemini AI Studio Free Tier, and GitHub Actions public repo CI).

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    React 19 + Vite 8 PWA Frontend                       │
│   Pages & Hooks (src/pages/*, /knowledge KB Studio, /analytics)         │
│   Adapters: constants.js, gemini.js, tokenTelemetry.js, useKnowledgeBase│
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ Supabase Auth JWT / RLS                 │ HTTPS / SSE (JWT)
                ▼                                         ▼
┌──────────────────────────────┐      ┌───────────────────────────────────┐
│  Supabase Postgres 17 (RLS)  │      │   Supabase Edge Functions (Deno)  │
│  • profiles, user_stats      │      │   Thin HTTP / CORS / Auth Layer:  │
│  • user_settings (+routing)  │      │   • gemini-proxy                  │
│  • roadmaps, milestones      │      │   • chat-mentor (RAG + SSE)       │
│  • deliverables, resources   │      │   • knowledge-base (Ingest/Search)│
│  • chat_messages             │      │   • token-analytics               │
│  • push_subscriptions       │      │   • estimate-duration / roadmap   │
│  • notification_events       │      │   • send-push-notification        │
│  • token_usage_logs          │      └─────────────────┬─────────────────┘
│  • conversation_memory       │                        │
│  • knowledge_documents       │                        ▼
│  • knowledge_chunks (vector) │  ┌───────────────────────────────────────┐
│  • retrieval_events          │  │ Shared Services (_shared/services/)   │
└──────────────────────────────┘  │ • aiWorkflows.ts (RAG+Token+SSE)      │
                                  │ • ragService.ts (Ingest + Retriever)  │
                                  │ • usageLedger.ts (Logs & Memory)      │
                                  └─────────────────────┬─────────────────┘
                                                        │
                                                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│         Runtime-Agnostic Core (supabase/functions/_shared/core/)        │
│   • types.ts           — LLMProvider, ModelRouter, TokenManager,        │
│                          ToolExecutor (MCP-ready), Retriever (RAG/Graph)│
│   • models.ts          — Catalog, complexity classifier & routing modes │
│   • contextOptimizer.ts— AdaptiveTokenManager (dedup, window, chunks)   │
│   • promptTemplates.ts — Prefix-first templates + baseline reference    │
│   • rag/ingestion.ts   — Normalization, SHA-256 hash & metadata extract │
│   • rag/chunking.ts    — Fixed, Recursive, Structure-Aware & Semantic   │
│   • rag/queryRouter.ts — Intent classification & query expansion        │
│   • rag/reranker.ts    — BM25-like + Cosine MMR + Confidence + Citations│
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
- **`Retriever` (`AdaptiveRetriever` & `core/rag/*`):** Implements Phase 3 Adaptive Hybrid RAG with 4 configurable chunking strategies (`fixed_overlap`, `recursive`, `structure_aware`, `semantic`), SHA-256 duplicate/version tracking in `knowledge_documents`, Postgres `pgvector` (`768`-dim Matryoshka `gemini-embedding-001` via `batchEmbedContents`) + `tsvector` GIN hybrid RRF RPC (`hybrid_search_chunks`), MMR diversity reranking, confidence-aware multi-query fallback, insufficient-evidence refusal, and untrusted-context citation fencing (`[1] Title § Section`). Sets `graphHint` for Phase 4 GraphRAG.

---

## Security & Free-Tier Guardrails

1. **Zero Client Secret Exposure:** `GEMINI_API_KEY` exists solely in Supabase Edge Function secrets; client bundles carry only public Supabase URL/publishable key and public VAPID key.
2. **Origin-Scoped CORS + Auth:** Edge Functions enforce allowlisted origins and Supabase JWT verification (`requireAuthenticatedUser`), paired with per-user sliding-window rate limits.
3. **Log Redaction:** `createLogger()` automatically scrubs Bearer JWTs, `AIza...` Gemini keys, `?key=` query strings, and sensitive keys (`authorization`, `apiKey`, `token`, `secret`, `password`) prior to serialization.
4. **100% Free-Tier Constraints:**
   - **Google Gemini Free Tier:** Subject to per-model RPM/RPD quotas; failover chain cascades automatically across Flash / Flash-Lite / Pro tiers and `MockLLMProvider` handles offline tests.
   - **Supabase Free Tier:** Relational Postgres 17 + RLS + Edge Functions + Storage (`50MiB` upload cap config) require no credit card or paid S3 Vector Buckets.
   - **Tooling & CI:** `vitest` (MIT), `typescript` (Apache-2.0), `oxlint` (MIT), and GitHub Actions (free on public repositories).
