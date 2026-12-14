# Observability & Repeatable Evaluation Benchmarks

> Implemented in **Phase 7** using `100% Free & Open-Source Infrastructure` (Postgres 17 RLS + Deno Edge Functions + Vitest + TypeScript + `MockLLMProvider`). Zero paid SaaS APM tools or paid API calls required.

---

## 1. Engineering Observability Layer

Milestone AI aggregates telemetry across all three execution surfaces via `supabase/functions/_shared/services/usageLedger.ts`, `supabase/functions/_shared/services/observabilityService.ts`, and `supabase/functions/token-analytics/index.ts`, surfaced in **`/analytics`** (`src/pages/TokenAnalyticsPage.jsx`):

### A. LLM Metrics (`public.token_usage_logs`)
- **Accounting Source:** Distinguishes actual Gemini API `usageMetadata` (`usage_source = 'provider'`) from offline/fallback tokenizer estimates (`usage_source = 'estimated'`).
- **Token Breakdown:** Tracks `input_tokens`, `output_tokens`, `cached_input_tokens`, `thoughts_tokens`, `system_tokens`, `history_tokens`, `retrieved_context_tokens`, `tool_tokens`, `baseline_input_tokens`, and `tokens_saved`.
- **Execution Reliability:** Tracks `latency_ms`, `status` (`'success' | 'partial' | 'error'`), `retry_count` (from `GeminiProvider` multi-model failover/retry attempts), `error_message`, per-model breakdown, and per-workflow breakdown (`estimated_cost_usd` shown indicatively while Google AI Studio Free Tier bills `$0`).

### B. Retrieval Metrics (`public.retrieval_events`)
- **Strategy & Intent Routing:** Distribution across `lexical`, `dense_vector`, `hybrid`, `graph`, and `direct`, alongside `query_intent` (`exact_factual`, `conceptual`, `relational`, `ambiguous`, `conversational`, `general_kb`).
- **Quality & Abstention Signals:** `avgConfidence`, `avgTopScore`, `fallbackRatePercent`, `insufficientEvidenceRatePercent`, `citationCoverageRatePercent` (percentage of confident answers carrying verified `[n]` citations), and `avgLatencyMs`.

### C. Controlled Agent & MCP Tool Metrics (`public.agent_tool_executions`)
- **Throughput & Reliability:** Total tool calls, unique agent turns, `avgToolsPerRequest`, terminal execution reliability % (`success / (success + error + timeout)`), plus `confirmationRequiredCount` and `deniedCount`.
- **Internal vs External MCP Breakdown:** Separates fast in-process tool latency from external HTTPS MCP latency (`externalMcpAvgLatencyMs`), grouped by `qualified_name` and trust policy (`internal_read`, `internal_compute`, `external_mcp_read`, `external_mcp_mutating`).

### D. Repeatable Cloud Snapshots (`public.evaluation_runs`)
- Triggering `"action": "evaluate"` on `POST /functions/v1/token-analytics` executes the full Phase 7 suite and stores immutable JSON snapshots under user RLS (`REVOKE ALL FROM anon, PUBLIC`).

---

## 2. Offline Evaluation Methodology & Honest Boundaries

Implemented in:
- `supabase/functions/_shared/core/evaluation/metrics.ts` (`computeRecallAtK`, `computeMrr`, `computeNdcgAtK`, `evaluateCitationCoverage`, `evaluateAnswerFaithfulness`)
- `supabase/functions/_shared/core/evaluation/dataset.ts` (`EVALUATION_CORPUS` — 5 multi-domain engineering/learning docs; `EVALUATION_QUERIES` — 7 representative queries)
- `supabase/functions/_shared/core/evaluation/runner.ts` (`runFullEvaluationSuite()`)
- `supabase/functions/_shared/core/benchmark.ts` (`runTokenOptimizationBenchmarkSuite()`)

**How answers are grounded (no fabricated scores):**
1. Both pipelines retrieve only from the ingested corpus without seeing ground-truth answers.
2. Answer synthesis constructs responses strictly from the chunks actually returned by each retriever (if confidence signals insufficient evidence or zero chunks match query terms, the synthesizer explicitly abstains without emitting `[n]` citations).
3. Offline runs use `MockLLMProvider` deterministic `768`-dim embeddings so CI runs reproducibly at **$0 cost**; in production Postgres, HNSW vector + `tsvector` GIN RRF + recursive CTE RPCs provide higher semantic recall on paraphrased natural language.

