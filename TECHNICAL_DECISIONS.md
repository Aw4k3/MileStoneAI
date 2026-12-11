# Technical Decisions Log (ADRs)

All decisions below strictly satisfy the **100% Free and Open-Source Infrastructure** constraint.

---

## ADR-001: Place Shared Runtime-Agnostic Core Under `supabase/functions/_shared/core/`

- **Status:** Accepted (Phase 1)
- **Context:** Edge Functions execute on Supabase Deno v2, the frontend builds with Vite 8, and automated tests run on Node 24 + Vitest 5. `supabase functions deploy` packages dependencies inside `supabase/functions/`.
- **Decision:** Place pure Web-standard TypeScript modules (`types.ts`, `models.ts`, `errors.ts`, `validation.ts`, `tokenEstimator.ts`, `llm/*`) under `supabase/functions/_shared/core/` using explicit `.ts` relative imports with zero Node or Deno globals. Both Deno Edge adapters and Vite frontend adapters (`src/lib/constants.js`, `src/lib/gemini.js`) import from this single source of truth.
- **Consequences:** Eliminates model/pacing drift across client and server without requiring a monorepo build pipeline or paid tooling.

---

## ADR-002: Vitest + Strict `tsc --noEmit` Over Heavy Custom Test Frameworks

- **Status:** Accepted (Phase 1)
- **Context:** The repository had `oxlint` and `vite build` but no automated unit/integration test runner or TypeScript checker.
- **Decision:** Add `vitest` (MIT) and `typescript` (Apache-2.0) solely to `devDependencies`, plus `.github/workflows/ci.yml` for automated runs on push/PR. Enable `allowJs: true` + `allowImportingTsExtensions: true` + `noEmit: true` in `tsconfig.json`.
- **Consequences:** Zero production bundle increase, zero cost, sub-second test runs using Vite's existing transform pipeline, and strict static checking of core contracts and services.

---

## ADR-003: Configuration-Driven Model Routing & Retired Model Filtering

- **Status:** Accepted (Phase 1)
- **Context:** Model identifiers (`gemini-2.5-flash`, `gemini-3.5-flash`, `gemini-3-flash-preview`, etc.) were duplicated across multiple files, and deprecated endpoints (`2.0`/`2.5`, `text-embedding-004`) return HTTP 404.
- **Decision:** Centralize `MODEL_CATALOG`, `RETIRED_MODELS`, `TASK_ROUTING_POLICIES`, and `DefaultModelRouter` in `supabase/functions/_shared/core/models.ts` with optional env overrides (`MILESTONE_DEFAULT_MODEL`, `MILESTONE_CHAT_MODEL`, `MILESTONE_PRO_MODEL`, `MILESTONE_DISABLED_MODELS`).
- **Consequences:** Future routing adjustments, budget caps, and model deprecation updates happen in one configuration registry while exposing clear `selectionReason` explanations.

---

## ADR-004: Injected `LLMProvider` + Deterministic `MockLLMProvider` for Zero-Cost Testing

- **Status:** Accepted (Phase 1)
- **Context:** Edge Functions previously called `fetch` inline inside endpoint handlers, preventing offline verification and threatening free-tier Gemini rate limits during automated tests.
- **Decision:** Extract domain logic into `supabase/functions/_shared/services/aiWorkflows.ts` accepting `{ provider: LLMProvider, router, logger }` via dependency injection, backed by `GeminiProvider` in production and `MockLLMProvider` in automated tests.
- **Consequences:** Workflow orchestration, failover, SSE framing, validation, and clamping can be verified in 200ms offline with zero API calls.

---

## ADR-005: Secret-Redacting Structured JSON Logging in Core

- **Status:** Accepted (Phase 1)
- **Context:** Plain `console.warn` / `console.error` calls risk leaking Bearer JWTs, API keys, or query parameters (`?key=`) into logs.
- **Decision:** Introduce `createLogger()` in `supabase/functions/_shared/core/errors.ts` with automatic regex + field-key redaction before log serialization.
- **Consequences:** Consistent structured telemetry ready for Phase 7 observability without leaking credentials.

---

## ADR-006: Hybrid Constraint Extraction + Rolling `conversation_memory` Summarization

