# Security, Tenant Isolation & Production Reliability

> Implemented across Phases 1–8 and hardened in **Phase 8** (`20261211050000_security_hardening.sql`, `_shared/core/requestSecurity.ts`, `_shared/security.ts`, `_shared/core/agent/security.ts`, and `vercel.json`).

---

## 1. Threat Model & Implemented Protections

| Threat Vector | Mitigation Implemented | Primary Files |
|---|---|---|
| **Credential / API Key Leakage** | `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PRIVATE_KEY` reside strictly in Supabase Edge Secrets; `createLogger()` & `extractPublicErrorMessage()` scrub `AIza...`, `Bearer` JWTs, `?key=`, `sb_secret_` before logging or HTTP error responses | [`_shared/core/errors.ts`](../supabase/functions/_shared/core/errors.ts), [`_shared/core/requestSecurity.ts`](../supabase/functions/_shared/core/requestSecurity.ts) |
| **External MCP Auth Exfiltration** | External MCP Bearer/API secrets are isolated inside `public.mcp_server_secrets` with `REVOKE ALL FROM anon, authenticated, PUBLIC; GRANT ALL TO service_role` (never readable from browser Supabase client) | [`20261211030000_mcp_client_agent.sql`](../supabase/migrations/20261211030000_mcp_client_agent.sql), [`20261211050000_security_hardening.sql`](../supabase/migrations/20261211050000_security_hardening.sql) |
| **Cross-Tenant Data Access & Legacy `anon` Grants** | Revokes legacy `ALL` table/sequence/function grants & `ALTER DEFAULT PRIVILEGES` from `anon` and `PUBLIC`; enforces explicit `WITH CHECK (auth.uid() = user_id)` on inserts/updates and `SET search_path` on triggers/`SECURITY INVOKER` RPCs | [`20261211050000_security_hardening.sql`](../supabase/migrations/20261211050000_security_hardening.sql) |
| **SSRF via External MCP Endpoints** | `validateExternalMcpUrl()` mandates HTTPS (except explicit dev local HTTP flag), rejects userinfo, blocks loopback (`localhost`, `127.0.0.1`, `[::1]`, `[0:0:0:0:0:0:0:1]`), private RFC1918/CGNAT, link-local/cloud metadata (`169.254.169.254`, `metadata.google.internal`), octal/hex/integer/shorthand IPv4 (`0177.0.0.1`, `2130706433`, `0x7f000001`, `127.1`), NAT64 (`64:ff9b::`), IPv4-mapped IPv6 (`::ffff:...`), paired with `redirectPolicy: 'same-origin'` | [`_shared/core/agent/security.ts`](../supabase/functions/_shared/core/agent/security.ts), [`_shared/mcp/clientService.ts`](../supabase/functions/_shared/mcp/clientService.ts) |
| **Prompt Injection (Retrieved Docs & External MCP Tools)** | Wraps retrieved docs in `<retrieved_context untrusted_data="true">`, graph paths in `<knowledge_graph_paths untrusted_data="true">`, and tool results in `<tool_output untrusted_data="true">`; strips zero-width Unicode chars (`\u200B-\u200F`, `\uFEFF`), filters instruction-override phrases, and escapes closing boundary tags & `[INST]` / `[SYS]` | [`_shared/core/agent/security.ts`](../supabase/functions/_shared/core/agent/security.ts), [`_shared/services/aiWorkflows.ts`](../supabase/functions/_shared/services/aiWorkflows.ts) |
| **Silent / Unauthorized Tool Execution** | External MCP servers default to `ask_every_time`; mutating actions pause execution cleanly (`confirmation_required`) until explicit user approval; schemas validated with `eval`-free `@cfworker/json-schema`; bounded agent iteration & tool call caps prevent runaway loops | [`_shared/core/agent/agentOrchestrator.ts`](../supabase/functions/_shared/core/agent/agentOrchestrator.ts), [`_shared/core/agent/security.ts`](../supabase/functions/_shared/core/agent/security.ts) |
| **Oversized Payloads & Rate Abuse** | Streaming byte-capped `readJsonObjectWithLimit()` enforces `256 KB` (`1 MB` on `knowledge-base`) returning `413 Payload Too Large` even without `Content-Length`; sliding-window per-user rate limits return `429` with `Retry-After: 60` | [`_shared/core/requestSecurity.ts`](../supabase/functions/_shared/core/requestSecurity.ts), [`_shared/security.ts`](../supabase/functions/_shared/security.ts) |
| **Browser & Origin Hardening** | CORS origin allowlist (`milestonegen.vercel.app`, local Vite ports) never reflects arbitrary third-party origins; Edge responses emit `X-Content-Type-Options: nosniff` & `Cache-Control: no-store`; `vercel.json` sets `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security` | [`vercel.json`](../vercel.json), [`_shared/core/requestSecurity.ts`](../supabase/functions/_shared/core/requestSecurity.ts) |

---

## 2. Production Deployment & Migration Checklist

When deploying updates to Supabase and Vercel:

1. **Apply SQL Migrations in Order (including Phase 7 & Phase 8):**
   - `20261211040000_observability_benchmarks.sql`
   - `20261211050000_security_hardening.sql`
2. **Verify Edge Secrets (`GEMINI_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`):**
   - Never expose private keys via `VITE_*` variables in Vercel or `.env*` files.
3. **Redeploy All Edge Functions:**
   ```bash
   npx supabase functions deploy gemini-proxy chat-mentor estimate-duration generate-roadmap knowledge-base token-analytics mcp-server mcp-client send-push-notification
   ```
4. **Verify Automated Security Suite Locally:**
   ```bash
   npm test -- tests/security/phase8Hardening.test.ts
   ```
