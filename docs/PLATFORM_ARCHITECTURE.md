# Platform Architecture, Frontend, Backend & Database Reference

> **Status:** `[IMPLEMENTED — CURRENT PRODUCTION ARCHITECTURE]` · Built on a **100% Free & Open-Source Infrastructure** (React 19, Vite 8, Vercel Hobby, Supabase PostgreSQL 17 + pgvector + Deno Edge Functions, Google Gemini AI Studio Free Tier).

---

## 1. Platform Overview & Architectural Boundaries

**Milestone AI** is an adaptive, agentic curriculum compilation and learning execution platform. Unlike stateless chat wrappers, Milestone AI separates presentation, transport security, domain orchestration, database persistence, retrieval/graph reasoning, and bidirectional Model Context Protocol (MCP) interoperability into strict runtime layers.

### System Architecture Diagram

```mermaid
flowchart TB
    subgraph Clients["External Clients & Browser Surfaces"]
        Browser["React 19 + Vite 8 PWA<br/>(Vercel Edge Hosting)"]
        ExtMcpClient["External MCP Clients<br/>(Claude Desktop, Cursor, IDEs)"]
    end

    subgraph Edge["Compute & Protocol Gateways"]
        EdgeFns["10 Supabase Edge Functions (Deno v2)<br/>CORS + JWT + Sliding-Window Rate Limit + Body Caps"]
        LocalMcp["Local Node 24 MCP Entrypoints<br/>mcp/stdio.mjs &amp; mcp/http.mjs"]
    end

    subgraph Services["Shared Domain Services (_shared/services/ &amp; _shared/mcp/)"]
        Workflows["aiWorkflows.ts · studioWorkflows.ts · ragService.ts"]
        ToolsSvc["agentToolsService.ts · usageLedger.ts · observabilityService.ts"]
        McpCore["serverFactory.ts (9 Tools / 7 Resources / 4 Prompts)<br/>clientService.ts (SSRF-Guarded Streamable HTTP)"]
    end

    subgraph Core["Runtime-Agnostic Core (_shared/core/)"]
        Types["types.ts · models.ts · errors.ts · validation.ts"]
        Opt["contextOptimizer.ts · promptTemplates.ts · tokenEstimator.ts"]
        RagCore["rag/* (4 Chunkers, QueryRouter, GraphExtractor, GraphRetriever, MMR)"]
        AgentCore["agent/* (UnifiedToolRegistry, runControlledAgentLoop, SSRF/Prompt Fence)"]
        Llm["GeminiProvider (REST/SSE/EmbedBatch/Tools) &amp; MockLLMProvider"]
    end

    subgraph Data["Persistence &amp; External APIs"]
        PG["Supabase PostgreSQL 17 (RLS + pgvector HNSW + GIN FTS + CTE Graph)<br/>24 Public Tables · 5 RPC/Trigger Functions · 1 Private Storage Bucket"]
        Gemini["Google Gemini v1beta API (Free Tier)<br/>gemini-3.5-flash / 3.5-flash-lite / 3-flash / 3.1-pro / embedding-001"]
        ExtMcpServer["User-Registered External HTTPS MCP Servers"]
    end

    Browser -->|"Supabase Auth JWT / RLS"| PG
    Browser -->|"HTTPS / SSE (Bearer JWT)"| EdgeFns
    ExtMcpClient -->|"Streamable HTTP / stdio (MCP SDK)"| EdgeFns
    ExtMcpClient -->|"JSON-RPC 2.0 (stdio / localhost:8787)"| LocalMcp
    EdgeFns --> Services
    LocalMcp --> McpCore
    Services --> Core
    EdgeFns -->|"Service Role / User JWT"| PG
    Llm -->|"HTTPS / SSE (Server-Side GEMINI_API_KEY)"| Gemini
    McpCore -->|"HTTPS (SSRF CIDR Guard + Isolated Secrets)"| ExtMcpServer
```

### Runtime Boundary Rules

