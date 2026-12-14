# Developer Setup, Configuration, CI/CD & Troubleshooting Guide

> **Status:** `[IMPLEMENTED — CURRENT PRODUCTION ARCHITECTURE]` · Covers exact environment variables, Supabase & Vercel configuration, developer workflows, offline tests, and operational troubleshooting.

---

## 1. Environment Variables Reference

### A. Frontend / Vite Variables (`.env.local` — Embedded in Client Bundle)

Copied from [`.env.example`](../.env.example). **Never store private keys (`GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PRIVATE_KEY`) in any `VITE_*` variable.**

| Variable | Required | Default / Source | Purpose |
|---|---|---|---|
| `VITE_SUPABASE_URL` | Yes | Falls back to configured project URL in `src/lib/supabase.js` | Public Supabase REST & Auth API URL |
| `VITE_SUPABASE_ANON_KEY` | Yes | Publishable anon key in `src/lib/supabase.js` | Public RLS-restricted client key (explicitly rejected by Edge Functions; user JWT required) |
| `VITE_VAPID_PUBLIC_KEY` | Optional | Falls back cleanly in `src/lib/pushConfig.js` | Public P-256 key used by browser `PushManager.subscribe()` |

### B. Supabase Edge Function Secrets (`npx supabase secrets set`)

