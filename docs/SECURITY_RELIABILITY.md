# Security, Tenant Isolation & Production Reliability

> Implemented across Phases 1–8 and hardened in **Phase 8** (`20261211050000_security_hardening.sql`, `_shared/core/requestSecurity.ts`, `_shared/security.ts`, `_shared/core/agent/security.ts`, and `vercel.json`).

---

## 1. Threat Model & Implemented Protections

| Threat Vector | Mitigation Implemented | Primary Files |
|---|---|---|
| **Credential / API Key Leakage** | `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PRIVATE_KEY` reside strictly in Supabase Edge Secrets; `createLogger()` & `extractPublicErrorMessage()` scrub `AIza...`, `Bearer` JWTs, `?key=`, `sb_secret_` before logging or HTTP error responses | [`_shared/core/errors.ts`](../supabase/functions/_shared/core/errors.ts), [`_shared/core/requestSecurity.ts`](../supabase/functions/_shared/core/requestSecurity.ts) |
| **External MCP Auth Exfiltration** | External MCP Bearer/API secrets are isolated inside `public.mcp_server_secrets` with `REVOKE ALL FROM anon, authenticated, PUBLIC; GRANT ALL TO service_role` (never readable from browser Supabase client) | [`20261211030000_mcp_client_agent.sql`](../supabase/migrations/20261211030000_mcp_client_agent.sql), [`20261211050000_security_hardening.sql`](../supabase/migrations/20261211050000_security_hardening.sql) |
| **Cross-Tenant Data Access & Legacy `anon` Grants** | Revokes legacy `ALL` table/sequence/function grants & `ALTER DEFAULT PRIVILEGES` from `anon` and `PUBLIC`; enforces explicit `WITH CHECK (auth.uid() = user_id)` on inserts/updates and `SET search_path` on triggers/`SECURITY INVOKER` RPCs | [`20261211050000_security_hardening.sql`](../supabase/migrations/20261211050000_security_hardening.sql) |
| **SSRF via External MCP & Studio Links** | `validateExternalMcpUrl()` mandates HTTPS (except explicit dev local HTTP flag on MCP client), rejects userinfo, blocks loopback (`localhost`, `127.0.0.1`, `[::1]`, `[0:0:0:0:0:0:0:1]`), private RFC1918/CGNAT, link-local/cloud metadata (`169.254.169.254`, `metadata.google.internal`), octal/hex/integer/shorthand IPv4 (`0177.0.0.1`, `2130706433`, `0x7f000001`, `127.1`), NAT64 (`64:ff9b::`), IPv4-mapped IPv6 (`::ffff:...`), paired with `redirectPolicy: 'same-origin'` and `verifyAndFilterStudioResources()` live link auditing | [`_shared/core/agent/security.ts`](../supabase/functions/_shared/core/agent/security.ts), [`_shared/mcp/clientService.ts`](../supabase/functions/_shared/mcp/clientService.ts), [`_shared/services/studioWorkflows.ts`](../supabase/functions/_shared/services/studioWorkflows.ts) |
| **Prompt Injection (Retrieved Docs & External MCP Tools)** | Wraps retrieved docs in `<retrieved_context untrusted_data="true">`, graph paths in `<knowledge_graph_paths untrusted_data="true">`, and tool results in `<tool_output untrusted_data="true">`; strips zero-width Unicode chars (`\u200B-\u200F`, `\uFEFF`), filters instruction-override phrases, and escapes closing boundary tags & `[INST]` / `[SYS]` | [`_shared/core/agent/security.ts`](../supabase/functions/_shared/core/agent/security.ts), [`_shared/services/aiWorkflows.ts`](../supabase/functions/_shared/services/aiWorkflows.ts) |
| **Silent / Unauthorized Tool Execution** | External MCP servers default to `ask_every_time`; mutating actions pause execution cleanly (`confirmation_required`) until explicit user approval; schemas validated with `eval`-free `@cfworker/json-schema`; bounded agent iteration & tool call caps prevent runaway loops | [`_shared/core/agent/agentOrchestrator.ts`](../supabase/functions/_shared/core/agent/agentOrchestrator.ts), [`_shared/core/agent/security.ts`](../supabase/functions/_shared/core/agent/security.ts) |
| **Oversized Payloads & Rate Abuse** | Streaming byte-capped `readJsonObjectWithLimit()` enforces `256 KB` (`1 MB` on `knowledge-base`) returning `413 Payload Too Large` even without `Content-Length`; sliding-window per-user rate limits return `429` with `Retry-After: 60` | [`_shared/core/requestSecurity.ts`](../supabase/functions/_shared/core/requestSecurity.ts), [`_shared/security.ts`](../supabase/functions/_shared/security.ts) |
| **Browser & Origin Hardening** | CORS origin allowlist (`milestonegen.vercel.app`, local Vite ports) never reflects arbitrary third-party origins; Edge responses emit `X-Content-Type-Options: nosniff` & `Cache-Control: no-store`; `vercel.json` sets `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security` | [`vercel.json`](../vercel.json), [`_shared/core/requestSecurity.ts`](../supabase/functions/_shared/core/requestSecurity.ts) |

