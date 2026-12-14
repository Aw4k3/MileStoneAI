# Token Optimization, Context Budgeting & Model Routing

> Implemented in **Phase 2** and extended across **Phases 3–7** to reduce unnecessary prompt and history bloat while keeping `100%` critical constraint retention on a `$0` Gemini Free Tier architecture.

---

## 1. Full Token Accounting (`tokenEstimator.ts` & `usageLedger.ts`)

Every AI turn accounts tokens across sub-components inside [`_shared/core/tokenEstimator.ts`](../supabase/functions/_shared/core/tokenEstimator.ts) and [`_shared/services/usageLedger.ts`](../supabase/functions/_shared/services/usageLedger.ts):

- **Provider vs. Estimated Attribution:** `parseGeminiUsageMetadata()` distinguishes genuine Gemini API `usageMetadata` counts (`promptTokenCount`, `candidatesTokenCount`, `cachedContentTokenCount`, `thoughtsTokenCount` tagged `usage_source = 'provider'`) from offline/fallback tokenizer estimates (`estimateTextTokens`: `ceil(chars / 4)`, tagged `usage_source = 'estimated'`).
- **Per-Surface Breakdown:** Tracks `system_tokens`, `history_tokens`, `retrieved_context_tokens`, `tool_tokens`, `baseline_input_tokens`, `tokens_saved`, `latency_ms`, `status`, `retry_count`, and indicative USD values computed from `MODEL_CATALOG` rates (`$0` billed on Google AI Studio Free Tier).

---

## 2. Conversation & Prompt Optimization (`contextOptimizer.ts` & `promptTemplates.ts`)

[`AdaptiveTokenManager`](../supabase/functions/_shared/core/contextOptimizer.ts) (`optimizeContext()`) optimizes chat turns without blindly dropping critical decisions:

1. **Duplicate & Retried Turn Collapsing:** Adjacent/near-duplicate user retries (`>= 88%` token overlap) are collapsed into the latest turn (`dedupedTurns`).
2. **Older-Turn Compression & Fact Extraction:** Long code blocks, repetitive stack chatter, and prose in older turns are condensed while constraints/requirements matching technical keywords (`must`, `avoid`, `error`, versions, symbols) are persisted in `preservedFacts`.
3. **Rolling `conversation_memory` Summarization:** Whenever older turns are pruned out of the sliding recency window, `maybeRefreshConversationMemory()` updates a compact Postgres `conversation_memory` summary (`summary_text`, `preserved_facts`) using Eco-tier `summarization` (or deterministic extractive fallback).
4. **Prefix-Cache-Aligned System Templates (`STABLE_MENTOR_PREFIX`):** [`_shared/core/promptTemplates.ts`](../supabase/functions/_shared/core/promptTemplates.ts) separates invariant instructions into a static leading prefix ahead of dynamic milestone state so Gemini implicit prefix caching (`cachedContentTokenCount`) hits cleanly across turns.
5. **RAG Context Deduplication (`optimizeRetrievedChunks`):** Strips overlapping sentences (`Jaccard >= 0.72`) and truncates lower-ranked chunks inside complexity-scaled retrieval budgets (`600` simple / `1000` standard / `1600` complex).

---

## 3. Complexity-Aware Model Routing & Free-Tier Failover (`models.ts`)

[`DefaultModelRouter`](../supabase/functions/_shared/core/models.ts) reads [`classifyQueryComplexity()`](../supabase/functions/_shared/core/models.ts) (`simple`, `standard`, `complex`) paired with user settings (`routing_mode`: `auto`, `eco`, `balanced`, `pro`):

| Routing Mode | Behavior |
|---|---|
| `auto` *(default)* | Uses `gemini-3.5-flash-lite` for classification/titles/simple Q&A, `gemini-3.5-flash` / `gemini-3-flash-preview` for curricula & standard Mentor streaming, and escalates deep architectural/debugging tasks to `gemini-3.1-pro-preview` (with automatic Flash failover on RPM/429 limits). |
| `eco` | Prioritizes `gemini-3.5-flash-lite` across tasks with tight output caps for maximum free-tier quota headroom. |
| `balanced` | Uses Flash-tier models uniformly (`gemini-3.5-flash` / `gemini-3-flash-preview`). |
| `pro` | Selects `gemini-3.1-pro-preview` primary when requested, cascading automatically to `gemini-3.5-flash` and `gemini-3-flash-preview` on rate limits. |

Legacy retired model IDs (`RETIRED_MODELS`: `gemini-2.0-*`, `gemini-2.5-*`, `text-embedding-004`, `embedding-001`) are automatically rejected/filtered out of runtime chains.

---

## 4. Measured Baseline vs. Optimized Savings (`benchmark.ts`)

Measured deterministically via `runTokenOptimizationBenchmarkSuite()` (viewable in `/analytics` or `npm run evaluate`):

- **Total Input Tokens Across 4 Benchmark Scenarios:** `1,978 -> 1,091` (**`44.8%` savings**, `887` tokens saved).
- **Critical Fact Retention Rate:** **`100%`** (`4/4` quality checks passing, preserving milestone goals, Raft/RequestVote facts, tokio backpressure channels, pgvector dimensions, and Pro routing on complex debugging).

---

## 5. Implementation Scope & Planned Extensions

- **Current Boundary:** Implicit Gemini prefix caching only (ordering `STABLE_MENTOR_PREFIX` before dynamic context and accounting `cachedContentTokenCount`; `GeminiProvider` does not invoke explicit Gemini `cachedContents` API endpoints yet), zero blueprint response caching, and Google Gemini models only in `DefaultModelRouter`.
- **Planned V2 Extensions (`[Planned — Not Implemented]`):** See [Future Architecture Roadmap](FUTURE_ARCHITECTURE_ROADMAP.md) for **Blueprint Generation Caching Architecture (D)** and **Multi-Provider Intelligent Model Routing V2 (E)**.