| Secret / Env Variable | Used By | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | `gemini-proxy`, `chat-mentor`, `estimate-duration`, `generate-roadmap`, `knowledge-base`, `studio-ai`, `mcp-server` | Google AI Studio Free Tier key. Never shipped to browser clients. |
| `SUPABASE_URL` | Auto-injected on Supabase Cloud (`_shared/security.ts`) | Edge-to-Postgres Auth/REST endpoint |
| `SUPABASE_SERVICE_ROLE_KEY` | Auto-injected (`_shared/security.ts`, `mcp-client`, `token-analytics`, `usageLedger.ts`) | Used strictly server-side after validating caller JWT, reading `mcp_server_secrets`, and writing telemetry/eval snapshots |
| `SUPABASE_ANON_KEY` | Auto-injected (`_shared/security.ts`) | Rejected if submitted as a fake user Bearer token (`401`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | `send-push-notification` | Required for VAPID signed Web Push (`500` if missing on push endpoints) |
| `VAPID_SUBJECT` | `send-push-notification` | Contact URI for VAPID headers (defaults to `mailto:support@milestonegen.vercel.app`) |
| `ALLOWED_EXTRA_ORIGINS` | `_shared/security.ts`, `_shared/mcp/httpHandler.ts` | Optional CSV of extra `https://` or `http://localhost:*` origins permitted by Edge CORS |
| `ALLOW_LOCAL_MCP_HTTP` | `mcp-client`, `gemini-proxy`, `chat-mentor` | Local dev/test only (`"true"` permits `http://localhost` external MCP targets cleanly blocked in production) |
| `MILESTONE_DEFAULT_MODEL`, `MILESTONE_CHAT_MODEL`, `MILESTONE_PRO_MODEL`, `MILESTONE_DISABLED_MODELS` | `_shared/core/models.ts` (`buildRouterOverridesFromEnv`) | Optional runtime overrides for `DefaultModelRouter` active model preferences/disables |

### C. Local Node 24 MCP Runtime Variables (`mcp/stdio.mjs` & `mcp/http.mjs`)

Loaded automatically via [`mcp/localRuntime.mjs`](../mcp/localRuntime.mjs) from `.env.local` and `.env` without overriding explicit shell variables:

| Variable | Applies To | Default / Purpose |
|---|---|---|
| `MILESTONE_USER_JWT` | `mcp:stdio`, `mcp:http` | Signed-in Supabase user access token so local tools execute under RLS |
| `MILESTONE_MCP_USER_ID` | `mcp:stdio` *(fallback)* | Optional explicit user ID when paired with `SUPABASE_SERVICE_ROLE_KEY` in trusted local dev |
| `MILESTONE_ROUTING_MODE` | `mcp:stdio`, `mcp:http` | `auto` (default), `eco`, `balanced`, or `pro` |
| `MILESTONE_TOKEN_OPTIMIZATION` | `mcp:stdio`, `mcp:http` | Set `"false"` to disable `AdaptiveTokenManager` optimization locally |
| `MILESTONE_MCP_HOST`, `MILESTONE_MCP_PORT`, `MILESTONE_MCP_HTTP_TOKEN` | `mcp:http` | Bind address (`127.0.0.1`), port (`8787`), and optional static Bearer guard for local HTTP server |

---

## 2. Infrastructure, Deployment & CI Architecture

### Supabase Project Configuration (`supabase/config.jsonc`)

- **Database Engine:** PostgreSQL `17`, migration runner enabled, extensions `"uuid-ossp"` and `vector` (`pgvector`).
- **Auth (`GoTrue`):**
  - `site_url`: `https://milestonegen.vercel.app` with allowlisted redirect patterns (`milestonegen.vercel.app/**`, `localhost:5173/**`, `localhost:4173/**`).
  - `jwt_expiry`: `3600` seconds; refresh token rotation enabled (`10s` reuse interval); minimum password length `8`; email confirmations required (`1h` `8`-digit OTP using GoTemplates in `supabase/templates/confirmation.html` & `recovery.html`).
  - External providers active: **Google OAuth** (`google.enabled: true`); TOTP MFA enrollment & verification enabled; anonymous sign-ins, SMS, Web3, Apple, and third-party external providers disabled.
- **Storage & Edge Runtime:** `50MiB` file size cap, private `knowledge-files` bucket, Deno v2 `per_worker` Edge runtime policy.

### Vercel Hosting & Security Headers (`vercel.json`)

- **Security Headers Applied to `/.*`:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
- **PWA Freshness Headers:** `/sw.js` enforces `Cache-Control: no-cache, no-store, must-revalidate` and `Service-Worker-Allowed: /` so service worker updates deploy without sticky stale cache traps.
- **SPA Rewrites:** Rewrites all routes to `/index.html` while explicitly excluding static assets, icons, `sw.js`, `manifest.webmanifest`, `favicon.svg`, and `workbox-*.js`.

### GitHub Actions Continuous Integration (`.github/workflows/ci.yml`)

Triggered automatically on every `push` and `pull_request` to `main` on `ubuntu-latest` (`Node.js 24`):
1. `npm ci`
2. `npm run lint` (`oxlint` across `150` files)
3. `npm run typecheck` (`tsc --noEmit`)
4. `npm test` (`vitest run` — 29 files, 75 offline tests via `MockLLMProvider`)
5. `npm run build` (`vite build` + `injectManifest` PWA bundle)

> **Scope Note:** GitHub CI validates JS/TS frontend, core modules, services, Vitest tests, and Vite PWA output. Supabase Edge Function deployment (`supabase functions deploy ... --no-verify-jwt`) and SQL migration execution (`supabase db push`) are performed via Supabase CLI / Dashboard.

---

## 3. Developer Setup Guide

### Prerequisites
- **Node.js `>= 22.18`** (tested on `v24.22.0`) and `npm >= 9`
- Free **Supabase** project + Free **Google AI Studio** Gemini API key

### Step-by-Step Local & Cloud Bootstrap

```bash
# 1. Clone and install dependencies
git clone https://github.com/Aw4k3/MileStoneAI.git
cd MileStoneAI
npm install

# 2. Configure frontend environment
cp .env.example .env.local
# Populate VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and optional VITE_VAPID_PUBLIC_KEY

# 3. Apply all 12 PostgreSQL migrations chronologically
npx supabase db push
# Or execute supabase/migrations/20261120000000_*.sql through 20261212000000_*.sql in SQL Editor

# 4. Set Edge Function secrets and deploy all 10 Edge Functions
npx supabase secrets set GEMINI_API_KEY=your-google-ai-studio-key
npx supabase functions deploy gemini-proxy chat-mentor estimate-duration generate-roadmap knowledge-base token-analytics mcp-server mcp-client studio-ai send-push-notification --import-map supabase/functions/deno.json --no-verify-jwt

# 5. Start local Vite development server (http://localhost:5173)
npm run dev
```

---

## 4. Testing, Benchmarks & Troubleshooting Playbook

### Automated Test & Evaluation Suite (`29` Files / `75` Tests)

| Test Category | Files | What Is Verified Offline |
|---|---|---|
| **Core Models, Routing, Validation & Errors** | `tests/core/{models,validation,errorsAndLogger,tokenEstimator,promptTemplates,contextOptimizer,benchmark}.test.ts` | Retired model filtering, `Auto`/`Eco`/`Balanced`/`Pro` selection, URL sanitization, secret log redaction, `usageMetadata` parsing, `44.8%` token reduction |
| **RAG, GraphRAG & Phase 7 Evaluation** | `tests/core/{chunking,ragRouting,graphExtractor,graphRetriever,evaluationMetrics}.test.ts`, `tests/services/{ragService,graphRagService,observability,evaluationRunner}.test.ts` | All 4 chunking modes, intent routing, bidirectional graph traversal, `Recall@3`/`MRR`/`nDCG@3` metrics, `100%` faithfulness & `100%` abstention evaluation (`npm run evaluate`) |
| **LLM Providers & Workflows** | `tests/services/{aiWorkflows,geminiFailover,geminiEmbed,usageLedger}.test.ts`, `tests/client/geminiClient.test.ts` | Multi-model failover, batch 768d embeddings, SSE chunk parsing, missing column fallback |
| **MCP Server, Client & Agent** | `tests/mcp/{mcpServer,mcpStdioE2E,mcpClientDiscovery}.test.ts`, `tests/agent/agentOrchestrator.test.ts` | Real `StreamableHTTPClientTransport` & subprocess `StdioClientTransport`, SSRF blocking, `ask_every_time` pauses, bounded loops |
| **Security & Hardening** | `tests/security/phase8Hardening.test.ts` | 20 SSRF IP obfuscation cases, prompt-injection fencing, streaming `413` caps, CORS allowlist, SQL `anon` grant revocation checks |
| **Blueprint Studio & Branded QR** | `tests/studio/{brandedQr,studioWorkflows,curriculumImport}.test.ts` | Real `jsqr` scan decoding of `1024px` EC-H branded PNG, live URL verification filtering, atomic curriculum cloning |

### Common Troubleshooting Scenarios

| Symptom / Error | Likely Cause | Resolution |
|---|---|---|
| `401 Unauthorized` from Edge Functions | Caller sent `VITE_SUPABASE_ANON_KEY` instead of an authenticated session `access_token` | Sign in via `/auth`; `requireAuthenticatedUser()` explicitly blocks `anon` and `sb_publishable_*` tokens |
| `413 Payload Too Large` on Edge call | Request exceeds `256 KB` (`1 MB` on `knowledge-base`) | Split huge documents cleanly or shorten oversized chat histories |
| `429 Too Many Requests` (`Retry-After: 60`) | Exceeded per-user 60s window limit (`15–45 req/min`) OR Gemini AI Studio free-tier RPM cap | Wait 60s, switch Settings Routing Mode to `Eco`, or let `DefaultModelRouter` cascade across models |
| External MCP registration rejected | HTTP URL instead of HTTPS, private IP/localhost, or `.internal`/`.local` host | Use public `https://` endpoint; for local MCP dev tests, set `ALLOW_LOCAL_MCP_HTTP=true` in local Supabase Edge env only |
| Studio AI removed suggested links | Server-side `verifyAndFilterStudioResources()` dropped HTTP 404/timeout or private URLs | Normal anti-hallucination behavior; creators can attach verified URLs manually in `/studio/:id` |
| Deprecated model 404 error | Manual `MILESTONE_*_MODEL` env override points to retired `gemini-2.0-*` or `text-embedding-004` | Remove stale override or select active catalog ID (`gemini-3.5-flash`, `gemini-3-flash-preview`, `gemini-embedding-001`) |
