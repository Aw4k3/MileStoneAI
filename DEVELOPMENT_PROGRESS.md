# Development Progress Tracker

Updated: **Phase 9 Complete (Documentation & GitHub Polish)** (`100% Free & Open-Source Stack`)

---

## Completed

### Phase 0: Repository Audit & Architecture Assessment
- Audited full repository layout (`src/`, `supabase/functions/`, `supabase/migrations/`, `supabase/config.jsonc`, `vercel.json`, `README.md`, `PRODUCT.md`, `DESIGN.md`).
- Verified zero prior RAG, token ledger, MCP, or automated test implementations and confirmed zero external site integration with `cloudcampbd.com`.
- Established 100% free-tier architectural target and phased roadmap.

### Phase 1: Core Architecture, Modular Boundaries & Test Harness
- **Core Interfaces & Boundaries (`supabase/functions/_shared/core/`):**
  - `types.ts`: Strong TypeScript contracts for `LLMProvider`, `ModelRouter`, `TokenManager`, `ToolExecutor` (MCP-ready), and `Retriever` (RAG/GraphRAG-ready).
  - `models.ts`: Config-driven `MODEL_CATALOG`, `RETIRED_MODELS` filter (`2.0`/`2.5`, `text-embedding-004`), `TASK_ROUTING_POLICIES`, env overrides (`buildRouterOverridesFromEnv`), and `DefaultModelRouter` (including active `gemini-embedding-001` entry for Phase 3).
  - `errors.ts`: `AppError` taxonomy, user-safe public error mapping (`extractPublicErrorMessage`), and secret-redacting JSON logger (`createLogger`).
  - `validation.ts`: Unified payload validators, clamping, URL/path sanitizers, JSON fence extractor, and pacing calculations.
  - `tokenEstimator.ts`: Gemini `usageMetadata` parser (`parseGeminiUsageMetadata`) distinguishing `'provider'` vs `'estimated'` counts + `BaselineTokenManager`.
  - `llm/geminiProvider.ts` & `llm/mockProvider.ts`: Unified non-streaming/streaming Gemini REST provider (`usageMetadata`-aware) and offline deterministic test mock.
- **Service Separation (`supabase/functions/_shared/services/`):**
  - Extracted `aiWorkflows.ts` from monolithic Edge Function entrypoints (`gemini-proxy`, `chat-mentor`, `estimate-duration`, `generate-roadmap`).
  - Refactored `send-push-notification` to reuse shared validators and redacted logger.
  - Wired `src/lib/constants.js` and `src/lib/gemini.js` to shared core modules cleanly while preserving all exports and existing features.
- **Automated Testing, Typechecking & CI:**
  - Configured Vitest (`vitest.config.js`), TypeScript (`tsconfig.json`), and `.github/workflows/ci.yml`.
  - Added 7 automated test files (21 passing tests) covering routing, validation, log redaction, token parsing, Gemini failover/SSE via mock fetch, offline AI workflows, and client adapters.
- **Documentation Sync:** Added `ARCHITECTURE.md`, `TECHNICAL_DECISIONS.md`, `DEVELOPMENT_PROGRESS.md`, and updated `README.md` / `PRODUCT.md` to eliminate stale `Gemini 2.5 Flash` drift.

### Phase 2: Token Optimization Foundation & Usage Analytics
- **Database Schema (`supabase/migrations/20261211000000_token_optimization.sql`):**
  - Added `public.token_usage_logs` (input, output, cached, thoughts, component token breakdown, baseline vs saved tokens, indicative USD cost, latency, `usage_source` `'provider' | 'estimated'`) under RLS + explicit `REVOKE ALL FROM anon`.
  - Added `public.conversation_memory` storing rolling compressed session summaries and preserved constraints/facts per `(user_id, roadmap_id)`.
  - Extended `public.user_settings` with `routing_mode` (`auto | eco | balanced | pro`) and `token_optimization_enabled`.
