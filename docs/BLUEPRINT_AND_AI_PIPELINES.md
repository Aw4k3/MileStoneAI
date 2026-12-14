# Blueprint Pipelines, Studio Sharing, AI Mentor & Integrations

> **Status:** `[IMPLEMENTED — CURRENT PRODUCTION ARCHITECTURE]` · Covers the 4-Step Curriculum Compiler, Blueprint Studio + Branded QR Engine, Context-Injected AI Mentor, Web Push Integration, and exact operational boundaries.

---

## 1. Curriculum Blueprint Generation Pipeline (4-Step Wizard)

Unlike raw chat prompts that output unstructured reading lists, Milestone AI compiles time-calibrated curricula using client calibration (`src/lib/constants.js`), Edge orchestration (`gemini-proxy` -> `supabase/functions/_shared/services/aiWorkflows.ts`), and relational Postgres persistence.

### Pipeline Sequence Diagram

```mermaid
sequenceDiagram
    actor Learner
    participant Wizard as WizardPage.jsx + gemini.js
    participant Proxy as Edge: gemini-proxy
    participant Core as core/models.ts + validation.ts
    participant Gemini as Google Gemini API
    participant DB as Supabase Postgres (RLS)

    Learner->>Wizard: 1. Goal & Title (optional generate_title / suggest_titles)
    Wizard->>Proxy: 2. POST action: estimate_pathway_duration
    Proxy->>Core: DefaultModelRouter.selectModels("duration_estimation")
    Proxy->>Gemini: Structured JSON duration prompt (temp 0.2)
    Gemini-->>Wizard: { recommended_months, reasoning, model_used, usage }
    Wizard->>Core: Apply Overload Guard & calculateMilestones(duration, pacing)
    Learner->>Wizard: 4. Confirm Parameters -> Generate Blueprint
    alt expectedCount <= 20
        Wizard->>Proxy: 1x POST compile_pathway (95s timeout, up to 2 attempts)
    else expectedCount > 20
        Wizard->>Proxy: Chunked batches (CHUNK_SIZE=16, bounded concurrency=2)
    end
    Proxy->>Gemini: compile_pathway (maxOutputTokens: 32768)
    Gemini-->>Wizard: Validated milestones + deliverables + resources
    Wizard->>DB: Insert roadmaps -> milestones -> deliverables -> resources
```

### Key Implementation Mechanics

- **Overload Safeguards & Pacing Calculation (`supabase/functions/_shared/core/validation.ts`):**
  - Pacing cadences (`PACING_OPTIONS`): `daily` (`1d`), `every_3_days` (`3d`), `weekly` (`7d`), `biweekly` (`14d`), `monthly` (`30d`).
  - Long-horizon goals (`durationMonths > 6` or extreme milestone densities) block unsustainable `daily` cramming and suggest healthier `weekly` or `biweekly` intervals cleanly.
- **Resilient Chunked Compilation (`src/lib/gemini.js`):**
  - If an ambitious multi-year roadmap requests `> 20` milestones, `generateRoadmapWithAI()` partitions compilation into batches of `CHUNK_SIZE = 16` with concurrency capped at `2` workers, merging deliverables cleanly and validating milestone counts with deterministic date assignment.
- **Verification Micro-Quizzes & 1-Click AI Rebalance (`RoadmapPage.jsx`):**
  - Each milestone unlocks a 3-question conceptual check via `micro_quiz` (`TASK_ROUTING_POLICIES.micro_quiz`, fallback offline deterministic questions if network fails).
  - Triggering **AI Rebalance** (`action: "rebalance"`) adjusts due dates solely for incomplete upcoming milestones, leaving all completed milestones and deliverable checkboxes intact (`computeEvenRebalanceSchedule()` deterministic fallback).
- **Zero-Cost Exports:** Client-side serialization exports complete blueprints into `.md` (Markdown curriculum syllabus), `.ics` (RFC-compliant iCalendar VEVENT schedule), and raw `.json`.

---

## 2. Blueprint Studio, Public Sharing & Branded QR Engine

**Blueprint Studio** turns learners and educators into curriculum publishers while guaranteeing strict isolation between creator master records and individual learner progress.

### Isolation & Cloning Workflow