| Architectural Layer | Source Paths | Responsibilities | Forbidden Coupling |
|---|---|---|---|
| **UI & Client Adapters** | `src/pages/`, `src/components/`, `src/hooks/`, `src/lib/` | React 19 UI rendering, Workbox PWA SW, optimistic `localStorage` caches, Supabase queries, SSE consumption, QR canvas export | Server-side API keys (`GEMINI_API_KEY`, `SERVICE_ROLE`), duplicated routing math |
| **HTTP Edge Adapters** | `supabase/functions/*/index.ts`, `_shared/security.ts` | Origin-allowlisted CORS, JWT resolution (`requireAuthenticatedUser`), in-isolate sliding-window rate limits, streaming `413` payload limits | Inline LLM prompts, hardcoded model arrays, `fetch` retry chains |
| **Shared Services & MCP** | `supabase/functions/_shared/services/`, `_shared/mcp/`, `mcp/` | Workflow orchestration, Postgres persistence/telemetry, `createMilestoneMcpServer()`, external MCP client discovery | Direct browser DOM globals (`window`) |
| **Runtime-Agnostic Core** | `supabase/functions/_shared/core/` | Pure Web-Standard TypeScript contracts (`types.ts`), model catalog (`models.ts`), RAG/GraphRAG algorithms, agent orchestrator, `GeminiProvider` & `MockLLMProvider` | `node:*`, `Deno.*`, or browser-only globals (runs identically in Deno Edge, Node 24, Vitest, and Vite) |

---

## 2. Technology Stack

Verified directly from [`package.json`](../package.json), [`supabase/functions/deno.json`](../supabase/functions/deno.json), and [`supabase/config.jsonc`](../supabase/config.jsonc):

| Layer | Technology / Package | Exact Version / Spec | Purpose |
|---|---|---|---|
| **UI Framework** | React & React DOM | `19.3.1` | Concurrent client SPA across 16 routes |
| **Build & Bundler** | Vite & `@vitejs/plugin-react` | `vite@8.3.6`, plugin `6.1.2` | Fast ESM HMR & chunked production builds |
| **Styling System** | Tailwind CSS + `@tailwindcss/vite` | `4.3.5` | CSS-first dark/light ink-ramp token system |
| **Routing** | `react-router-dom` | `7.18.6` | Lazy-loaded pages & `PrivateRoute` authentication gate |
| **Animations** | `framer-motion` | `14.14.0` | Reduced-motion-safe tab pills, slide decks, UI transitions |
| **PWA & Caching** | `vite-plugin-pwa` + Workbox | `2.0.0` / `workbox-*@7.4.1` | `injectManifest` custom service worker (`src/sw.js`) |
| **Icons & Markdown** | `lucide-react`, `react-markdown`, `remark-gfm` | `1.76.0`, `10.1.0`, `4.0.1` | Crisp 1.5px stroke iconography & GFM mentor/studio notes |
| **QR Generation** | `qrcode` (+ dev `jsqr`, `pngjs`) | `1.5.4` | `1024px` EC-H branded QR PNGs with official logo overlay |
| **Backend & DB** | Supabase (`@supabase/supabase-js`, PostgreSQL) | `2.119.2`, PG `17` | Auth (GoTrue), Postgres RLS, `pgvector`, Storage, Deno v2 Edge |
| **MCP Protocol SDK** | `@modelcontextprotocol/sdk`, `zod`, `@cfworker/json-schema` | `1.32.2`, `4.6.7`, `4.1.8` | Shared Server & Client (`eval`-free schema validation on Edge) |
| **Web Push** | `web-push` (Deno Edge import) | `3.6.7` | VAPID P-256 push dispatch in `send-push-notification` |
| **Quality & Testing** | `vitest`, `typescript`, `oxlint` | `5.1.2`, `7.0.2`, `1.90.0` | Offline unit/E2E suite, strict `noEmit` checks, 0-warning lint |

---

## 3. Frontend Architecture (`src/`)

### Client Routing (`src/App.jsx`)