- **Context Optimizer, Prompt Templates & Complexity Routing (`supabase/functions/_shared/core/`):**
  - Created `contextOptimizer.ts` (`AdaptiveTokenManager`): duplicate/near-duplicate message detection, older-turn text compression, constraint/fact extraction, token-budget sliding window + lexical relevance scoring, rolling memory summary builder, and retrieved chunk overlap deduplication.
  - Created `promptTemplates.ts`: prefix-cache-aligned templates (`STABLE_MENTOR_PREFIX`) ahead of dynamic state + unoptimized baseline builders for honest comparison.
  - Upgraded `models.ts`: added `classifyQueryComplexity()`, configurable `routingMode` strategies (`auto`, `eco`, `balanced`, `pro`), and complexity-tuned `maxOutputTokens` on `mentor_chat`.
  - Created `benchmark.ts`: reproducible 4-case baseline-vs-optimized suite measuring **44.8% input token reduction (1,978 -> 1,091 tokens)** alongside **100% critical fact retention**.
- **Service Ledger, Edge Adapters & Frontend Analytics (`_shared/services/`, `src/`):**
  - Created `usageLedger.ts` and wired `aiWorkflows.ts` + Edge Functions (`gemini-proxy`, `chat-mentor`, `estimate-duration`, `generate-roadmap`, and new `token-analytics`) to emit and persist per-request telemetry and refresh rolling conversation memory.
  - Added `/analytics` (`TokenAnalyticsPage.jsx` + `useTokenAnalytics.js`), routing/optimization controls in `SettingsPage.jsx`, and unobtrusive per-message token telemetry badges in `ChatPage.jsx`.
- **Verification:** `11` Vitest test files (`31` tests) passing offline, `tsc --noEmit` passing, `oxlint` `0` warnings/`0` errors across `72` files, `vite build` passing cleanly.

### Phase 3: Adaptive Hybrid RAG
- **Database Schema (`supabase/migrations/20261211010000_adaptive_rag.sql`):**
  - Enabled `pgvector` and added private Storage bucket `knowledge-files` + RLS policies.
  - Added `public.knowledge_documents` (SHA-256 `content_hash` dedup, `version` increments, status tracking, metadata), `public.knowledge_chunks` (generated `tsvector` GIN index, `vector(768)` HNSW cosine index, `parent_chunk_index`, `section_title`, `page_number`, `content_type`), `public.retrieval_events`, and SQL RRF RPC `public.hybrid_search_chunks()` under strict least-privilege grants.
- **Core RAG Modules (`supabase/functions/_shared/core/rag/`):**
  - `ingestion.ts`: Format normalization (Markdown, code, JSON, CSV, plain text), Web Crypto `sha256Hex()`, and metadata extraction.
  - `chunking.ts`: Configurable `fixed_overlap`, `recursive`, `structure_aware` (headings, fenced code preservation, page markers, parent-child links), and `semantic` (coherence shift) chunkers + `selectChunkingStrategy()`.
  - `queryRouter.ts`: Intent classification (`conversational`, `exact_factual`, `conceptual`, `relational`, `ambiguous`, `general_kb`) routing across `direct`, `lexical`, `dense_vector`, `hybrid`, and `graphHint` expansion.
  - `reranker.ts`: BM25-like lexical scoring, cosine similarity, MMR diversity reranking, `evaluateRetrievalQuality()`, insufficient-evidence checks, and untrusted citation assembly.
- **Embeddings, Retriever Service & UI (`geminiProvider.ts`, `ragService.ts`, `knowledge-base/`, `src/`):**
  - Implemented `GeminiProvider.embed()` and batched `embedBatch()` using active `gemini-embedding-001` (`outputDimensionality: 768`, L2-normalized) + `MockLLMProvider` vector testing.
  - Built `AdaptiveRetriever` (hybrid RPC + in-memory fallback, confidence-aware query expansion fallback, `retrieval_events` telemetry), Edge Function `knowledge-base`, and grounded mentor integration in `aiWorkflows.ts`.
  - Built `/knowledge` (`KnowledgeBasePage.jsx` + `useKnowledgeBase.js`) and retrieval/citation transparency badges in `ChatPage.jsx`.