- **Status:** Accepted (Phase 2)
- **Context:** Sending full multi-turn chat histories wastes input tokens, while naive fixed-length slicing silently drops technical constraints, deadlines, and stack choices introduced early in a thread.
- **Decision:** Implement `AdaptiveTokenManager` in `contextOptimizer.ts` to extract critical constraints deterministically before pruning, combine sliding-window recency with lexical relevance scoring, inject a compact `CONVERSATION_MEMORY` block, and asynchronously refresh `public.conversation_memory` via Lite-tier summarization when pruned turn volume exceeds threshold.
- **Consequences:** Long conversations preserve critical constraints with zero streaming blocking delay and zero paid Redis/vector session infrastructure.

---

## ADR-007: Prefix-First Cache-Friendly Prompt Templates & Complexity-Aware Routing

- **Status:** Accepted (Phase 2)
- **Context:** Embedding dynamic blueprint titles on line 1 of system prompts disrupts prefix caching, and sending identical large Flash/Pro output budgets for simple lookups wastes free-tier quota.
- **Decision:** Separate static instructions (`STABLE_MENTOR_PREFIX`) before dynamic blueprint state in `promptTemplates.ts`, classify query complexity deterministically (`classifyQueryComplexity`), and support configurable routing modes (`auto`, `eco`, `balanced`, `pro`) in `user_settings`.
- **Consequences:** Enables Gemini implicit prefix caching and routes simple tasks to `gemini-3.5-flash-lite` while keeping Pro/Flash for complex reasoning.

---

## ADR-008: Apples-to-Apples Baseline Comparison & Quality Gate Pairing

- **Status:** Accepted (Phase 2)
- **Context:** Reporting token savings without an explicit baseline or quality guard risks cherry-picking numbers that degrade answer completeness.
- **Decision:** Compute `baseline_input_tokens` and `estimatedSavedTokens` using the exact same `estimateTextTokens()` function on unoptimized verbose prompts and unpruned turns, and pair the reproducible benchmark suite (`benchmark.ts`) with mandatory `requiredFacts` retention checks.
- **Consequences:** Every reported reduction metric in `token_usage_logs` and `/analytics` is auditable and paired with fact retention verification.

---

## ADR-009: Explicit Least-Privilege Grants on Phase 2 Tables

- **Status:** Accepted (Phase 2)
- **Context:** Early migration `20261120000001_grant_permissions.sql` enabled permissive default privileges on schema `public`.
- **Decision:** Explicitly run `REVOKE ALL ON ... FROM anon, PUBLIC` on `token_usage_logs` and `conversation_memory`, granting only `SELECT, DELETE` (plus `INSERT, UPDATE` on `conversation_memory`) to `authenticated` under `auth.uid() = user_id` RLS and full write access to `service_role`.
- **Consequences:** Anonymous clients cannot access token telemetry or conversation memory tables; Phase 8 will audit legacy tables identically.

---

## ADR-010: Supabase Postgres `pgvector` (768-dim Matryoshka `gemini-embedding-001`) + GIN `tsvector` Hybrid RRF

- **Status:** Accepted (Phase 3)
- **Context:** Dedicated vector databases (Pinecone, Weaviate, Qdrant Cloud) introduce external free-tier limits/expirations or paid tiers, while legacy `text-embedding-004` returns HTTP 404.
- **Decision:** Use Supabase Postgres 17's built-in `pgvector` HNSW index on L2-normalized `vector(768)` embeddings from Google AI Studio's free-tier `gemini-embedding-001` (`batchEmbedContents` up to 50 chunks/call) paired with a generated `tsvector` GIN index inside `public.hybrid_search_chunks()` Reciprocal Rank Fusion, plus graceful lexical-only fallback when embeddings are rate-limited.
- **Consequences:** Single free-tier ACID database enforces strict RLS tenant isolation across both vectors and lexical FTS with zero external infrastructure.

---

## ADR-011: Adaptive Query Routing, MMR Reranking & Insufficient-Evidence Citation Guard