All 14 page modules are code-split with `React.lazy()` inside `<Suspense>`, wrapped by `AuthProvider`, `ThemeProvider`, `PWAProvider`, and `ServiceWorkerBridge` (which listens for `MILESTONE_NAVIGATE` messages posted from notification clicks in `src/sw.js`).

| Route | Guard | Page Component | Responsibility |
|---|---|---|---|
| `/` | Public | `LandingPage.jsx` | Hero, product positioning, architecture preview, primary CTA |
| `/auth` | Public | `AuthPage.jsx` | Sign-in, sign-up (8+ char password), password recovery, Google OAuth, safe relative `redirect` preservation |
| `/reset-password` | Public | `ResetPasswordPage.jsx` | Supabase recovery link password update flow |
| `/docs` | Public | `DocsPage.jsx` + `TechnicalSpecView.jsx` | Pitch deck, synchronized technical manual (Implemented & Planned), live health probe, team info |
| `/blueprint/:slug` | Public | `PublicBlueprintPage.jsx` | Zero-login curriculum viewer (`get_public_blueprint` RPC) + auth-gated **Add to My Curriculum** clone |
| `/dashboard` | Hybrid | `DashboardPage.jsx` | Curriculum overview, XP/streak telemetry, showcase mode when logged out, delete modals |
| `/wizard` *(also `/pathway/new`)* | `PrivateRoute` | `WizardPage.jsx` | 4-step guided blueprint compiler & overload-guarded timeline calibrator |
| `/roadmap/:id` *(also `/pathway/:id`)* | `PrivateRoute` | `RoadmapPage.jsx` | Interactive deliverables, `ProgressRing`, micro-quiz verification, `AI Rebalance`, `.md`/`.ics`/`JSON` export |
| `/roadmap/:id/chat` | `PrivateRoute` | `ChatPage.jsx` | Streaming SSE AI Mentor, persona switcher, RAG citation chips, agent trace & MCP tool confirmation cards |
| `/studio` | `PrivateRoute` | `BlueprintStudioPage.jsx` | Creator dashboard: draft/publish/unpublish, copy public link, preview, QR download, delete |
| `/studio/new`, `/studio/:id` | `PrivateRoute` | `BlueprintEditorPage.jsx` | Manual + `studio-ai` curriculum author with drag-and-drop milestones & live link validation |
| `/knowledge` | `PrivateRoute` | `KnowledgeBasePage.jsx` | Adaptive Hybrid RAG ingestion workbench, chunking inspector, & GraphRAG entity/relationship explorer |
| `/analytics` | `PrivateRoute` | `TokenAnalyticsPage.jsx` | 4-tab workbench: LLM & Tokens, Retrieval & GraphRAG, Agent & MCP Health, Evaluation Suite |
| `/settings` | `PrivateRoute` | `SettingsPage.jsx` | Profile, routing mode (`auto`/`eco`/`balanced`/`pro`), push settings, External MCP servers, MCP config snippets, account wipe |

### Client State, Hooks & Adapters

- **Contexts (`src/contexts/`):** `AuthContext.jsx` (validates JWT cleanly via `supabase.auth.getUser()`, purges stale `milestone_ai_<id>_*` keys on deleted/invalid sessions, syncs `public.profiles`), `ThemeContext.jsx` (dark-first `#0b0d14` / light `#f5f7fa` persistence with zero FOUC), `PWAContext.jsx` (install prompt lifecycle).
- **Hooks (`src/hooks/`):** `useRoadmaps.js`, `useRoadmapDetail.js`, `useChat.js`, `useKnowledgeBase.js`, `useMcpClient.js`, `useTokenAnalytics.js`, `useBlueprintStudio.js`, `usePublicBlueprint.js`, `useSettings.js`, `useStats.js`, `usePushNotifications.js`.
- **Service Worker (`src/sw.js` + `vite.config.js`):** Configured as `vite-plugin-pwa` `injectManifest` precaching `{js,css,svg,png,woff2}` assets (`88` precached entries in production build), `NetworkFirst` (`networkTimeoutSeconds: 4`, cache `milestone-pages`) for HTML navigations so users receive the latest Vercel deploy automatically, and Web Push lifecycle listeners. Registered via `workbox-window` **strictly in production** (`import.meta.env.PROD` in `src/lib/pushConfig.js`).