- **Verification:** `15` Vitest test files (`38` tests) passing offline, `tsc --noEmit` passing, `oxlint` `0` warnings/`0` errors, `vite build` passing cleanly.

### Phase 4: Graph-Enhanced Retrieval (GraphRAG)
- **Database Schema (`supabase/migrations/20261211020000_graph_rag.sql`):**
  - Added `public.knowledge_entities` (canonical normalized deduplication across documents + mention counts), `public.knowledge_relationships` (typed directed edges `USES`, `DEPENDS_ON`, `IMPLEMENTS`, `ENFORCES`, `CONNECTS_TO`, `PART_OF`, `MITIGATES`, `RELATES_TO`, `CO_OCCURS`), `public.entity_chunk_mentions`, and recursive CTE RPC `public.traverse_knowledge_graph()` (up to 3 hops, cycle-guarded, under RLS + least-privilege grants).
- **Entity Extraction, Multi-Hop Traversal & Service Integration (`_shared/core/rag/`, `ragService.ts`, `aiWorkflows.ts`):**
  - Created `graphExtractor.ts` (deterministic technical entity & syntactic relation extraction across headings, symbols, and prose + optional Lite LLM JSON merge) and `graphRetriever.ts` (seed matching + bidirectional multi-hop BFS traversal).
  - Updated `queryRouter.ts` so `relational` queries route directly to `strategy = 'graph'`, updated `reranker.ts` to preserve multi-hop bridge chunk scores and factor structural path confidence, and updated `AdaptiveRetriever` + `ingestDocumentWorkflow` to build cross-doc graphs and pull bridge evidence + `<knowledge_graph_paths>` during relational lookups and fallbacks.
  - Added Edge `graph` action on `knowledge-base`, updated `/knowledge` (`KnowledgeBasePage.jsx` + `useKnowledgeBase.js`) with a live Knowledge Graph index and reasoning path inspector, and added graph path indicators to `ChatPage.jsx`.
- **Verification:** `18` Vitest test files (`42` tests) passing offline, `tsc --noEmit` passing, `oxlint` `0` warnings/`0` errors, `vite build` passing cleanly.

### Phase 5: Official MCP Server (Streamable HTTP & stdio CLI)
- **Official Free/OSS SDK Stack (`package.json`, `supabase/functions/deno.json`):**
  - Added `@modelcontextprotocol/sdk` (`1.32.2`, MIT), `zod` (`4.6.7`, MIT), and `@cfworker/json-schema` (`4.1.8`, MIT) alongside `@types/node` (MIT dev dependency) compatible with Node 24, Vitest, and Deno 2 Edge Functions.
- **MCP Server Factory, Transports & Security (`_shared/mcp/`, `mcp/`, `supabase/functions/mcp-server/`):**
  - `serverFactory.ts` + `rateLimiter.ts`: Exposes **9 verified tools** (`get_available_capabilities`, `get_model_information`, `analyze_text`, `get_token_usage`, `search_documents`, `retrieve_document`, `query_knowledge_base`, `summarize_content`, `chat_completion`), **7 safe tenant-scoped resources** (including `milestone://knowledge/document/{documentId}` `ResourceTemplate` with listing + completion), and **4 reusable prompts** (`analyze_document`, `research_assistant`, `summarize_material`, `knowledge_base_qa`).
  - `httpHandler.ts` + `supabase/functions/mcp-server/index.ts` + `mcp/http.mjs`: Dual Streamable HTTP adapters (stateless Supabase JWT Edge Function + stateful local Node server) with CORS, `256 KB` payload limits (`413`), sliding-window per-user rate limits (`429` with `Retry-After`), session ownership checks (`403`), and zero secret leakage.
  - `mcp/stdio.mjs` + `mcp/localRuntime.mjs`: Desktop-compatible `StdioServerTransport` CLI (`npm run mcp:stdio`) with strict `stderr` logging so `stdout` stays clean JSON-RPC, supporting `MILESTONE_USER_JWT` Supabase RLS or offline deterministic mode.