```mermaid
flowchart LR
    Creator["Authenticated Creator (/studio)"] -->|"Manual or studio-ai Draft"| Draft["studio_blueprints + studio_milestones<br/>(Creator Owner RLS)"]
    Draft -->|"Verify External URLs"| Probe["verifyAndFilterStudioResources()<br/>HEAD -> GET Range 3.2s + SSRF Guard"]
    Probe -->|"Drop HTTP != 200 &amp; Placeholders"| Publish["Publish (is_public=true, status='published')"]
    Publish --> Slug["Permanent URL (/blueprint/:slug)"]
    Publish --> QR["BrandedQrModal (1024px EC-H PNG + Centered Logo)"]
    Slug --> Visitor["Zero-Login Visitor (PublicBlueprintPage)"]
    Visitor -->|"get_public_blueprint(p_slug) SECURITY DEFINER"| Read["Full Curriculum Read-Only View (Zero Creator PII)"]
    Visitor -->|"Login + Add to My Curriculum"| Clone["buildImportedCurriculumPayload()"]
    Clone -->|"UNIQUE (user_id, source_blueprint_id)"| LearnerCopy["roadmaps + milestones + deliverables + resources<br/>Independent Progress, AI Mentor &amp; Rebalance"]
```

### Technical Details

1. **Creator AI Workflows & Live HTTP Verification (`_shared/services/studioWorkflows.ts` -> `studio-ai`):**
   - Supported actions (`20 req/min`, `256 KB` cap):
     - `generate_blueprint`: Generates full multi-milestone course specifications with descriptions, effort estimates, learning objectives, key topics, Markdown study notes, practical activities, and curated resources.
     - `regenerate_milestone`: Rewrites a single stage while preserving surrounding sequence context.
     - `rebalance_learner_blueprint`: Rebalances an imported learner blueprint considering hours/week and self-reported struggling topics (`rebalance_learner_blueprint`).
   - **SSRF-Safe Resource Validator (`verifyAndFilterStudioResources()`):** Every AI-recommended URL is screened through `validateExternalMcpUrl(..., { allowLocalHttp: false })` and `PLACEHOLDER_HOST_RE`, then probed concurrently (batch concurrency `5`, `3.2s` timeout, max `20` unique URLs) via `HEAD` with automatic fallback to `GET` (`Range: bytes=0-0`). Broken (`404`/`5xx`), unreachable, or internal URLs are automatically stripped and surfaced in stats (`candidateResources`, `verifiedResources`, `removedUnverified`).
2. **Branded QR Code Engine (`src/lib/brandedQr.js`):**
   - Renders `1024x1024` pixel PNGs via `qrcode` at **Error Correction Level `H`** (`~30%` damage recovery), encoding `https://<origin>/blueprint/<slug>`.
   - Places Milestone AI's official emblem (`/icons/pwa-512x512.png`, fallback `/favicon.svg`) centrally inside a rounded white halo occupying `logoBoxFraction: 0.21` (`~4.4%` canvas area — safely under EC-H threshold). Verified programmatically end-to-end using `jsqr` decoding in `tests/studio/brandedQr.test.ts`.
3. **Zero-Login Public View & Auth Redirect Preservation (`PublicBlueprintPage.jsx`, `usePublicBlueprint.js`, `AuthPage.jsx`):**
   - Unauthenticated visitors inspect complete curriculums via Postgres `SECURITY DEFINER` RPC `public.get_public_blueprint(p_slug)` without requiring `anon` `SELECT` permissions on `studio_blueprints`.
   - Clicking **Progress Tracking**, **AI Mentor**, **AI Rebalance**, or **Add to My Curriculum** while logged out routes through `/auth?redirect=/blueprint/<slug>?addPrompt=1`, preserving destination state cleanly across email/password login, signup verification, and Google OAuth.
   - Cloned enrollments store `roadmaps.source_blueprint_id` (enforcing `idx_roadmaps_user_source_blueprint` unique constraint to prevent accidental duplicate imports) and fallback cleanly to per-user `localStorage` when offline.

---

## 3. AI Mentor & Prompt Engineering Architecture (`chat-mentor` & `promptTemplates.ts`)

### Mentor Stream & Agent Pipeline