---

## 2. Authentication Architecture & Table Access Matrix

- **Current Authentication (`supabase/config.jsonc`, `AuthContext.jsx`, `AuthPage.jsx`):**
  - **Enabled:** Email/Password (`8+` char minimum, email confirmation `1h` 8-digit OTP, GoTemplates in `supabase/templates/`), **Google OAuth** (`google.enabled: true`), and TOTP MFA configuration (`totp.enroll_enabled: true`).
  - **Disabled / Absent:** Anonymous sign-ins, SMS/Twilio auth, Apple, GitHub, enterprise OIDC, Web3, and application-level RBAC (`admin` / `moderator` roles) — see [Future Architecture Roadmap (RBAC & OAuth)](FUTURE_ARCHITECTURE_ROADMAP.md#b-role-based-access-control-rbac--expanded-oauth-planned) and [Strict AI Guardrails](FUTURE_ARCHITECTURE_ROADMAP.md#c-strict-centralized-ai-guardrails-planned) for planned V2 extensions.
- **Database Grant Matrix (`24` Tables under RLS):**
  - **`anon` / `PUBLIC`:** Zero direct `SELECT/INSERT/UPDATE/DELETE` privileges on all 24 `public` tables (`GRANT USAGE ON SCHEMA public TO anon` is permitted strictly to execute `SECURITY DEFINER` RPC `get_public_blueprint(p_slug)`).
  - **`authenticated`:** Enforced via `auth.uid() = user_id` (or creator ownership on `studio_blueprints` / `studio_milestones`) with explicit `WITH CHECK` clauses on mutations; **zero** grants on `mcp_server_secrets`; `SELECT`-only on `notification_events`; `SELECT, DELETE` on `token_usage_logs`, `retrieval_events`, and `agent_tool_executions`.
  - **`service_role`:** Full privileges for verified Edge Function writes (`usageLedger.ts`, `ragService.ts`, `mcp_server_secrets`, `evaluation_runs`, `notification_events`).

---

## 3. Production Deployment & Migration Checklist

When deploying updates to Supabase and Vercel:

1. **Apply All 12 SQL Migrations Chronologically (`20261120000000` through `20261212000000_blueprint_studio.sql`)**
2. **Verify Edge Secrets (`GEMINI_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`):**
   - Never expose private keys via `VITE_*` variables in Vercel or `.env*` files.
3. **Redeploy All 10 Edge Functions:**
   ```bash
   npx supabase functions deploy gemini-proxy chat-mentor estimate-duration generate-roadmap knowledge-base token-analytics mcp-server mcp-client studio-ai send-push-notification --import-map supabase/functions/deno.json --no-verify-jwt
   ```
4. **Verify Automated Security Suite Locally:**
   ```bash
   npm test -- tests/security/phase8Hardening.test.ts
   ```
