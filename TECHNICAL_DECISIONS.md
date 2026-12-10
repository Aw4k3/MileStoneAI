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
