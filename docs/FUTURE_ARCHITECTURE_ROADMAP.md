# Future Architecture & Technical Evolution Roadmap

> **IMPORTANT STATUS DISTINCTION (`[PLANNED — NOT YET IMPLEMENTED]`):**
> All architectures described in this document are **proposed future engineering designs** for upcoming product iterations. They are **not yet active in production**, and no production code claims these capabilities exist today. Each section explicitly documents the **Current Baseline (Verified in Source)** alongside the **Proposed Target Design**.

---

## Summary Matrix: Current V1 vs. Planned V2 Architecture

| Domain | Current V1 Status (`[Implemented]`) | Proposed V2 Target (`[Planned — Not Implemented]`) | Primary Integration Anchor |
|---|---|---|---|
| **A. Centralized System Prompts** | `STABLE_MENTOR_PREFIX` & templates in `_shared/core/promptTemplates.ts`; `studioWorkflows.ts` & `ragService.ts` hold workflow prompts inline | Immutable versioned `prompt_registry` DB/repo table, 5-layer hierarchical composition, semantic semver rollout & rollback, `prompt_version` telemetry tag | `_shared/core/promptTemplates.ts`, `token_usage_logs` |
| **B. RBAC & Expanded OAuth** | Email/password (`8+` chars), Google OAuth, TOTP config (`config.jsonc`), per-row `auth.uid()` RLS (`anon`/`authenticated`/`service_role`) | `public.user_roles` (`learner`, `creator`, `moderator`, `admin`), JWT custom access token claims, `has_role()` RLS, GitHub/OIDC PKCE federation | `supabase/config.jsonc`, `AuthContext.jsx`, `_shared/security.ts` |
| **C. Strict AI Guardrails** | System-prompt lock (`promptTemplates.ts`), SSRF + tool fence (`agent/security.ts`), confidence abstention (`reranker.ts`) | 3-stage centralized middleware (`pre-flight` input/PII screen -> `in-flight` hierarchy lock -> `post-flight` schema & groundedness audit) across all 10 Edge Functions + `guardrail_events` | `_shared/core/requestSecurity.ts`, `aiWorkflows.ts`, `studioWorkflows.ts` |
| **D. Blueprint Generation Caching** | **None.** Zero response/blueprint cache (`only` RAG document SHA-256 dedup & implicit Gemini prefix token reporting exist) | Canonical `sha256` normalized key cache (`public.blueprint_cache` / optional Upstash free-tier KV + explicit Gemini `cachedContents`), TTL, single-flight concurrency lock | `aiWorkflows.ts`, `studioWorkflows.ts`, `geminiProvider.ts` |
| **E. Intelligent Model Routing V2** | `DefaultModelRouter` V1 + `MODEL_CATALOG` across **Google Gemini only** (`gemini-3.5-flash` / `lite` / `3-flash` / `3.1-pro`) | Multi-provider `LLMProvider` adapters (Gemini + Groq / OpenRouter free models / local Ollama / WebGPU), live quota/latency scoring & circuit breaker | `_shared/core/models.ts`, `_shared/core/llm/*` |
| **F. Observability & Tracing V2** | Per-isolate `createLogger()`, Postgres telemetry (`token_usage_logs`, `retrieval_events`, `agent_tool_executions`, `evaluation_runs`) | End-to-end W3C `traceparent` distributed tracing, OTLP free-tier sink export, global Redis/Postgres rate limits, SLO alerting & `/analytics` trace flamegraphs | `observabilityService.ts`, `errors.ts`, `TokenAnalyticsPage.jsx` |

---

## A. Centralized System Prompt Architecture (`[Planned]`)

### Current Baseline vs. Gap
Currently, core mentor, title, duration, and micro-quiz prompts reside in [`_shared/core/promptTemplates.ts`](../supabase/functions/_shared/core/promptTemplates.ts) using static exports like `STABLE_MENTOR_PREFIX`, while Studio blueprint prompts (`studioWorkflows.ts`) and RAG query rewrite prompts (`queryRouter.ts`, `graphExtractor.ts`) live inside their respective modules without a unified semantic version string, rollback table, or governance ledger.

### Proposed Target Design