- **Status:** Accepted (Phase 3)
- **Context:** Blindly running semantic search on greetings wastes quota, adjacent overlapping chunks crowd context windows, and low-confidence retrieval induces citation hallucinations.
- **Decision:** Classify queries (`conversational -> direct`, exact error/symbol patterns -> `lexical`, conceptual questions -> `dense_vector`, relational questions -> `hybrid + graphHint`, short/ambiguous -> expanded multi-query `hybrid`), rerank with Maximal Marginal Relevance (`lambda = 0.76`), trigger fallback expansion on low confidence, wrap chunks in `<retrieved_context untrusted_data="true">`, and instruct the model never to invent citations when `insufficientEvidence = true`.
- **Consequences:** Retrieval adapts per query without manual knobs while preserving prompt-injection resistance and citation integrity.

---

## ADR-012: PostgreSQL 17 Adjacency Tables + Recursive CTE Multi-Hop Traversal Over Dedicated Graph DB

- **Status:** Accepted (Phase 4)
- **Context:** Hosted graph databases (e.g. Neo4j Aura) introduce external network hops, dual-auth drift, or strict free-tier limits/suspensions, whereas Milestone AI already runs RLS-enforced Supabase Postgres 17.
- **Decision:** Model canonical entities (`knowledge_entities`), directed typed edges (`knowledge_relationships`), and chunk salience mentions (`entity_chunk_mentions`) inside Postgres, indexed per user/roadmap, paired with a deterministic extractor (`graphExtractor.ts`), optional Lite LLM enrichment, and bounded recursive traversal (`traverse_knowledge_graph()` RPC + identical `traverseGraphInMemory()` BFS) up to 2–3 hops.
- **Consequences:** Zero extra cost or infrastructure; multi-hop relational queries retrieve cross-document bridge chunks cleanly alongside `pgvector` and GIN FTS under identical user RLS isolation.

---

## ADR-013: Shared `@modelcontextprotocol/sdk` Server Factory Across Dual Transports (`stdio` & Web-Standard Streamable HTTP)

- **Status:** Accepted (Phase 5)
- **Context:** Milestone AI runs remote serverless endpoints on Deno v2 Edge Functions alongside local Node 24 CLI scripts (`mcp/stdio.mjs`, `mcp/http.mjs`). Duplicating tool schemas or business logic across transports causes validation and security drift, while default `Ajv` output validation relies on dynamic code generation unsupported in strict Edge isolates.
- **Decision:** Introduce `@modelcontextprotocol/sdk` (`v1.32.2`, MIT), `zod` (`v4.6.7`, MIT), and `@cfworker/json-schema` (`v4.1.8`, MIT) behind a pure Web-Standard `createMilestoneMcpServer()` factory (`_shared/mcp/serverFactory.ts`) configured with `CfWorkerJsonSchemaValidator`. Share the Web-Standard `WebStandardStreamableHTTPServerTransport` gateway (`_shared/mcp/httpHandler.ts`) between `supabase/functions/mcp-server/index.ts` (stateless JWT Edge mode) and `mcp/http.mjs` (stateful session mode), and bind `StdioServerTransport` in `mcp/stdio.mjs` with `stderr` log routing. Import maps in `supabase/functions/deno.json` align Deno `npm:` specifiers with Node 24 modules without extra build steps.
- **Consequences:** Desktop IDEs and remote AI agents execute identical schema-validated, tenant-isolated tools/resources/prompts without credential leakage or `eval` CSP failures.

---

## ADR-014: Isolated `mcp_server_secrets` + SSRF-Guarded Official `@modelcontextprotocol/sdk` Streamable HTTP Client

- **Status:** Accepted (Phase 6)
- **Context:** Allowing users to register external MCP server endpoints and API credentials introduces SSRF risks (internal metadata/loopback probes), browser credential exposure if secrets sit in user-readable tables, and dynamic code-generation CSP errors if the SDK defaults to `Ajv`.
- **Decision:** Store external connection metadata in `public.mcp_server_connections` (owner RLS) while isolating Bearer/API header values in a separate `public.mcp_server_secrets` table restricted strictly via `REVOKE ALL FROM anon, authenticated, PUBLIC; GRANT ALL TO service_role`. Enforce `validateExternalMcpUrl` (`https:` required, private/loopback/link-local CIDRs and obfuscated numeric IPs blocked) on every outbound request alongside `StreamableHTTPClientTransport` `redirectPolicy: 'same-origin'` and `CfWorkerJsonSchemaValidator` on both protocol client and pre-execution argument validation.
- **Consequences:** User-provided external MCP servers work cleanly on Deno v2 Edge Functions without exposing secrets to frontend queries or leaking private network endpoints.

