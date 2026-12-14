# 🚀 Milestone AI — Adaptive Learning Blueprints & Curriculum Architecture

> Transform ambitious goals into structured, week-by-week curriculum blueprints with verified resources, deliverable checklists, real-time gamification, and a 24/7 context-injected AI mentor. Built on a production-ready **$0 free-tier architecture**.

[![Live App](https://img.shields.io/badge/Live%20App-milestonegen.vercel.app-00dfa2?style=flat-square&logo=vercel)](https://milestonegen.vercel.app/)
[![React](https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-v4-38bdf8?style=flat-square&logo=tailwindcss)](https://tailwindcss.com/)
[![Supabase](https://img.shields.io/badge/Supabase-Auth%20%7C%20Postgres%20%7C%20Edge-3ecf8e?style=flat-square&logo=supabase)](https://supabase.com/)
[![Google Gemini](https://img.shields.io/badge/Google%20Gemini-Flash%20AI-4285f4?style=flat-square&logo=google)](https://ai.google.dev/)
[![PWA Ready](https://img.shields.io/badge/PWA-Installable-ff5722?style=flat-square)](https://web.dev/progressive-web-apps/)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

---

## 🌐 Live Deployment

- **Production App**: [https://milestonegen.vercel.app/](https://milestonegen.vercel.app/)
- **Documentation & Technical Spec**: [https://milestonegen.vercel.app/docs](https://milestonegen.vercel.app/docs)

---

## 🌟 Key Features

### 1. Guided Multi-Step Course Creation Flow
- **4-Step Wizard**: Streamlined progression (Goal & Focus → Timeline & Frequency → Review & Customization → Generate) eliminates configuration fatigue.
- **Smart Title Suggestions**: AI suggests clean, professional curriculum titles with independent multi-select flexibility.
- **Automated Milestone Scheduling**: Milestone counts calculate automatically based on duration and pacing frequency (e.g., 24 months + Quarterly = 8 milestones; 12 months + Monthly = 12 milestones) with zero manual math.
- **Distraction-Free Goal Setting**: Open-ended goal prompts without forced templates or redundant difficulty barriers.

### 2. Adaptive Learning Roadmaps & Deliverables
- **Actionable Sequencing**: Every milestone includes concrete, testable deliverables rather than passive reading lists.
- **Dynamic Progress Rings**: Real-time recalculation of completion percentages, milestone statuses, and XP rewards.
- **Curated Learning Resources**: Verified official documentation, course playlists, and technical guides.
- **Micro-Quiz Verification Gates**: Test knowledge retention before unlocking milestone completion.
- **Adaptive Rebalancing**: 1-click schedule rebalancing adjusts upcoming deadlines if life gets in the way, without resetting progress.

### 3. Context-Aware AI Mentor Chat
- **Milestone State Injection**: The AI mentor understands your current milestone, pending deliverables, and active roadblocks without repeating boilerplate instructions.
- **Conversation Memory & Context Compression**: Automatically deduplicates retries, preserves technical constraints into rolling `conversation_memory`, and manages history within query-complexity token budgets.
- **Pedagogical Personas**: Switch between Socratic Tutor, Strict Code Coach, and Supportive Peer.
- **Domain Guardrails**: Guardrailed against prompt injection and curriculum derailment to keep learners focused on their targets.

### 4. Platform Observability & Evaluation Dashboard (`/analytics`)
- **Unified Telemetry:** Tracks actual Gemini `usageMetadata` vs tokenizer estimates, model retries/errors (`token_usage_logs`), Adaptive RAG strategy distribution, confidence & citation coverage (`retrieval_events`), and internal + external MCP tool health (`agent_tool_executions`).
- **Configurable Model Routing:** Choose `Auto` (complexity-aware), `Eco` (Flash-Lite first), `Balanced` (Flash), or `Pro` routing strategies in Settings with automatic free-tier failover.
- **Reproducible Benchmarks (`npm run evaluate`):** Interactive offline evaluation workbench comparing Naive Fixed-Vector Baseline vs. Adaptive Hybrid + GraphRAG (`Recall@3`, `MRR`, `nDCG@3`, `100%` faithfulness vs `66.7%` baseline, `100%` abstention accuracy vs `0%` baseline), Agent trust-gate checks (`4/4` pass), and `44.8%` token optimization savings ([docs/OBSERVABILITY_BENCHMARKS.md](docs/OBSERVABILITY_BENCHMARKS.md)).

### 5. Adaptive Hybrid RAG & GraphRAG Knowledge Base (`/knowledge`)
- **Multi-Strategy Ingestion**: Ingest Markdown, code, plain text, JSON, or CSV with SHA-256 deduplication, version increments, and 4 chunking strategies (`structure_aware`, `semantic`, `recursive`, `fixed_overlap`).
- **Hybrid + Multi-Hop Graph Retrieval**: Combines `gemini-embedding-001` (`768`-dim `pgvector`), `tsvector` GIN full-text search (RRF), MMR reranking, and Postgres recursive CTE knowledge graph traversal (`knowledge_entities`, `knowledge_relationships`) to bridge cross-document answers with `[1]` citations and graph reasoning paths.

### 6. Model Context Protocol (MCP) Server & Client Agent Platform
- **MCP Server (`Streamable HTTP` + `stdio` CLI):** Built with `@modelcontextprotocol/sdk` (MIT) + `zod` (MIT), exposing **9 verified tools**, **7 tenant-safe resources** (plus document URI template completion), and **4 reusable workflow prompts**. Connect desktop clients locally via `npm run mcp:stdio` (`mcp/stdio.mjs`), local HTTP (`npm run mcp:http`), or remotely via Supabase Edge `POST /functions/v1/mcp-server` with JWT + RLS isolation ([docs/MCP_SERVER.md](docs/MCP_SERVER.md)).
- **External MCP Client & Controlled Agent Loop:** Discover and execute external HTTPS Streamable HTTP MCP tools dynamically via **Settings → External MCP servers**, guarded by SSRF CIDR/domain validation, isolated `mcp_server_secrets`, JSON Schema validation (`@cfworker/json-schema`), human-in-the-loop confirmation cards (`ask_every_time`, `trusted_read_only`, `trusted_all`), native Gemini `functionDeclarations`, bounded loop safeguards, and expandable step-by-step agent traces in Mentor Chat ([docs/MCP_CLIENT_AGENT.md](docs/MCP_CLIENT_AGENT.md)).

### 7. Blueprint & Course Management
- **Dashboard Overview**: View all active courses, completed achievements, and XP statistics at a glance.
- **Safe Deletion Flow**: Dedicated delete action with confirmation modals for courses and blueprints to prevent accidental data loss.

### 8. UI/UX & Theme Customization
- **Dark & Light Mode**: Instant toggle with theme persistence in `localStorage` and zero flash-of-unauthenticated-theme (FOUC).
- **Web Interface Guidelines & Impeccable Craft**: Adheres to modern ergonomic web guidelines, smooth micro-interactions, accessible contrast ratios, and responsive layouts across mobile, tablet, and desktop.
- **PWA Support**: Full offline caching and installable home screen experience.

### 9. Blueprint Studio (`/studio` & Public `/blueprint/:slug`)
- **Manual & AI-Assisted Curriculum Creation:** Build structured courses manually or via `studio-ai` (`generate_blueprint`, `regenerate_milestone`) with dynamic drag-and-drop unlimited milestones, learning objectives, topics, Markdown study notes, practical activities, and live HTTP-verified resource links (unverified/broken AI URLs are automatically stripped).
- **Exact Preview & Branded QR Sharing:** Preview the learner-facing layout cleanly, publish/unpublish with permanent stable URLs (`/blueprint/:slug`), and generate scannable Error Correction Level `H` (`1024px`) PNG QR codes featuring the official Milestone AI emblem in the center (`qrcode`, scan-verified via `jsqr`).
- **Zero-Login Public Curriculum + Isolated Learner Workspace:** Any visitor can explore published curriculums without logging in, while **Progress Tracking**, **AI Mentor**, and **AI Rebalancing** prompt authentication and create an independent personal enrollment copy (`roadmaps.source_blueprint_id`) that never alters the creator's master blueprint or other learners' progress.

---

## 🛠️ Architecture & Tech Stack

```
   ┌──────────────────────────────────────────────────────────────┐
   │                Vite 8 + React 19 Frontend                    │
   │  (Tailwind CSS v4 · Framer Motion · Lucide Icons · PWA)       │
   └───────────────┬──────────────────────────────┬───────────────┘
                   │                              │
         Supabase Auth (JWT)             Supabase Edge Functions (Deno)
                   │                              │
                   ▼                              ▼
   ┌──────────────────────────────┐    ┌────────────────────────────────┐
   │  Supabase Postgres Database  │    │ Shared Core & AI Workflows     │
   │  - Strict RLS on user data   │    │ - DefaultModelRouter (3.5/3.x) │
   │  - profiles, roadmaps, etc.  │    │ - GeminiProvider & TokenParser │
   └──────────────────────────────┘    └────────────────────────────────┘
```

| Layer | Technology | Free Tier Notes |
|---|---|---|
| **Frontend** | React 19 + Vite 8 | Fast HMR, concurrent React rendering, PWA enabled |
| **Styling** | Tailwind CSS v4 | Dark/Light token system, zero-runtime CSS |
| **Routing** | React Router v7 | Clean navigation with protected private routes |
| **Motion** | Framer Motion | Smooth layout transitions and progress indicators |
| **Database & Auth** | Supabase Postgres + GoTrue | Row-Level Security (RLS) on all user data |
| **Serverless Compute** | Supabase Edge Functions (Deno) | Zero client key exposure, shared core workflows (`_shared/core`, `_shared/services`) |
| **AI Engine** | Google Gemini 3.5 Flash / 3 Flash Failover | Config-driven routing (`DefaultModelRouter`), SSE mentor streaming & `usageMetadata` tracking |
| **Testing & CI** | Vitest + TypeScript + `oxlint` | Automated offline mock-provider tests + GitHub Actions CI |
| **Deployment** | Vercel | Automatic CI/CD builds connected to GitHub `main` |

See [ARCHITECTURE.md](ARCHITECTURE.md), [TECHNICAL_DECISIONS.md](TECHNICAL_DECISIONS.md), and [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) for modular boundaries, ADRs, and implementation history.

### Engineering & Integration Documentation
| Guide | Status | Covers |
|---|---|---|
| [Platform Architecture](docs/PLATFORM_ARCHITECTURE.md) | `Implemented` | System boundaries, tech stack, 16 React routes, 10 Edge Functions, all 24 Postgres tables & 5 RPCs |
| [Blueprint & AI Pipelines](docs/BLUEPRINT_AND_AI_PIPELINES.md) | `Implemented` | 4-Step Wizard compiler, Blueprint Studio, `1024px` branded QR, AI Mentor, Web Push & PWA sync |
| [MCP Server Guide](docs/MCP_SERVER.md) | `Implemented` | 9 tools, 7 resources, 4 prompts, Streamable HTTP & `stdio` config examples |
| [MCP Client & Agent Guide](docs/MCP_CLIENT_AGENT.md) | `Implemented` | External HTTPS MCP discovery, SSRF blocking, `ask_every_time` gating, 6 internal tools |
| [Adaptive RAG & GraphRAG](docs/ADAPTIVE_RAG_GRAPHRAG.md) | `Implemented` | 4 chunkers, query router, `pgvector` HNSW + FTS RRF, Postgres Graph traversal, citation checks |
| [Token Optimization Guide](docs/TOKEN_OPTIMIZATION.md) | `Implemented` | `AdaptiveTokenManager`, rolling `conversation_memory`, prefix templates & routing modes V1 |
| [Observability & Benchmarks](docs/OBSERVABILITY_BENCHMARKS.md) | `Implemented` | LLM/Retrieval/Agent metrics, IR `Recall@3`/`MRR`/`nDCG@3` methodology & verified results |
| [Security & Reliability](docs/SECURITY_RELIABILITY.md) | `Implemented` | Auth, 24-table RLS grant matrix, `anon` grant revocation, streaming `413` caps & injection fencing |
| [API Reference](docs/API_AND_DEPLOYMENT.md) | `Implemented` | All 10 Edge Functions, 12 SQL migrations, public RPC, & deployment commands |
| [Developer Operations](docs/DEVELOPER_OPERATIONS.md) | `Implemented` | Complete env variables, `config.jsonc`, CI/CD, 29-suite tests & troubleshooting playbook |
| [Future Architecture Roadmap](docs/FUTURE_ARCHITECTURE_ROADMAP.md) | `Planned` | Proposed Centralized Prompts, RBAC & OAuth, Strict AI Guardrails, Blueprint Caching, Routing V2 & OTel |

### Quick MCP Client Connection (`stdio`)
Add Milestone AI to Claude Desktop, Cursor, or any MCP-compatible client:
```json
{
  "mcpServers": {
    "milestone-ai": {
      "command": "node",
      "args": ["mcp/stdio.mjs"],
      "env": {
        "SUPABASE_URL": "https://your-project-ref.supabase.co",
        "SUPABASE_ANON_KEY": "your-supabase-anon-key",
        "MILESTONE_USER_JWT": "<OPTIONAL_SUPABASE_USER_JWT>",
        "GEMINI_API_KEY": "<OPTIONAL_FREE_GEMINI_KEY>"
      }
    }
  }
}
```
> Deterministic tools (`get_available_capabilities`, `get_model_information`, `analyze_text`), catalog resources, and all 4 prompts run offline even without database/LLM keys. See [docs/MCP_SERVER.md](docs/MCP_SERVER.md) for remote Streamable HTTP setup.

---

## 🚀 Getting Started Locally

### 1. Prerequisites
- **Node.js** >= 18.0.0
- **npm** >= 9.0.0
- Free [Supabase](https://supabase.com) account
- Free [Google AI Studio](https://aistudio.google.com) API key

### 2. Clone Repository
```bash
git clone https://github.com/Aw4k3/MileStoneAI.git
cd MileStoneAI
npm install
```

### 3. Environment Variables
Create a `.env.local` file in the project root (keep `GEMINI_API_KEY` exclusively in Supabase Secrets—never use `VITE_GEMINI_API_KEY` on the client):
```ini
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
VITE_VAPID_PUBLIC_KEY=your-vapid-public-key
```

### 4. Database Setup
1. In your [Supabase Dashboard](https://supabase.com), open the **SQL Editor**.
2. Run the migrations in `supabase/migrations/` in chronological order (`20261120000000_init_schema.sql` through `20261212000000_blueprint_studio.sql`) to initialize all tables under strict Row Level Security (RLS), `pgvector` + Postgres GraphRAG RPCs, isolated external MCP secrets, evaluation history, least-privilege `authenticated` grants (`anon` revoked), and Blueprint Studio (`studio_blueprints`, `studio_milestones`, `get_public_blueprint`).

### 5. Supabase Edge Functions (Optional for local dev, recommended for production)
Deploy the Deno edge functions to your Supabase project:
```bash
npx supabase functions deploy generate-roadmap
npx supabase functions deploy chat-mentor
npx supabase functions deploy estimate-duration
npx supabase functions deploy gemini-proxy
npx supabase functions deploy token-analytics
npx supabase functions deploy knowledge-base
npx supabase functions deploy mcp-server
npx supabase functions deploy mcp-client
npx supabase functions deploy studio-ai
npx supabase secrets set GEMINI_API_KEY=your-gemini-api-key
```

### 6. Run Local Development Server
```bash
npm run dev
```
Open **`http://localhost:5173`** in your browser.

---

## 🧪 Testing & Linting

```bash
# Check code syntax and lint rules
npm run lint

# Static type-check shared core, services, and tests
npm run typecheck

# Run offline unit and integration tests (Vitest + MockLLMProvider)
npm test

# Build production bundle
npm run build

# Preview production build locally
npm run preview

# Run official Milestone AI MCP Server locally (stdio or Streamable HTTP)
npm run mcp:stdio
npm run mcp:http

# Run reproducible Phase 7 IR / GraphRAG / Agent / Token Optimization evaluation suite
npm run evaluate
```

---

## 🔐 Security & Privacy

- **Row Level Security (RLS) & Least-Privilege Grants**: Legacy `anon`/`PUBLIC` privileges are explicitly revoked via `20261211050000_security_hardening.sql`; all user tables enforce `auth.uid() = user_id` (`WITH CHECK`), and external MCP secrets reside exclusively in service-role-only `mcp_server_secrets`.
- **Protected API Keys & Request Hardening**: AI inference and outbound MCP traffic run exclusively server-side through Edge Functions enforcing allowlisted CORS origins, streaming body size limits (`413`), sliding-window rate limits (`429`), SSRF CIDR/obfuscation blocking, and redacted errors ([docs/SECURITY_RELIABILITY.md](docs/SECURITY_RELIABILITY.md)).
- **Clean Authentication**: Secure session persistence with automatic stale-token purging and optional Google OAuth sign-in.

---

## 🤝 Contributing & License

Pull requests welcome! Please review [CONTRIBUTING.md](CONTRIBUTING.md) and our [issue templates](.github/ISSUE_TEMPLATE/bug_report.yml) for local CI requirements (`npm run lint`, `npm run typecheck`, `npm test`, `npm run evaluate`, `npm run build`).

This project is licensed under the [MIT License](LICENSE). Built on 100% free & open-source infrastructure for lifelong self-directed learners and technical builders.
