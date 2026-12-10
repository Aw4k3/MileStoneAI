# Milestone AI — System Architecture

> Current Stage: **Phase 2 — Token Optimization Foundation Complete** (`100% Free & Open-Source Infrastructure`)

## Architectural Overview

Milestone AI separates browser UI state, transport/auth wrappers, domain AI workflows, token optimization & usage persistence, and runtime-agnostic core interfaces while remaining deployable on 100% free-tier infrastructure (Vercel Hobby, Supabase Free Tier, Google Gemini AI Studio Free Tier, and GitHub Actions public repo CI).

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    React 19 + Vite 8 PWA Frontend                       │
│   Pages & Hooks (src/pages/*, src/hooks/*, /analytics dashboard)        │
│   Adapters: src/lib/constants.js, gemini.js, tokenTelemetry.js          │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ Supabase Auth JWT / RLS                 │ HTTPS / SSE (JWT)
                ▼                                         ▼
┌──────────────────────────────┐      ┌───────────────────────────────────┐
│  Supabase Postgres 17 (RLS)  │      │   Supabase Edge Functions (Deno)  │
│  • profiles, user_stats      │      │   Thin HTTP / CORS / Auth Layer:  │
│  • user_settings (+routing)  │      │   • gemini-proxy                  │
│  • roadmaps, milestones      │      │   • chat-mentor (SSE + telemetry) │
│  • deliverables, resources   │      │   • estimate-duration             │
│  • chat_messages             │      │   • generate-roadmap (legacy)     │
│  • push_subscriptions       │      │   • token-analytics               │
│  • notification_events       │      │   • send-push-notification        │
│  • token_usage_logs          │      └─────────────────┬─────────────────┘
│  • conversation_memory       │                        │
└──────────────────────────────┘                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│             Shared Workflows (supabase/functions/_shared/services/)     │
│   • aiWorkflows.ts (budgeted context, memory sync, SSE telemetry)       │
│   • usageLedger.ts (DB usage logging, conversation memory, aggregator)  │
└───────────────────────────────────────┬─────────────────────────────────┘
                                        │
                                        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│         Runtime-Agnostic Core (supabase/functions/_shared/core/)        │
│   • types.ts           — LLMProvider, ModelRouter, TokenManager,        │
│                          ToolExecutor (MCP-ready), Retriever (RAG-ready)│
│   • models.ts          — Catalog, complexity classifier & routing modes │
│   • contextOptimizer.ts— AdaptiveTokenManager (dedup, window, chunks)   │
│   • promptTemplates.ts — Prefix-first templates + baseline reference    │
│   • tokenEstimator.ts  — usageMetadata parser & indicative cost calc    │
│   • benchmark.ts       — Baseline-vs-optimized quality-checked suite    │
│   • errors.ts          — AppError taxonomy & secret-redacting logger    │
│   • validation.ts      — Payload validators, pacing math, URL/path guards│
│   • llm/geminiProvider.ts & llm/mockProvider.ts                         │
└───────────────────────────────────────┬─────────────────────────────────┘
                                        │ REST / SSE + usageMetadata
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
- **`Retriever`:** Establishes strategy routing contracts (`lexical`, `dense_vector`, `hybrid`, `graph`, `direct`), chunking taxonomy (`recursive`, `structure_aware`, `semantic`, `fixed_overlap`), confidence scoring, and insufficient-evidence flags for Phases 3–4.

---

## Security & Free-Tier Guardrails

1. **Zero Client Secret Exposure:** `GEMINI_API_KEY` exists solely in Supabase Edge Function secrets; client bundles carry only public Supabase URL/publishable key and public VAPID key.
2. **Origin-Scoped CORS + Auth:** Edge Functions enforce allowlisted origins and Supabase JWT verification (`requireAuthenticatedUser`), paired with per-user sliding-window rate limits.
3. **Log Redaction:** `createLogger()` automatically scrubs Bearer JWTs, `AIza...` Gemini keys, `?key=` query strings, and sensitive keys (`authorization`, `apiKey`, `token`, `secret`, `password`) prior to serialization.
4. **100% Free-Tier Constraints:**
   - **Google Gemini Free Tier:** Subject to per-model RPM/RPD quotas; failover chain cascades automatically across Flash / Flash-Lite / Pro tiers and `MockLLMProvider` handles offline tests.
   - **Supabase Free Tier:** Relational Postgres 17 + RLS + Edge Functions + Storage (`50MiB` upload cap config) require no credit card or paid S3 Vector Buckets.
   - **Tooling & CI:** `vitest` (MIT), `typescript` (Apache-2.0), `oxlint` (MIT), and GitHub Actions (free on public repositories).