- **UI & Documentation (`SettingsPage.jsx`, `DocsPage.jsx`, `docs/MCP_SERVER.md`):**
  - Added copyable Streamable HTTP and `stdio` MCP client snippets (`mcpServers` JSON) to `SettingsPage.jsx`, Endpoint 7 reference to `DocsPage.jsx`, and full protocol documentation in `docs/MCP_SERVER.md`.
- **Verification:** Connected real external `@modelcontextprotocol/sdk/client` instances (`StreamableHTTPClientTransport` and live subprocess `StdioClientTransport`) in `tests/mcp/mcpServer.test.ts` and `tests/mcp/mcpStdioE2E.test.ts` (`20` test files, `46` tests passing, `tsc --noEmit` passing, `oxlint` `0` warnings/`0` errors, `vite build` passing cleanly).

### Phase 6: External MCP Client & Controlled Agent Loop
- **Database Schema (`supabase/migrations/20261211030000_mcp_client_agent.sql`):**
  - Added `public.mcp_server_connections` (owner RLS, endpoint metadata, `discovered_tools` JSONB, `trust_mode`: `ask_every_time` | `trusted_read_only` | `trusted_all` | `disabled`), `public.mcp_server_secrets` (strictly isolated with `REVOKE ALL FROM anon, authenticated, PUBLIC; GRANT ALL TO service_role`), and `public.agent_tool_executions` audit log.
- **SSRF Protection, External MCP Discovery & Schema Validation (`_shared/core/agent/security.ts`, `_shared/mcp/clientService.ts`):**
  - Connects to external Streamable HTTP MCP servers via official `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport` + `CfWorkerJsonSchemaValidator` (`eval`-free CSP compatibility).
  - Enforces SSRF protection (`validateExternalMcpUrl`: HTTPS required in cloud, blocks loopback/private/link-local CIDRs and numeric IP obfuscations, same-origin redirects), strips prompt-injection directives from tool descriptions, validates invocation arguments via `@cfworker/json-schema` `Validator`, bounds and redacts `<tool_output untrusted_data="true">`, and handles timeouts cleanly.
- **Unified Tool Registry & Controlled Agent Orchestrator (`_shared/core/agent/`, `_shared/services/agentToolsService.ts`, `geminiProvider.ts`, `aiWorkflows.ts`, `mcp-client/`):**
  - Registered **6 internal tools** (`analyze_study_pacing`, `search_knowledge_base`, `list_user_documents`, `retrieve_document_chunks`, `inspect_knowledge_graph`, `get_token_usage_summary`) alongside dynamically discovered external MCP tools under qualified Gemini-safe names (`mcp_<server>__<tool>`).
  - Upgraded `GeminiProvider` with native `functionDeclarations` + `functionCall`/`functionResponse` support and OpenAPI schema sanitization (`sanitizeSchemaForGemini`).
  - Added intent gate (`shouldInvokeAgentLoop`) so casual chat incurs zero extra tool tokens/latency, bounded iteration/tool-call caps, duplicate-loop breaker, idempotent-read-only retries, `confirmation_required` pause/resume gates, `tool_tokens` accounting, and Supabase Edge Function `mcp-client`.
- **UI & Documentation (`SettingsPage.jsx`, `McpServersPanel.jsx`, `useMcpClient.js`, `ChatPage.jsx`, `useChat.js`, `DocsPage.jsx`, `docs/MCP_CLIENT_AGENT.md`):**
  - Added External MCP Server management panel & audit execution viewer in Settings (`/settings`), live status indicator + interactive **Approve & Run Tool / Deny Tool** confirmation cards + expandable step-by-step agent traces in Mentor Chat (`/roadmap/:id/chat`), Endpoint 8 documentation in `/docs`, and `docs/MCP_CLIENT_AGENT.md`.