1. **5-Layer Prompt Composition Hierarchy:**
   - **Layer 1 — Global Platform Policy (Immutable Prefix):** Identity, formatting constraints, citation honesty rule, zero-secret-echo rule.
   - **Layer 2 — Safety & Untrusted-Data Boundary:** XML data fences (`<retrieved_context untrusted_data="true">`, `<tool_output untrusted_data="true">`) and override suppression directives.
   - **Layer 3 — Workflow Task Contract:** Structured schema expectations for `compile_pathway`, `generate_blueprint`, `mentor_chat`, `micro_quiz`, `rebalance`, or `summarization`.
   - **Layer 4 — Agent / Persona Directive:** Socratic `tutor`, strict `coach`, or `peer` framing (or future specialized reviewer agents).
   - **Layer 5 — Dynamic Bounded State:** User goal, progress %, memory summary, retrieved citations (strictly sandboxed in data delimiters).

2. **Prompt Versioning, Storage & Governance (`public.prompt_versions` + Git Seed):**

```mermaid
flowchart LR
    GitDefs["Git Versioned Seed<br/>_shared/core/prompts/*.ts"] -->|"Deploy Sync"| Registry["Postgres prompt_registry<br/>(prompt_key, version, checksum, status)"]
    Caller["aiWorkflows / studioWorkflows / mcp-server"] -->|"resolvePrompt(key, envPin)"| Compiler["Hierarchical Prompt Compiler<br/>L1 Policy + L2 Fence + L3 Task + L4 Persona + L5 Context"]
    Compiler -->|"Stable Prefix + prompt_version tag"| LLM["LLMProvider"]
    LLM -->|"usage + prompt_version"| Ledger["token_usage_logs.optimization_metadata"]
```

- **Prompt Versioning & Rollback:** Each edit increments semantic version (`mentor.system@2.1.0`), keeps immutable hash `sha256`, supports `canary` / `active` / `deprecated` states, and logs `prompt_version` into `token_usage_logs.optimization_metadata` so `/analytics` compares answer faithfulness and token consumption across versions.

---

## B. Role-Based Access Control (RBAC) & Expanded OAuth (`[Planned]`)

### Current Baseline vs. Gap
- **Auth Providers Active Today:** Email/Password (`8`+ char min, `1h` verification OTP) and **Google OAuth** (`supabase/config.jsonc` `auth.external.google.enabled: true`, TOTP MFA configured). GitHub, Azure, Apple, and enterprise OIDC are **not enabled**.
- **Access Control Today:** Flat tenant ownership RLS (`auth.uid() = user_id` / `creator_id`). There are no `admin`, `moderator`, or tier-differentiated `creator` / `learner` application roles (`user_roles` does not exist).

### Proposed Target Design

1. **Role & Permission Matrix (`public.user_roles` + `public.role_permissions`):**
   - `learner`: Enroll/clone public blueprints, run study roadmaps, AI Mentor, Knowledge Base, and personal external MCP servers.
   - `creator`: Create, publish, update, unpublish, and view anonymized aggregate enrollment counts on Studio blueprints.
   - `moderator`: Review flagged public blueprints (`/blueprint/:slug`) for dead/malicious links, abusive content, or policy violations without altering user progress rows.
   - `admin`: Manage global model routing policies (`routing_policies`), prompt registry releases, guardrail rule updates, and platform-wide observability health.

2. **OAuth 2.0 / PKCE Federation & JWT Claim Propagation Sequence:**

```mermaid
sequenceDiagram
    actor User
    participant App as React AuthPage
    participant GoTrue as Supabase Auth (PKCE + OAuth Providers)
    participant Hook as Auth Custom Access Token Hook
    participant Edge as Edge Middleware requirePermission()
    participant PG as Postgres RLS (has_role())

    User->>App: Sign in with Google / GitHub / OIDC SSO
    App->>GoTrue: PKCE Authorization Code + code_verifier
    GoTrue->>Hook: Execute JWT customization hook
    Hook-->>GoTrue: Stamp app_role & scopes claims (default: "learner")
    GoTrue-->>App: Signed Access JWT + Rotating Refresh Token
    App->>Edge: Request with Bearer JWT
    Edge->>Edge: requirePermission("studio:publish" | "admin:prompts")
    Edge->>PG: Query under RLS checking public.has_role(auth.uid(), 'creator')
```

- **Scopes & Edge Security:** Minted MCP client tokens in future iterations will bind explicit OAuth-style scopes (`mcp:read`, `mcp:chat`, `mcp:kb:write`) checked inside `serverFactory.ts` alongside existing RLS boundaries.