- **Entrypoints:** Primary `POST /functions/v1/chat-mentor` (`text/event-stream` SSE with `X-Mentor-Model` response header) and non-streaming/fallback `gemini-proxy` (`action: "chat"`).
- **Pedagogical Personas:** `tutor` (Socratic questioning), `coach` (strict execution accountability), `peer` (collaborative guidance) — defined cleanly in `PERSONA_DIRECTIVES` inside `_shared/core/promptTemplates.ts`.
- **Prefix-Cache-Ordered System Prompt (`buildMentorPromptPair`):**
  - Places invariant rules (`STABLE_MENTOR_PREFIX`) **first** before dynamic context (`BLUEPRINT`, `PROGRESS`, `MILESTONE`, `DONE`, `PENDING`, `MEMORY_SUMMARY`, `CONSTRAINTS_&_FACTS`, and optional RAG `GROUNDING_RULE`) to maximize Gemini implicit prefix caching (`cachedContentTokenCount`).
  - Simple queries (`classifyQueryComplexity() === 'simple'`) inject `BREVITY: Answer directly in <= 140 words...` and omit optional `goalSummary` / `projects` / `exercises` lists to trim input/output tokens.
- **SSE Event Wire Protocol:**
  - `data: {"type":"agent_status","status":"planning"|"tool_executing"|"awaiting_confirmation"|"completed", ...}`
  - `data: {"chunk":"..."}` (incremental text delta or buffered answer)
  - `data: {"type":"telemetry","model_used":...,"usage":...,"optimization":...,"retrieval"?:...,"agent"?:...}`
  - `data: [DONE]`

### Verified Implementation Boundaries (Important vs Planned V2)

- **Implicit Prompt Caching Only:** Milestone AI orders prompts prefix-first and parses `usageMetadata.cachedContentTokenCount` (pricing cached hits at `0.25x` indicative input rates), **but `GeminiProvider` does not invoke Gemini's explicit `cachedContents` REST resource API**.
- **Prompt Split Across Services:** While `aiWorkflows.ts` uses centralized builders in `_shared/core/promptTemplates.ts`, `studioWorkflows.ts` and `ragService.ts` optional helpers retain workflow-specific prompt strings inline inside their TypeScript modules. Unifying all prompts under a single versioned registry is specified in [`FUTURE_ARCHITECTURE_ROADMAP.md`](FUTURE_ARCHITECTURE_ROADMAP.md#a-centralized-system-prompt-architecture-planned).

---

## 4. Background Processing Model, PWA & Web Push Notifications

### Execution Model (Zero External Job Queues)

Per the codebase audit (`supabase/functions/`, `supabase/config.jsonc`), Milestone AI runs **no background cron schedulers (`pg_cron`), message queues (`pgmq`), Redis/BullMQ workers, or detached worker dynos**:
- Document chunking, `gemini-embedding-001` batch embedding (`50` chunks/batch), Knowledge Graph extraction, live Studio HTTP link auditing, conversation summarization refreshes, and Web Push dispatches execute **asynchronously in-request or non-blocking within active HTTP/SSE Edge Function invocations**.

### Idempotent Web Push Pipeline (`src/sw.js` & `send-push-notification`)

1. **Client Subscription (`SettingsPage.jsx` + `src/lib/pushConfig.js`):** Checks browser capability & iOS standalone mode via `detectPlatformInfo()`, registers VAPID `PushManager.subscribe` with `VITE_VAPID_PUBLIC_KEY`, and persists subscription keys (`endpoint`, `p256dh`, `auth`, `is_standalone`) to `public.push_subscriptions`.
2. **Idempotent Dispatch (`src/lib/pushDispatch.js` -> `send-push-notification`):**
   - Client caches up to `200` notified `eventKey`s locally (`milestone_ai_${userId}_notified_events`).
   - Edge function checks `user_settings.push_enabled` and category toggles in `notification_preferences` JSONB, inserts `(user_id, event_key)` into `notification_events` (`UNIQUE` violation silently deduplicates with `{ duplicate: true }`), dispatches encrypted Web Push payloads via `web-push@3.6.7` (`TTL: 86400`), and deletes expired endpoints returning HTTP `404` or `410`.
3. **Service Worker Routing (`src/sw.js`):** Handles `push` -> `registration.showNotification`, `notificationclick` -> focuses window and posts `MILESTONE_NAVIGATE` to `App.jsx`'s `ServiceWorkerBridge`, and `pushsubscriptionchange` notification broadcasts.