- **Verification:** Added `tests/mcp/mcpClientDiscovery.test.ts` and `tests/agent/agentOrchestrator.test.ts` (`22` test files, `55` tests passing, `tsc --noEmit` passing, `oxlint` `0` warnings/`0` errors, `vite build` passing cleanly).

### Phase 7: Observability, Evaluation Dataset & Reproducible Benchmarks
- **Database Schema (`supabase/migrations/20261211040000_observability_benchmarks.sql`):**
  - Extended `public.token_usage_logs` with `status` (`success | error | partial`), `retry_count`, and `error_message` (paired with legacy-column fallback in `recordTokenUsage` and updated user wipe in `useSettings.js`).
  - Added `public.evaluation_runs` persisting reproducible baseline-vs-optimized JSON snapshots under owner RLS + `REVOKE ALL FROM anon, PUBLIC`.
- **IR Metrics & Deterministic Evaluation Harness (`supabase/functions/_shared/core/evaluation/`):**
  - `metrics.ts`: `computeRecallAtK`, `computeMrr`, `computeNdcgAtK`, `evaluateCitationCoverage` (validates `[n]` syntax & catches hallucinated citations on insufficient evidence), and `evaluateAnswerFaithfulness` (fact recall, forbidden claim traps, extractive term grounding).
  - `dataset.ts` & `runner.ts`: Repeatable `v1.0.0` dataset (`5` documents, `7` queries across basic factual, exact symbol `ERR_TOKEN_BUDGET_EXCEEDED`, policy `SEC-104`, multi-doc synthesis, multi-hop GraphRAG `JwtVerifier -> RevocationList -> QuotaThrottle`, ambiguous query, and strict Mars insufficient-evidence abstention) + `4` Controlled Agent / MCP trust-gate scenarios + `4` Token optimization benchmarks.
  - Measured results (`npm run evaluate`): Adaptive Hybrid+GraphRAG achieved `meanRecallAt3 = 1.0`, `meanMrr = 1.0`, `meanNdcgAt3 = 1.0`, `100%` citation coverage, **`100%` faithfulness** (vs. `66.7%` Naive Fixed-Vector Baseline, **`+33.3%`** lift), **`100%` abstention accuracy** (vs. `0%` Baseline, **`+100%`** lift), and `100%` GraphRAG multi-hop path discovery (`6` paths), alongside `4/4` (`100%`) agent trust-gate passes and `44.8%` token savings (`benchmark.ts`).
- **Observability Aggregation, Edge API & `/analytics` Dashboard:**
  - Created `supabase/functions/_shared/services/observabilityService.ts` (`aggregateRetrievalAnalytics`, `aggregateAgentObservability`, `buildPlatformObservabilityBundle`, `persistEvaluationRun`), wired `retry_count` & stream interruption/error logging in `aiWorkflows.ts`, and upgraded `token-analytics` (`observability`, `evaluate`, `summary`, `benchmark`).
  - Upgraded `/analytics` (`TokenAnalyticsPage.jsx` + `useTokenAnalytics.js`) into a 4-tab workbench (**LLM & Tokens**, **Retrieval & GraphRAG**, **Agent & MCP Health**, **Evaluation Suite** with interactive **Run full evaluation** runner) and added [docs/OBSERVABILITY_BENCHMARKS.md](docs/OBSERVABILITY_BENCHMARKS.md) + `DocsPage.jsx` sync.
- **Verification:** Added `tests/core/evaluationMetrics.test.ts`, `tests/services/observability.test.ts`, and `tests/services/evaluationRunner.test.ts` (`25` test files, `63` tests passing offline, `tsc --noEmit` passing, `oxlint` `0` warnings/`0` errors across `115` files, `vite build` passing cleanly).