---

## C. Strict Centralized AI Guardrails (`[Planned]`)

### Current Baseline vs. Gap
Currently, protections exist in pockets: `promptTemplates.ts` instructs the Mentor to stay on-topic, `core/agent/security.ts` filters zero-width characters & wraps `<tool_output>` / `<retrieved_context>`, `validation.ts` clamps numeric outputs, and `studioWorkflows.ts` verifies URLs. However, non-agent endpoints (`generate-roadmap`, `estimate-duration`, `studio-ai`, `summarize_content`) share no unified input toxicity/PII firewall or post-generation policy/hallucination validator.

### Proposed Target Design: 3-Stage Central Guardrail Middleware

```mermaid
flowchart LR
    Req["User / API Input"] --> Pre["Stage 1: Pre-Flight Filter<br/>• Length & encoding check<br/>• Secret & PII regex redaction<br/>• Deterministic + classifier injection screen"]
    Pre -->|"Allow / Sanitize"| CoreExec["Stage 2: In-Flight Scope Enforcement<br/>• Hierarchical prompt framing<br/>• Agent tool whitelist & trust gate<br/>• Strict token/iteration caps"]
    Pre -->|"Block (Policy / Secret Leak)"| AuditBlock["Log guardrail_events -> Safe 400"]
    CoreExec --> Post["Stage 3: Post-Flight Output Validator<br/>• Strict Zod JSON schema validation<br/>• Unverified citation [n] detector<br/>• System prompt leak scan"]
    Post -->|"Verified"| Resp["Deliver SSE / JSON Response"]
    Post -->|"Violation"| Fallback["Safe Abstention / Re-prompt"]
```

- **Agent Scope Enforcement:** Every Mentor persona (`tutor`, `coach`, `peer`) and Studio generator runs inside an explicit task-capability boundary; out-of-domain code execution or credential solicitation triggers deterministic refusal without consuming streaming tokens.
- **Hallucination & Citation Integrity Gate:** Promotes the offline `evaluateCitationCoverage()` / `evaluateAnswerFaithfulness()` checks (`_shared/core/evaluation/metrics.ts`) into lightweight online runtime assertions across Knowledge Base QA and Blueprint Studio resource outputs.
- **Monitoring:** Logs violations cleanly (without storing raw sensitive PII secrets) into `public.guardrail_events` (`rule_id`, `stage`, `action_taken`, `endpoint`, `created_at`) visible to admins.

---

## D. Caching Architecture for Blueprint Generation (`[Planned]`)

### Current Baseline vs. Gap
Verified in source: **zero response/blueprint cache exists today**. Identical calls to `compile_pathway`, `estimate-duration`, or `studio-ai` (`generate_blueprint`) re-run full Gemini generation and URL probing every time. (Only RAG document ingestion hashes content with SHA-256 to skip re-embedding.)

### Proposed Target Design

1. **Deterministic Canonical Cache Key:**
   ```text
   cache_key = sha256(
     normalizeGoal(goal) + "|" +
     difficulty + "|" +
     durationMonths + "|" +
     pacing + "|" +
     workflowType + "|" +       // "compile_pathway" | "studio_blueprint" | "estimate_duration"
     promptVersion + "|" +      // e.g. "blueprint@2.0.0"
     catalogPolicyVersion       // invalidates when active resource/routing rules upgrade
   )
   ```
2. **Two-Tier Free-Tier Storage Strategy:**
   - **Primary Store (`public.blueprint_cache` in Supabase Postgres):** Stores normalized JSON payload (`payload_json`), `hit_count`, `prompt_version`, `created_at`, `expires_at` (`TTL: 7 days` for general blueprints, `24 hours` for `studio-ai` responses because live external URLs decay), accessed via `service_role` inside `aiWorkflows.ts` and `studioWorkflows.ts`.
   - **Optional Ephemeral Hot Layer / Single-Flight Lock:** In-flight deduplication table/key (`status = 'computing'`, lock expiry `90s`) or optional Upstash Redis free tier so duplicate rapid clicks wait on or coalesce onto a single LLM call instead of firing concurrent quota-burning requests.