---

## 3. Measured Phase 7 Results (Dataset v1.0.0)

Verify or reproduce locally at any time with:

```bash
npm run evaluate
```

### A. Naive Fixed-Vector Baseline vs. Adaptive Hybrid + GraphRAG

| Metric (`n = 7` queries: `6` answerable, `1` out-of-corpus) | Naive Fixed-Vector Baseline (`fixed_overlap` 220ch, dense-only) | Adaptive Hybrid + GraphRAG (`structure_aware`, routing, GraphRAG, MMR, confidence gate) | Measured Delta |
|---|---|---|---|
| **Mean Recall@3** | `1` | `1` | `0` |
| **Mean Reciprocal Rank (MRR)** | `1` | `1` | `0` |
| **Mean nDCG@3** | `1` | `1` | `0` |
| **Citation Coverage** | `1` | `1` | `0` |
| **Answer Faithfulness Pass %** | `66.7%` | `100%` | **`+33.3%`** |
| **Insufficient-Evidence Abstention Accuracy** | `0%` | `100%` | **`+100%`** |
| **Graph Multi-Hop Hit Rate** | `N/A` | `100%` (`6` paths on cross-doc security query) | **Enabled** |
| **Avg Assembled Context Size** | `145 tok` (fragmented snippets) | `232 tok` (complete budgeted sections) | `+87 tok` |

**Key Engineering Takeaway:** On small fixed-chunk windows (`220` chars), naive dense search retrieved matching doc IDs at top-3 (`Recall@3 = 1`), yet broke mid-sentence across key constraints (`eval_basic_backpressure`, `eval_graph_multihop_security` failing faithfulness) and retrieved unrelated documents on out-of-corpus prompts (`0%` abstention on Mars billing query). Adaptive routing selected `lexical` on exact symbols (`ERR_TOKEN_BUDGET_EXCEEDED`, `SEC-104`), traversed `JwtVerifier -> RevocationList -> QuotaThrottle` via `graph` retrieval (`6` structural paths, `0.798` confidence), and enforced confidence abstention (`0.066` confidence -> `0` hallucinated citations).

### B. Controlled Agent & MCP Trust-Gate Evaluation (`4/4` Passing)

| Case | Verified Behavior | Result |
|---|---|---|
| `agent-conversational-bypass` | Ordinary greeting (`"Thanks!"`) skips tool-planning overhead via `shouldInvokeAgentLoop` | Pass (`0` tools, `conversational_bypass`) |
| `agent-internal-study-pacing` | Selects `analyze_study_pacing`, validates schema, grounds answer in tool JSON output | Pass (`1` tool, `completed`) |
| `agent-external-trust-gate` | Halts unapproved external mutating tool (`ask_every_time`) and surfaces confirmation UI payload | Pass (`0` executed, `awaiting_confirmation`) |
| `agent-iteration-guardrail` | Withholds tool schemas on final iteration (`2/2`) to prevent runaway tool loops | Pass (`1` tool bounded) |

### C. Token Optimization Suite (`4` Scenarios)

- **Baseline vs. Optimized Input Tokens:** `1,978 -> 1,091` tokens (**`44.8%` reduction**, `887` tokens saved).
- **Critical Fact Retention Rate:** **`100%`** across conversational pruning, stable prefix prompt trimming, duplicate RAG chunk deduplication, and complex architecture Pro-model preservation.

---

## 4. Implementation Scope & Planned V2 Observability

- **Current Boundary:** Telemetry persists cleanly inside owner-RLS Postgres tables plus secret-redacted `createLogger()` JSON stdout per Deno isolate. Cross-service W3C trace propagation, external OTLP export, automated anomaly alerting, and distributed Redis rate limits are **not implemented yet**.
- **Planned Architecture (`[Planned — Not Implemented]`):** See [Future Architecture Roadmap — Section F](FUTURE_ARCHITECTURE_ROADMAP.md#f-comprehensive-observability-distributed-tracing--monitoring-v2-planned).