### Phase 8: Security Hardening & Production Readiness Verification
- **Postgres Privilege & RLS Tightening (`supabase/migrations/20261211050000_security_hardening.sql`):**
  - Revoked legacy schema-wide `anon`/`PUBLIC` privileges (`TABLES`, `SEQUENCES`, `FUNCTIONS`, `SCHEMA`, and `ALTER DEFAULT PRIVILEGES`) introduced by `20261120000001_grant_permissions.sql` and `20261120000002_add_email_to_profiles.sql`.
  - Restored explicit least-privilege grants solely to `authenticated` and `service_role`, reaffirmed `mcp_server_secrets` isolation, added explicit `WITH CHECK` policies on profile/stats/settings/roadmap/milestone mutations, and locked `search_path` on triggers and `hybrid_search_chunks` / `traverse_knowledge_graph`.
- **Edge Payload Limits, Safe Errors, SSRF & Header Hardening (`_shared/core/requestSecurity.ts`, `_shared/security.ts`, `_shared/core/agent/security.ts`, `vercel.json`):**
  - Extracted streaming byte-capped `readJsonObjectWithLimit()` (`256 KB` default, `1 MB` on `knowledge-base` -> `413 Payload Too Large`), `buildHardenedCorsHeaders()` (`X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Vary: Origin`), and `handleEdgeError()` credential-redacted error mapper across all Edge Functions (`gemini-proxy`, `chat-mentor`, `estimate-duration`, `generate-roadmap`, `knowledge-base`, `token-analytics`, `mcp-client`, `send-push-notification`, plus `httpHandler.ts` redaction & `429 Retry-After: 60`).
  - Strengthened `validateExternalMcpUrl()` against octal/shorthand IPv4 (`0177.0.0.1`, `127.1`), uncompressed IPv6 loopback (`0:0:0:0:0:0:0:1`), NAT64 (`64:ff9b::`), and zero-width Unicode + boundary-tag prompt injection in tool descriptions/outputs; added `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security` headers in `vercel.json` and documented controls in [docs/SECURITY_RELIABILITY.md](docs/SECURITY_RELIABILITY.md).
- **Verification:** Added `tests/security/phase8Hardening.test.ts` covering 20 SSRF attack vectors, prompt-injection fencing, streaming `413` limits, CORS/error redaction, cross-tenant MCP/document isolation, and SQL migration invariants (`26` test files, `68` tests passing offline, `tsc --noEmit` passing, `oxlint` `0` warnings/`0` errors across `117` files, `vite build` + client secret scan clean).

---

### Phase 9: Documentation Synchronization & GitHub Repository Polish
- **Complete Technical Documentation (`docs/`):** Added [docs/ADAPTIVE_RAG_GRAPHRAG.md](docs/ADAPTIVE_RAG_GRAPHRAG.md), [docs/TOKEN_OPTIMIZATION.md](docs/TOKEN_OPTIMIZATION.md), and [docs/API_AND_DEPLOYMENT.md](docs/API_AND_DEPLOYMENT.md) alongside [docs/MCP_SERVER.md](docs/MCP_SERVER.md), [docs/MCP_CLIENT_AGENT.md](docs/MCP_CLIENT_AGENT.md), [docs/OBSERVABILITY_BENCHMARKS.md](docs/OBSERVABILITY_BENCHMARKS.md), and [docs/SECURITY_RELIABILITY.md](docs/SECURITY_RELIABILITY.md).
- **GitHub Repository Readiness:** Added [LICENSE](LICENSE) (MIT), [CONTRIBUTING.md](CONTRIBUTING.md), [`.github/ISSUE_TEMPLATE/bug_report.yml`](.github/ISSUE_TEMPLATE/bug_report.yml), [`.github/ISSUE_TEMPLATE/feature_request.yml`](.github/ISSUE_TEMPLATE/feature_request.yml), and [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md), and synchronized [README.md](README.md) (documentation index + `mcp/stdio.mjs` quickstart), [PRODUCT.md](PRODUCT.md), and [`DocsPage.jsx`](src/pages/DocsPage.jsx).
- **Scope Note:** Surface A (CloudCamp Bangladesh external presentation materials) skipped per explicit user direction; engineering documentation (Surface B) and GitHub repository materials (Surface C) are fully synchronized.

