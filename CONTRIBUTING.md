# Contributing to Milestone AI

Thank you for helping improve **Milestone AI**! This repository is built to remain **100% free and open-source** cleanly across frontend, backend, retrieval, MCP interoperability, and CI.

---

## Core Engineering Rules

1. **100% Free & Open-Source Infrastructure:** Do not introduce paid SDKs, paid external databases, subscriptions, or dependencies requiring billing credentials.
2. **Never Leak Secrets:** Keep `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `VAPID_PRIVATE_KEY` strictly in server-side Supabase Edge Secrets. Never use `VITE_GEMINI_API_KEY` or commit `.env.local`.
3. **Preserve Layer Boundaries ([ARCHITECTURE.md](ARCHITECTURE.md)):**
   - Core primitives (`supabase/functions/_shared/core/`) must remain runtime-agnostic (`node:*`, `Deno.*`, browser `window` free) so Edge Functions, Node MCP scripts, Vitest suites, and browser evaluators share the exact same logic.
   - HTTP transport adapters (`supabase/functions/*/index.ts`) should use `readJsonObjectWithLimit()` and `handleEdgeError()` from `_shared/security.ts`.
4. **Add Tests with Mock Providers:** Use `MockLLMProvider` (`_shared/core/llm/mockProvider.ts`) for deterministic offline unit and integration tests without spending API quota.

---

## Local Verification Checklist

Before opening a pull request, verify every check passes cleanly:

```bash
npm run lint       # oxlint (0 warnings, 0 errors)
npm run typecheck  # tsc --noEmit
npm test           # Full offline Vitest suite
npm run evaluate   # Phase 7 RAG, GraphRAG, Agent & Token Optimization suite
npm run build      # Vite 8 + PWA production bundle
```

If you modify documentation-covered features, APIs, migrations, or MCP schemas, please synchronize the relevant markdown guide inside `docs/`, [`README.md`](README.md), [`ARCHITECTURE.md`](ARCHITECTURE.md), [`DEVELOPMENT_PROGRESS.md`](DEVELOPMENT_PROGRESS.md), and [`src/pages/DocsPage.jsx`](src/pages/DocsPage.jsx).