3. **Cache Invalidation, Bypass & Fallback Rules:**
   - **Bypass Conditions:** `{ forceRegenerate: true }`, user-specific `focusNotes` / custom milestone counts, or learner-specific `rebalance` (which depends on personal completed milestones).
   - **Invalidation Triggers:** `prompt_version` bump, resource URL health re-check failure on read (`revalidate-on-read`), or explicit admin cache flush.
   - **Failure Isolation:** Cache read/write errors log structured warnings and fall straight through to live `LLMProvider` execution with zero user-facing disruption.

---

## E. Intelligent Multi-Provider AI Model Routing V2 (`[Planned]`)

### Current Baseline vs. Gap
Currently `DefaultModelRouter` (`_shared/core/models.ts`) handles task & complexity routing solely across **Google Gemini (`GeminiProvider`)** plus `MockLLMProvider` for offline Vitest runs. When Google AI Studio enforces strict free-tier 429 RPM/RPD caps globally across all Gemini models, there is no cross-provider failover (`Groq`, `OpenRouter`, `HuggingFace`, local `Ollama` / `WebGPU`).

### Proposed Target Design

1. **Pluggable Free-Tier Multi-Provider Registry:**
   Implement new adapters satisfying the existing `LLMProvider` interface (`_shared/core/types.ts`) without breaking workflows:
   - `GeminiProvider` (primary long-context `1M`, multimodal & embedding-001)
   - `GroqFreeProvider` (ultra-low-latency streaming Llama/Qwen fallback on free quota)
   - `OpenRouterFreeProvider` (`:free` routed open-weight reasoning fallback)
   - `LocalOllamaProvider` (developer offline zero-quota development)
2. **Dynamic Health & Quota Circuit Breaker:**
   - Track rolling sliding-window error rates (`429`, `503`, `timeout`) and rolling EWMA time-to-first-token (TTFT) per `(provider, model_id)`.
   - Open circuit for `60s–300s` upon consecutive rate-limit failures, shifting `auto` routing seamlessly to healthy peer models while honoring capability requirements (`supportsJsonMode`, `supportsToolCalling`, `contextWindow`).
3. **Config-Driven Remote Policy (`public.routing_policies`):** Allow toggling provider weights, complexity thresholds, and per-tier budget ceilings cleanly without redeploying Edge Functions, recording `selected_provider`, `selection_reason`, and `fallback_chain_triggered` into `token_usage_logs`.

---

## F. Comprehensive Observability, Distributed Tracing & Monitoring V2 (`[Planned]`)

### Current Baseline vs. Gap
Today, Milestone AI persists strong structured metrics per user inside Postgres (`token_usage_logs`, `retrieval_events`, `agent_tool_executions`, `evaluation_runs`) surfaced on `/analytics`, while runtime logs use secret-redacted JSON stdout (`createLogger()`). However, logs across Edge Functions do not carry end-to-end **W3C `traceparent` correlation IDs**, there is no external dashboard/alerting integration when 429s or 500s spike globally, and rate limiting lives in per-isolate Maps.

### Proposed Target Design

1. **End-to-End Request Correlation (`trace_id` / `span_id`):**
   - Browser (`gemini.js` / `studioApi.js`) generates a W3C `traceparent` header on every Edge invocation.
   - Edge middleware creates root & child spans (`auth_verify`, `rag_retrieve`, `graph_traverse`, `llm_generate`, `mcp_external_call`, `http_link_audit`, `ledger_write`) with duration histograms and PII-scrubbed attributes.
2. **Centralized Telemetry Export (100% Free-Tier Options):**
   - Retain Postgres tables (`token_usage_logs`, `retrieval_events`, `agent_tool_executions`) for user-facing `/analytics`, while adding async batched OTLP JSON export (Grafana Cloud Free / Axiom Free / Highlight / Sentry Free Tier via `OTLP_ENDPOINT` Edge secret) for operator infrastructure monitoring.
3. **Globally Synchronized Rate Limiting & Alerting Rules:**
   - Move `rateWindowMap` & `SlidingWindowRateLimiter` to an atomic Postgres RPC / optional Upstash Redis sliding window so limits hold identically across all Edge isolates.
   - **Operational Alert Rules:** Trigger webhook alerts (Discord / Slack / Email) when `5xx` error rate exceeds `2%`, Gemini `429` exhaustion exceeds `15%` in 5 min, `studio-ai` link probe pass rate drops unexpectedly, or `guardrail_events` detects repeated injection probing.