### Blueprint Studio Release (Curriculum Creator, Branded QR Sharing & Public Learner Workspaces)
- **Database Schema & Privacy Boundary (`supabase/migrations/20261212000000_blueprint_studio.sql`):**
  - Created `public.studio_blueprints` (creator RLS) & `public.studio_milestones` (stable UUIDs, JSONB objectives/topics/resources/activities), plus `roadmaps.source_blueprint_id` / `milestones.source_studio_milestone_id` enrollment mapping and account wipe cleanup in `useSettings.js`.
  - Added `SECURITY DEFINER` RPC `public.get_public_blueprint(p_slug TEXT)` returning published curriculums cleanly to unauthenticated visitors without exposing creator email/UUID or granting direct `SELECT` on studio tables to `anon`.
- **AI Generation, Single-Stage Rewrite & Live Link Probe (`supabase/functions/_shared/services/studioWorkflows.ts`, `supabase/functions/studio-ai/index.ts`, `src/lib/studioApi.js`):**
  - Added `generateStudioBlueprintWorkflow`, `regenerateStudioMilestoneWorkflow`, and `rebalanceLearnerBlueprintWorkflow` alongside SSRF-guarded HTTP link verification (`verifyAndFilterStudioResources`), stripping broken (`404`), placeholder, or non-public URLs before presenting recommendations.
- **Branded QR Code Engine (`src/lib/brandedQr.js`, `BrandedQrModal.jsx`):**
  - Generates `1024x1024` Error Correction Level `H` QR PNGs encoding exact `/blueprint/:slug` links with Milestone AI's official emblem (`public/icons/pwa-512x512.png`) centered inside a protective white halo (`logoBoxFraction: 0.21`), scan-verified programmatically via `jsqr` in automated tests.
- **Creator Studio, Editor, Exact Preview & Public View (`BlueprintStudioPage.jsx`, `BlueprintEditorPage.jsx`, `MilestoneEditorCard.jsx`, `BlueprintCurriculumView.jsx`, `PublicBlueprintPage.jsx`, `useBlueprintStudio.js`, `usePublicBlueprint.js`):**
  - Added authentication-gated Creator Dashboard (`/studio`), Manual + AI-Assisted Editor (`/studio/new`, `/studio/:id`) with drag-and-drop & accessible milestone reordering, Exact Learner Preview (`?view=preview`), Publish/Unpublish lifecycle, and zero-login Public Page (`/blueprint/:slug`) featuring explicit **"Add to My Curriculum"** confirmation prompts, duplicate import detection (**Already Added to My Curriculum** + direct **Open in Curriculum**), and login-gated **Progress Tracking**, **AI Mentor**, and **AI Rebalancing** preserving post-login/signup/Google OAuth return redirects (`?addPrompt=1` across `AuthContext.jsx`, `AuthPage.jsx`, `DashboardPage.jsx`) into standard Curriculum Overview `roadmaps` / `milestones` / `deliverables` / `resources` rows completely independent of creator master blueprints.
- **Verification:** Added `tests/studio/brandedQr.test.ts`, `tests/studio/studioWorkflows.test.ts`, and `tests/studio/curriculumImport.test.ts` (`29` test files, `75` tests passing, `tsc --noEmit` passing, `oxlint` `0` warnings/`0` errors across `132` files, `vite build` PWA build passing).

---

## In Progress
- None (Phases 0–9 and Blueprint Studio complete).

---

## Pending Roadmap

- *(Deferred by user)* Surface A: External presentation materials package (when needed)