---

## 4. Backend & Compute Architecture

### Shared Request Hardening (`_shared/security.ts` & `_shared/core/requestSecurity.ts`)

Every Edge Function inherits uniform ingress protection before invoking any workflow or database query:
1. **CORS Allowlist:** Validates `Origin` against exact allowed origins (`https://milestonegen.vercel.app`, `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173`, `http://127.0.0.1:4173`, plus valid HTTPS or `localhost` origins in `ALLOWED_EXTRA_ORIGINS`). Non-matching requests receive `https://milestonegen.vercel.app` fallback rather than arbitrary origin reflection. Responses include `Vary: Origin`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`.
2. **Gateway Flag & In-Code JWT Verification:** Edge functions deploy with `--no-verify-jwt` so CORS preflights (`OPTIONS`) pass cleanly and custom JWT rejection logic executes consistently in `requireAuthenticatedUser()`. Requests without a Bearer JWT, or supplying `SUPABASE_ANON_KEY` / `sb_publishable_*`, fail immediately with HTTP `401`. Valid tokens resolve the authoritative `userId` via `supabaseAdmin.auth.getUser(token)`.
3. **Sliding-Window Rate Limiter:** In-isolate per-`userId` 60-second window map (`15`–`45` req/min depending on endpoint weight), returning HTTP `429` + `Retry-After: 60`. *(Note: Limits are per Deno isolate; globally synchronized Redis rate limiting is planned in V2.)*
4. **Streaming Payload Limits:** `readJsonObjectWithLimit()` enforces `DEFAULT_MAX_REQUEST_BYTES = 262_144` (`256 KB`) — or `1_048_576` (`1 MB`) on `knowledge-base` — over both `Content-Length` and chunked stream reads, returning `413 Payload Too Large` before `JSON.parse()`.

### All 10 Supabase Edge Functions Summary

| Function | Methods | Rate Limit | Max Body | Core Responsibility |
|---|---|---|---|---|
| `gemini-proxy` | `POST` | `30 / min` | `256 KB` | Unified gateway for `generate_title`, `suggest_titles`, `generate_roadmap`, `chat`, `micro_quiz`, `estimate_duration`, `estimate_pathway_duration`, `compile_pathway`, `rebalance` |
| `chat-mentor` | `POST` | `30 / min` | `256 KB` | Primary `text/event-stream` SSE AI Mentor with Hybrid/GraphRAG grounding and controlled agent tool loops |
| `estimate-duration` | `POST` | `20 / min` | `256 KB` | Dedicated 1–24 month duration & complexity estimator (`recommended_months`, `reasoning`) |
| `generate-roadmap` | `POST` | `15 / min` | `256 KB` | Legacy backward-compatible roadmap compilation endpoint |
| `knowledge-base` | `POST` | `30 / min` | `1 MB` | `ingest` (chunk + embed + graph extract), `list`, `get`, `delete`, `graph`, `search` |
| `token-analytics` | `POST` | `30 / min` | `256 KB` | Multi-surface observability (`summary`), offline benchmark (`benchmark`), and Phase 7 suite (`evaluate`) |
| `mcp-server` | `GET, POST, DELETE` | `45 / min` | `256 KB` | Official `@modelcontextprotocol/sdk` Streamable HTTP MCP Server (stateless JWT mode) |
| `mcp-client` | `POST` | `30 / min` | `256 KB` | External MCP server lifecycle (`list`, `register`, `discover`, `update`, `delete`) with isolated credentials |
| `studio-ai` | `POST` | `20 / min` | `256 KB` | Studio course generation (`generate_blueprint`, `regenerate_milestone`, `rebalance_learner_blueprint`) + live HTTP URL audit |
| `send-push-notification` | `POST` | `30 / min` | `256 KB` | Idempotent VAPID Web Push dispatcher (`test`, `dispatch`) & 404/410 subscription pruner |

---

## 5. Database Architecture (PostgreSQL 17 + `pgvector`)

Applied chronologically via **12 SQL migrations** (`20261120000000_init_schema.sql` through `20261212000000_blueprint_studio.sql`), defining **24 tables in `public`**, **1 private Storage bucket (`knowledge-files`)**, **2 extensions** (`"uuid-ossp"`, `vector`), **0 SQL views**, **5 SQL functions/RPCs**, and **13 triggers** (`on_auth_user_created` + 12 `BEFORE UPDATE` `handle_updated_at()` triggers).

### Entity-Relationship Overview

```mermaid
erDiagram
    profiles ||--o| user_stats : "owns"
    profiles ||--o| user_settings : "configures"
    profiles ||--o{ roadmaps : "owns"
    profiles ||--o{ studio_blueprints : "authors"
    profiles ||--o{ knowledge_documents : "uploads"
    profiles ||--o{ knowledge_entities : "indexes"
    profiles ||--o{ mcp_server_connections : "registers"
    profiles ||--o{ token_usage_logs : "records"
    profiles ||--o{ retrieval_events : "records"
    profiles ||--o{ agent_tool_executions : "audits"
    profiles ||--o{ evaluation_runs : "saves"
    profiles ||--o{ push_subscriptions : "subscribes"
    profiles ||--o{ notification_events : "receives"

    studio_blueprints ||--o{ studio_milestones : "contains"
    studio_blueprints ||--o{ roadmaps : "cloned into (source_blueprint_id)"
    roadmaps ||--o{ milestones : "contains"
    roadmaps ||--o{ chat_messages : "threads"
    roadmaps ||--o| conversation_memory : "summarizes"
    milestones ||--o{ deliverables : "tracks"
    milestones ||--o{ resources : "links"

    knowledge_documents ||--o{ knowledge_chunks : "splits into"
    knowledge_entities ||--o{ knowledge_relationships : "edges (source/target)"
    knowledge_entities ||--o{ entity_chunk_mentions : "cited in"
    knowledge_chunks ||--o{ entity_chunk_mentions : "mentions"

    mcp_server_connections ||--|| mcp_server_secrets : "isolates auth (service_role)"
    mcp_server_connections ||--o{ agent_tool_executions : "traces"
```

### Complete Table & Index Inventory (`24` Tables)

| Domain | Table | Key Constraints & Special Indexes |
|---|---|---|
| **Identity & Profile** | `profiles`, `user_stats`, `user_settings` | `profiles.id -> auth.users(id) ON DELETE CASCADE`; `user_stats(user_id)` & `user_settings(user_id)` `UNIQUE`; checks on `default_model` (`flash`/`pro`), `mentor_persona` (`tutor`/`coach`/`peer`), `routing_mode` (`auto`/`eco`/`balanced`/`pro`) |
| **Curriculum Execution** | `roadmaps`, `milestones`, `deliverables`, `resources`, `chat_messages` | `roadmaps.duration_months BETWEEN 1 AND 24`; `pacing` enum (`daily`, `every_3_days`, `weekly`, `biweekly`, `monthly`); partial `UNIQUE idx_roadmaps_user_source_blueprint` on `(user_id, source_blueprint_id)` prevents duplicate imports; ordered B-trees `idx_milestones_roadmap_order`, `idx_deliverables_milestone`, `idx_resources_milestone`, `idx_chat_messages_roadmap` |
| **Blueprint Studio** | `studio_blueprints`, `studio_milestones` | `public_slug ~ '^[a-z0-9][a-z0-9-]{2,80}$'` `UNIQUE`; partial index `idx_studio_blueprints_public_slug` where `is_public = true AND status = 'published'`; `estimated_months BETWEEN 1 AND 60`; ordered `idx_studio_milestones_blueprint_order` |
| **Token Optimization** | `token_usage_logs`, `conversation_memory` | Tracks provider vs estimated breakdowns, `system_tokens`, `history_tokens`, `retrieved_context_tokens`, `tool_tokens`, `tokens_saved`, `NUMERIC(12,8)` cost, `status` (`success`/`error`/`partial`), `retry_count`; `conversation_memory` enforces `UNIQUE (user_id, roadmap_id)` |
| **Adaptive RAG & Storage** | `knowledge_documents`, `knowledge_chunks`, `retrieval_events`, bucket `knowledge-files` (`public=false`) | `knowledge_chunks.embedding` is `vector(768)` indexed by partial **HNSW** `idx_knowledge_chunks_embedding_hnsw` (`vector_cosine_ops`); `knowledge_chunks.fts` is stored generated `tsvector` indexed by **GIN** `idx_knowledge_chunks_fts_gin`; `idx_knowledge_documents_user_hash` enables instant SHA-256 deduplication |
| **GraphRAG** | `knowledge_entities`, `knowledge_relationships`, `entity_chunk_mentions` | `UNIQUE (user_id, normalized_name)` deduplicates canonical entities across docs; `CHECK (source_entity_id <> target_entity_id)` prevents self-loops; `UNIQUE (user_id, source_entity_id, target_entity_id, relation_type)`; `entity_chunk_mentions` `UNIQUE (entity_id, chunk_id)` |
| **MCP Client & Agent** | `mcp_server_connections`, `mcp_server_secrets`, `agent_tool_executions` | `UNIQUE (user_id, slug)` (`^[a-z0-9_]{1,40}$`); `trust_mode` (`ask_every_time`, `trusted_read_only`, `trusted_all`, `disabled`); `mcp_server_secrets` revokes ALL `anon` & `authenticated` privileges (`service_role` only); `idx_agent_tool_executions_request` |
| **Observability & Push** | `evaluation_runs`, `push_subscriptions`, `notification_events` | `evaluation_runs` persists baseline-vs-adaptive JSON snapshots; `push_subscriptions` `UNIQUE (user_id, endpoint)`; `notification_events` `UNIQUE (user_id, event_key)` enforces server-side push idempotency |

### Database Functions & RPC Contracts (`5`)

1. `public.handle_new_user()` (`SECURITY DEFINER`, `SET search_path = public, auth`): Triggered `AFTER INSERT ON auth.users`; upserts `profiles` (including `email`, display name, avatar) and seeds `user_stats` (`0` streak/XP) and `user_settings` (`flash`, `daily`, `tutor`). Revoked from direct API calls.
2. `public.handle_updated_at()` (`SECURITY INVOKER`, `SET search_path = public`): Maintains `NEW.updated_at = now()` across 12 tables.
3. `public.hybrid_search_chunks(p_user_id, p_query, p_query_embedding, p_roadmap_id, p_match_count, p_mode)` (`SECURITY INVOKER`, `SET search_path = public, extensions`, granted to `authenticated, service_role`): Fuses `websearch_to_tsquery` + `ts_rank_cd` lexical rankings with `pgvector` HNSW cosine distance via Reciprocal Rank Fusion (`1/(60+rank)`).
4. `public.traverse_knowledge_graph(p_user_id, p_seed_terms, p_roadmap_id, p_max_hops, p_max_chunks)` (`SECURITY INVOKER`, `SET search_path = public, extensions`, granted to `authenticated, service_role`): Bounded `1–3` hop bidirectional `WITH RECURSIVE` graph traversal with visited-array cycle protection, `0.72` hop decay factor, and `entity_chunk_mentions` salience weighting.
5. `public.get_public_blueprint(p_slug TEXT)` (`SECURITY DEFINER`, `SET search_path = public`, granted to `anon, authenticated, service_role`): Returns normalized `{"blueprint": ..., "milestones": [...]}` for published public blueprints while exposing only display name (`creator_name`) and withholding `creator_id`, `email`, and internal `ai_model`.