---

## ADR-015: Intent-Gated Controlled Agent Loop with Gemini Schema Sanitization & Confirmation Pause

- **Status:** Accepted (Phase 6)
- **Context:** Sending full tool declarations on every casual message wastes tokens and adds latency, arbitrary external MCP JSON Schemas can contain `$schema`/`additionalProperties` rejected by Gemini's OpenAPI 3.0 `functionDeclarations` subset, and external mutating tools must never run silently.
- **Decision:** Gate multi-step tool execution behind `shouldInvokeAgentLoop` (keeping ordinary chat and standard single-turn Q&A zero-overhead), sanitize tool declarations via `sanitizeSchemaForGemini` while preserving strict full validation in `UnifiedToolRegistry`, enforce bounded iterations/tool counts/duplicate-loop prevention and `<tool_output untrusted_data="true">` isolation, pause on unapproved external/mutating actions (`ask_every_time` default, `trusted_read_only` for explicit `readOnlyHint`, `trusted_all`), and persist traces + `tool_tokens` to Postgres.
- **Consequences:** Normal chat retains lightweight GPT-wrapper ergonomics while agentic requests unlock dynamic MCP interoperability with full human-in-the-loop control and telemetry.

---

## ADR-016: Postgres Multi-Surface Observability & Zero-Cost Deterministic Evaluation Suite

- **Status:** Accepted (Phase 7)
- **Context:** Tracking token usage alone hides retrieval degradation, hallucinated citations, failing external MCP tools, and model retry overhead, while paid APM SaaS tools violate the 100% free-tier requirement and live LLM-as-a-judge loops burn free-tier quota during CI.
- **Decision:** Unify telemetry aggregation over existing owner-RLS Postgres tables (`token_usage_logs` extended with `status`, `retry_count`, `error_message` plus backwards-compatible legacy-column fallback in `recordTokenUsage()`, `retrieval_events`, `agent_tool_executions`, and `evaluation_runs`) inside `observabilityService.ts` and `token-analytics`. Pair live telemetry with a deterministic offline evaluation harness (`_shared/core/evaluation/`) executing Naive Fixed-Vector Baseline vs. Adaptive Hybrid+GraphRAG, Agent trust-gate checks, and Token optimization benchmarks via `MockLLMProvider` (`$0` API cost).
- **Consequences:** Engineers can observe per-request latency, retry counts, retrieval strategy mix, and MCP reliability on `/analytics` and verify `Recall@3`, `MRR`, `nDCG@3`, citation accuracy, and `100%` abstention compliance offline on every CI run without fabricating metrics or incurring APM charges.

---

## ADR-017: Legacy `anon` Grant Revocation, Streaming Payload Caps & Shared Edge Error Redaction

- **Status:** Accepted (Phase 8)
- **Context:** Early schema migration `20261120000001_grant_permissions.sql` granted `ALL ON ALL TABLES / SEQUENCES / ROUTINES` + `ALTER DEFAULT PRIVILEGES` to `anon`, several `UPDATE`/`INSERT` RLS rules lacked explicit `WITH CHECK` clauses or pinned function `search_path`s, and non-MCP Edge Functions lacked byte-capped JSON body parsing (vulnerable to oversized un-lengthed bodies) and uniform `extractPublicErrorMessage` redaction.
- **Decision:** Introduce `20261211050000_security_hardening.sql` revoking `anon`/`PUBLIC` privileges and default grants across `public`, enforcing `WITH CHECK` ownership policies, and locking `search_path` on trigger and RPC functions. Extract `readJsonObjectWithLimit()`, `buildHardenedCorsHeaders()`, and `handleEdgeError()` into `_shared/core/requestSecurity.ts` across all Edge endpoints alongside strengthened SSRF IP obfuscation checks (octal/shorthand IPv4, NAT64/expanded IPv6) and zero-width prompt-injection neutralization in `_shared/core/agent/security.ts`.
- **Consequences:** PostgREST `anon` queries cannot access application tables or secrets, un-lengthed oversized Edge payloads fail safely at `413` before `JSON.parse`, HTTP errors never leak raw provider credentials, and all SSRF/isolation regressions are covered offline under Vitest.
