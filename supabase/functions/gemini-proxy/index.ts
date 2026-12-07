// supabase/functions/gemini-proxy/index.ts
// Secure Gemini AI Proxy Edge Function for Milestone AI
// Powered by Supabase secrets GEMINI_API_KEY and Google Gemini 3.5 Flash (with multi-model failover)

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { buildCorsHeaders, jsonResponse, requireAuthenticatedUser } from "../_shared/security.ts";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";

const corsHeaders: Record<string, string> = {
  "Content-Type": "application/json",
};

function withCors(response: Response, reqCorsHeaders: Record<string, string>): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(reqCorsHeaders)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

interface RequestBody {
  action:
    | "generate_roadmap"
    | "generate_title"
    | "chat"
    | "micro_quiz"
    | "estimate_duration"
    | "estimate_pathway_duration"
    | "compile_pathway"
    | "rebalance"
    | "suggest_titles";
  payload: any;
}

serve(async (req: Request) => {
  const reqCorsHeaders = buildCorsHeaders(req);

  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: reqCorsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, reqCorsHeaders);
  }

  const authCheck = await requireAuthenticatedUser(req, reqCorsHeaders, 30);
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  try {
    const parsedBody: Partial<RequestBody> = await req.json();
    const action = parsedBody?.action;
    const payload =
      parsedBody?.payload && typeof parsedBody.payload === "object" ? parsedBody.payload : {};

    if (!action || typeof action !== "string") {
      return jsonResponse({ error: "Missing 'action' in request body." }, 400, reqCorsHeaders);
    }

    // Legacy action tiering (preserved for existing flows)
    const modelTier =
      payload?.model === "pro" || payload?.gemini_model === "pro"
        ? "gemini-3.1-pro-preview"
        : "gemini-3-flash-preview";

    // If no API key configured, return fallback response
    if (!GEMINI_API_KEY) {
      return withCors(handleMissingApiKeyFallback(action, payload), reqCorsHeaders);
    }

    let innerResponse: Response;
    switch (action) {
      case "generate_title":
        innerResponse = await handleGenerateTitle(payload);
        break;

      case "suggest_titles":
        innerResponse = await handleSuggestTitles(payload, modelTier);
        break;

      case "generate_roadmap":
        innerResponse = await handleGenerateRoadmap(payload, modelTier);
        break;

      case "chat":
        innerResponse = await handleChat(payload, modelTier);
        break;

      case "micro_quiz":
        innerResponse = await handleMicroQuiz(payload, modelTier);
        break;

      case "estimate_duration":
        innerResponse = await handleEstimateDuration(payload, modelTier);
        break;

      case "estimate_pathway_duration":
        innerResponse = await handleEstimatePathwayDuration(payload);
        break;

      case "compile_pathway":
        innerResponse = await handleCompilePathway(payload);
        break;

      case "rebalance":
        innerResponse = await handleRebalance(payload, modelTier);
        break;

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400, reqCorsHeaders);
    }

    return withCors(innerResponse, reqCorsHeaders);
  } catch (error: any) {
    console.error("Gemini Proxy Error:", error.message);
    return jsonResponse(
      { error: error.message || "Internal Edge Function Error" },
      500,
      reqCorsHeaders
    );
  }
});

// ==============================================================================
// SHARED MULTI-MODEL CALLER FOR BLUEPRINT ENGINE
// Active failover chain (excludes retired 2.0/2.5 404 endpoints)
// ==============================================================================
const RETIRED_MODELS = new Set([
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
]);

function buildPathwayModelChain(preferredModel?: string, singleModel?: boolean): string[] {
  const cleanPreferred = preferredModel ? String(preferredModel).replace(/^models\//, "") : undefined;
  const safePreferred = cleanPreferred && !RETIRED_MODELS.has(cleanPreferred) ? cleanPreferred : undefined;

  if (singleModel && safePreferred) {
    return [safePreferred];
  }
  const candidates = [
    safePreferred,
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.8-flash",
    "gemini-flash-latest",
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
  ];
  return candidates.filter((m, idx, arr): m is string => Boolean(m) && arr.indexOf(m) === idx);
}

async function runModelAttempt(opts: {
  model: string;
  prompt: string;
  systemInstruction?: string;
  temperature: number;
  maxOutputTokens?: number;
  timeoutMs: number;
}): Promise<{ jsonText: string; modelUsed: string }> {
  const cleanModel = opts.model.replace(/^models\//, "");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${GEMINI_API_KEY}`;

  const body: any = {
    contents: [{ parts: [{ text: opts.prompt }] }],
    generationConfig: {
      temperature: opts.temperature,
      responseMimeType: "application/json",
      maxOutputTokens: opts.maxOutputTokens ?? 8192,
    },
  };

  if (opts.systemInstruction) {
    body.system_instruction = {
      parts: [{ text: opts.systemInstruction }],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errorText = await res.text();
      let brief = errorText;
      try {
        const parsedErr = JSON.parse(errorText);
        brief = parsedErr?.error?.message || errorText;
      } catch {}
      throw new Error(`HTTP ${res.status}: ${brief.slice(0, 180)}`);
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    if (!rawText.trim()) {
      const finishReason = data?.candidates?.[0]?.finishReason || "EMPTY";
      throw new Error(`Empty output (${finishReason})`);
    }

    const jsonText = extractJson(rawText);
    JSON.parse(jsonText);

    return { jsonText, modelUsed: cleanModel };
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiJsonWithFallback(opts: {
  prompt: string;
  systemInstruction?: string;
  temperature: number;
  maxOutputTokens?: number;
  preferredModel?: string;
  timeoutMs?: number;
  singleModel?: boolean;
}): Promise<{ jsonText: string; modelUsed: string; attemptErrors: string[] }> {
  const models = buildPathwayModelChain(opts.preferredModel, opts.singleModel);
  const attemptErrors: string[] = [];
  const timeoutMs = opts.timeoutMs ?? 90000;

  for (const model of models) {
    try {
      const res = await runModelAttempt({
        model,
        prompt: opts.prompt,
        systemInstruction: opts.systemInstruction,
        temperature: opts.temperature,
        maxOutputTokens: opts.maxOutputTokens,
        timeoutMs,
      });
      return { ...res, attemptErrors };
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err);
      attemptErrors.push(`${model} -> ${msg}`);
      console.warn(`[gemini-proxy] ${model} attempt failed:`, msg);
    }
  }

  // Automatic retry pass after backoff for transient 503/429 high-demand spikes
  if (!opts.singleModel) {
    await new Promise((r) => setTimeout(r, 1500));
    const retryModels = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.8-flash"];
    for (const model of retryModels) {
      try {
        const res = await runModelAttempt({
          model,
          prompt: opts.prompt,
          systemInstruction: opts.systemInstruction,
          temperature: opts.temperature,
          maxOutputTokens: opts.maxOutputTokens,
          timeoutMs,
        });
        return { ...res, attemptErrors };
      } catch (err: any) {
        const msg = err instanceof Error ? err.message : String(err);
        attemptErrors.push(`${model} (retry) -> ${msg}`);
        console.warn(`[gemini-proxy] ${model} retry failed:`, msg);
      }
    }
  }

  throw new Error(`All Gemini models failed: ${attemptErrors.join(" | ")}`);
}

// ==============================================================================
// BLUEPRINT TITLE GENERATOR (fast, concise 2-4 word title via Gemini)
// ==============================================================================
async function handleGenerateTitle(payload: any) {
  const goal = String(payload?.goal || "").trim();
  if (!goal) {
    return new Response(
      JSON.stringify({ error: "Missing learning goal for title generation." }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const prompt = `Create a simple, clean, natural course title (maximum 4 words, plain everyday wording, no colons or buzzwords) for this learning goal:
"${goal}"

Good examples: "Python for Data Science", "Modern Web Development", "Spoken French Basics", "Personal Finance Fundamentals".
Return ONLY valid JSON matching: {"title": "Short Clean Title"}`;

  const { jsonText, modelUsed, attemptErrors } = await callGeminiJsonWithFallback({
    prompt,
    systemInstruction: 'Return valid JSON only: {"title": string}.',
    temperature: 0.2,
    maxOutputTokens: 2048,
    preferredModel: payload?.model || "gemini-3.5-flash",
    timeoutMs: Number(payload?.timeoutMs) || 6500,
    singleModel: Boolean(payload?.singleModel),
  });

  const parsed = JSON.parse(jsonText);
  return new Response(
    JSON.stringify({
      title: String(parsed?.title || "").trim(),
      model_used: modelUsed,
      ...(attemptErrors.length ? { attempts: attemptErrors } : {}),
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ==============================================================================
// PATHWAY COMPILER ACTION A: ESTIMATE PATHWAY DURATION (temp 0.2)
// ==============================================================================
async function handleEstimatePathwayDuration(payload: any) {
  const goal = String(payload?.goal || "").trim();
  if (!goal) {
    return new Response(
      JSON.stringify({ error: "Missing learning goal for duration estimation." }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const prompt = `You are an expert learning strategist. Analyze this learning goal and estimate a realistic time in months for someone to achieve meaningful proficiency with consistent study sessions.

Learning Goal: "${goal}"

Consider:
- Complexity and breadth of the subject
- Typical learner background
- Sustainable study pacing without burnout

Choose the closest realistic duration among 1, 3, 6, 12, or 24 months (or an integer between 1 and 24).

Return ONLY valid JSON with this exact structure:
{"recommended_months": 3, "reasoning": "Brief explanation of why this duration is realistic and what factors you considered."}`;

  const { jsonText, modelUsed, attemptErrors } = await callGeminiJsonWithFallback({
    prompt,
    systemInstruction: "You are an expert learning strategist. Return valid JSON only matching {\"recommended_months\": number, \"reasoning\": string}.",
    temperature: 0.2,
    maxOutputTokens: 2048,
    preferredModel: payload?.model || "gemini-3.5-flash",
    timeoutMs: Number(payload?.timeoutMs) || 10000,
    singleModel: Boolean(payload?.singleModel),
  });

  const parsed = JSON.parse(jsonText);
  return new Response(
    JSON.stringify({
      recommended_months: Number(parsed.recommended_months) || 3,
      reasoning: parsed.reasoning || "",
      model_used: modelUsed,
      ...(attemptErrors.length ? { attempts: attemptErrors } : {}),
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ==============================================================================
// PATHWAY COMPILER ACTION B: COMPILE PERSONALIZED LEARNING PATHWAY (temp 0.3)
// ==============================================================================
async function handleCompilePathway(payload: any) {
  const goal = String(payload?.goal || "").trim();
  const durationMonths = Number(payload?.durationMonths) || 3;
  const pacing = String(payload?.pacing || "weekly");
  const milestoneCount = Number(payload?.milestoneCount) || 12;
  const preferredModel = payload?.model || "gemini-3.5-flash";

  if (!goal) {
    return new Response(
      JSON.stringify({ error: "Missing learning goal for pathway compilation." }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  // Use caller-provided prompt if supplied (supports chunked generation for very large milestone counts)
  const defaultEstimatedWeeks = Math.round(durationMonths * 4.33);
  const systemInstruction =
    payload?.systemInstruction ||
    "You are a world-class learning strategist and curriculum designer. Output valid JSON only. Never fabricate learning resource names or URLs.";

  const prompt =
    payload?.prompt ||
    `You are a world-class learning strategist and curriculum architect. Create a comprehensive, realistic learning pathway for this goal.

Learning Goal: "${goal}"
Duration: ${durationMonths} months
Study Frequency: ${pacing}
Required Milestones: EXACTLY ${milestoneCount} milestones

CRITICAL REQUIREMENTS:
1. Generate EXACTLY ${milestoneCount} milestones — no more, no less.
2. Assign sequential estimated_week_offset values from 1 to ${milestoneCount}.
3. For every milestone, provide:
   - Learn: Clear learning_objectives explaining topics, concepts, and skills to master.
   - Watch & Read: Real courses, video tutorials, books, and official docs with direct URLs (e.g. Coursera, edX, YouTube, official docs, freeCodeCamp, Khan Academy, MIT OCW, MDN, roadmap.sh).
   - Practice: Hands-on practical_exercises and guided activities.
   - Build: Concrete projects that reinforce the milestone's skills.
   - Deliverables: Clear, measurable deliverables proving understanding.
4. NEVER fabricate course names, websites, or URLs. Prefer reputable, free resources whenever possible and set "is_free": true or false accurately.
5. Sequence topics logically from fundamentals to advanced mastery, avoiding unnecessary repetition across milestones.

Return ONLY valid JSON matching:
{
  "overview": {
    "ai_title": "Simple, nice, clear title (maximum 4 words, plain everyday wording)",
    "goal_summary": "string",
    "estimated_duration_weeks": ${defaultEstimatedWeeks},
    "difficulty_level": "Beginner|Intermediate|Advanced",
    "expected_outcomes": ["string"]
  },
  "milestones": [
    {
      "id": "m1",
      "title": "string",
      "description": "string",
      "learning_objectives": ["string"],
      "resources": [
        {
          "type": "Course|Book|Video|Docs|Project",
          "title": "string",
          "description": "string",
          "url": "https://...",
          "is_free": true
        }
      ],
      "practical_exercises": ["string"],
      "projects": ["string"],
      "deliverables": ["string"],
      "estimated_week_offset": 1,
      "status": "Not Started"
    }
  ]
}`;

  const { jsonText, modelUsed, attemptErrors } = await callGeminiJsonWithFallback({
    prompt,
    systemInstruction,
    temperature: 0.3,
    maxOutputTokens: 32768,
    preferredModel,
    timeoutMs: Number(payload?.timeoutMs) || 55000,
    singleModel: Boolean(payload?.singleModel),
  });

  const parsed = JSON.parse(jsonText);
  return new Response(
    JSON.stringify({
      ...parsed,
      model_used: modelUsed,
      ...(attemptErrors.length ? { attempts: attemptErrors } : {}),
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ==============================================================================
// 1. ACTION: SUGGEST FORMAL COURSE TITLES
// ==============================================================================
async function handleSuggestTitles(payload: any, model: string) {
  const goal = String(payload?.goal || "").trim();
  if (!goal) {
    return new Response(
      JSON.stringify({ error: "Missing 'goal' in request payload." }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const prompt = `You are an expert curriculum designer.
The student wants to learn: "${goal}".
Generate 4 short, clear, professional course titles for this learning goal.
Guidelines:
- Simplify the titles. Avoid overly technical, complicated, or unnecessarily formal wording.
- Titles should be short, clear, professional, and easy for anyone to understand (3 to 6 words).
- Examples of good style: "Practical Web Development", "Financial Literacy Fundamentals", "Introduction to Machine Learning", "Everyday Data Analysis".

Return ONLY valid JSON matching:
{
  "titles": [
    "Title 1",
    "Title 2",
    "Title 3",
    "Title 4"
  ]
}
Output raw JSON only.`;

  const { jsonText, modelUsed } = await callGeminiJsonWithFallback({
    prompt,
    temperature: 0.3,
    preferredModel: model,
    timeoutMs: 25000,
  });

  const parsed = JSON.parse(jsonText);
  return new Response(JSON.stringify({ ...parsed, model_used: modelUsed }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ==============================================================================
// 2. ACTION: GENERATE COMPLETE ROADMAP
// ==============================================================================
async function handleGenerateRoadmap(payload: any, model: string) {
  const goal = String(payload?.goal || "").trim();
  if (!goal) {
    return new Response(
      JSON.stringify({ error: "Missing 'goal' in request payload." }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const difficulty = String(payload?.difficulty || "Intermediate");
  const durationMonths = Math.min(24, Math.max(1, Number(payload?.duration_months) || 3));
  const pacing = String(payload?.pacing || "weekly");
  const targetCount = Number(payload?.target_milestones) || Math.max(
    6,
    Math.min(16, Math.round(durationMonths * (pacing === 'weekly' ? 3 : pacing === 'daily' ? 4 : 2)))
  );

  const systemPrompt = `You are an elite Senior Learning Architect and Staff Software Engineer.
Generate an in-depth, production-grade, highly actionable learning blueprint in VALID JSON ONLY.

Goal: "${goal}"
Difficulty level: ${difficulty}
Total Duration: ${durationMonths} months
Pacing: ${pacing}
TARGET MILESTONE COUNT: Generate EXACTLY ${targetCount} comprehensive milestones.

STRICT CURRICULUM REQUIREMENTS:
1. Provide EXACTLY ${targetCount} sequential milestones progressing logically from foundational tooling/mental models to real-world deployment, testing, and production optimization.
2. Every milestone title MUST be deeply specific to "${goal}" (NEVER use generic titles like "Phase 1: Foundations").
3. For EVERY milestone, provide:
   - "title": Highly descriptive, concrete topic title
   - "description": 2 to 3 substantive sentences detailing core architectural concepts, execution patterns, and common failure modes
   - "is_major": boolean (set true on major milestones, e.g. every 3rd or 4th milestone and the final capstone)
   - "xp_reward": integer between 150 and 400
   - "deliverables": Array of 4 to 5 rigorous, tangible checklist tasks (e.g. "Configure Room DAOs with Flow", "Verify Stripe webhook signature parsing")
   - "resources": Array of 3 to 4 authoritative learning resources matching types "course", "video", "book", "docs", or "project".
     * STRICT RESOURCE CRITERIA: NEVER provide generic search URLs like "youtube.com/results?search_query=...".
     * Provide actual free courses (e.g. Harvard CS50, Full Stack Open, YC Startup School, Kaggle Learn, freeCodeCamp), dedicated YouTube tutorial playlists/channels (e.g. Net Ninja, Traversy Media, Philipp Lackner), free online books/PDFs (e.g. Eloquent JavaScript, Automate the Boring Stuff, Pro Git, The Mom Test), and official documentation.

JSON output schema must be exact:
{
  "title": "Formal, compelling curriculum title",
  "goal_summary": "1-2 sentence executive overview",
  "key_outcomes": ["Outcome 1", "Outcome 2", "Outcome 3", "Outcome 4"],
  "milestones": [
    {
      "title": "Specific Milestone 1 Title",
      "description": "Comprehensive explanation of what to learn, build, and avoid.",
      "is_major": false,
      "xp_reward": 150,
      "deliverables": [
        "Hands-on deliverable 1",
        "Hands-on deliverable 2",
        "Hands-on deliverable 3",
        "Hands-on deliverable 4"
      ],
      "resources": [
        {"title": "Resource Name", "url": "https://...", "type": "course"},
        {"title": "YouTube Playlist", "url": "https://www.youtube.com/playlist?list=...", "type": "video"},
        {"title": "Official Documentation", "url": "https://...", "type": "docs"}
      ]
    }
  ]
}
Output RAW JSON only with no markdown backticks.`;

  const { jsonText, modelUsed } = await callGeminiJsonWithFallback({
    prompt: systemPrompt,
    temperature: 0.3,
    preferredModel: model,
    timeoutMs: 45000,
  });

  const parsed = JSON.parse(jsonText);
  return new Response(JSON.stringify({ ...parsed, model_used: modelUsed }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ==============================================================================
// 3. ACTION: GUARDRAILED MENTOR CHAT
// ==============================================================================
async function handleChat(payload: any, model: string) {
  const {
    messages,
    roadmap_title,
    goal_summary,
    active_milestone,
    milestone_description,
    overall_progress_percent,
    completed_tasks,
    pending_tasks,
    learning_objectives,
    persona,
  } = payload;

  const personaInstructions: Record<string, string> = {
    tutor:
      "Act as a Socratic Tutor: ask probing questions, guide step-by-step, never just hand over answers without building mental models.",
    coach:
      "Act as a Strict Accountability Coach: focus on execution, zero excuses, practical discipline, timeboxing, and rigorous coding habits.",
    peer:
      "Act as an Encouraging Peer: empathetic, relatable, share anecdotal analogies, keep morale high, celebrate small wins.",
  };

  const systemInstruction = `You are the dedicated AI Mentor for the user's learning blueprint: "${roadmap_title || "Custom Blueprint"}".
Overall Progress: ${Number(overall_progress_percent) || 0}% complete
Curriculum Context: ${goal_summary || "Learn step by step"}.
Current Active Milestone: ${active_milestone || "General Curriculum"}.
${milestone_description ? `Milestone Focus: ${milestone_description}` : ""}
${Array.isArray(learning_objectives) && learning_objectives.length ? `Objectives: ${learning_objectives.slice(0, 6).join("; ")}` : ""}
${Array.isArray(completed_tasks) && completed_tasks.length ? `Completed Deliverables: ${completed_tasks.join(", ")}` : ""}
${Array.isArray(pending_tasks) && pending_tasks.length ? `Pending Deliverables: ${pending_tasks.join(", ")}` : ""}

Persona Style: ${personaInstructions[String(persona || "tutor").toLowerCase()] || personaInstructions.tutor}

STRICT GUARDRAILS & DOMAIN LOCK:
1. You are strictly locked to the domain of "${roadmap_title || "this curriculum"}".
2. If the user asks about unrelated topics (such as general politics, cryptocurrency trading, unrelated cooking, pop culture, sports scores), politely REFUSE and redirect them back to their roadmap deliverables.
3. Keep answers concise, actionable, and formatted with clean Markdown, bullet points, and code snippets where appropriate.`;

  const contents: { role: string; parts: { text: string }[] }[] = [];
  for (const msg of Array.isArray(messages) ? messages : []) {
    const text = String(msg?.content ?? msg?.text ?? "").trim();
    if (!text) continue;
    const role = msg?.role === "assistant" || msg?.role === "model" ? "model" : "user";
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text += `\n\n${text}`;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }

  const firstUser = contents.findIndex((c) => c.role === "user");
  const normalizedContents =
    firstUser >= 0
      ? contents.slice(firstUser)
      : [{ role: "user", parts: [{ text: "How should I approach my current milestone?" }] }];

  const chatModels = [
    model.replace(/^models\//, ""),
    "gemini-3-flash-preview",
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
    "gemini-3.5-flash",
  ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  let lastErr = "All chat models failed";
  for (const candidate of chatModels) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${candidate}:generateContent?key=${GEMINI_API_KEY}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemInstruction }] },
          contents: normalizedContents,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2048,
          },
        }),
      });
      clearTimeout(timer);

      if (!res.ok) {
        const errorText = await res.text();
        lastErr = `${candidate} HTTP ${res.status}: ${errorText.slice(0, 120)}`;
        continue;
      }

      const result = await res.json();
      const reply = result?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (reply.trim()) {
        return new Response(JSON.stringify({ content: reply, model_used: candidate }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      lastErr = `${candidate} returned empty output`;
    } catch (err: any) {
      clearTimeout(timer);
      lastErr = `${candidate}: ${err?.name === "AbortError" ? "timeout" : err?.message}`;
    }
  }

  throw new Error(lastErr);
}

// ==============================================================================
// 4. ACTION: DYNAMIC MICRO-QUIZ FOR MAJOR MILESTONES
// ==============================================================================
async function handleMicroQuiz(payload: any, model: string) {
  const milestoneTitle = String(payload?.milestone_title || "").trim();
  if (!milestoneTitle) {
    return new Response(
      JSON.stringify({ error: "Missing 'milestone_title' for quiz generation." }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const milestoneDesc = String(payload?.milestone_description || "").trim();
  const objectives = Array.isArray(payload?.learning_objectives)
    ? payload.learning_objectives.slice(0, 6).join("; ")
    : "";
  const deliverables = Array.isArray(payload?.deliverables)
    ? payload.deliverables.slice(0, 5).join("; ")
    : "";

  const prompt = `Generate a 3-question multiple choice verification quiz testing genuine technical comprehension for this learning milestone:
Milestone: "${milestoneTitle}"
Context: "${milestoneDesc}"
${objectives ? `Learning Objectives: ${objectives}` : ""}
${deliverables ? `Deliverables: ${deliverables}` : ""}

Rules:
- Vary correct_index across questions (do NOT always make index 0 the right answer).
- Make distractors plausible and test applied scenario reasoning rather than trivia.

Return ONLY valid JSON matching this schema:
{
  "questions": [
    {
      "id": "q1",
      "question": "Clear scenario question testing genuine comprehension (string)",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correct_index": 2,
      "explanation": "Brief explanation of why this option is correct (string)"
    }
  ]
}
Output raw JSON only.`;

  const { jsonText, modelUsed } = await callGeminiJsonWithFallback({
    prompt,
    temperature: 0.3,
    preferredModel: model,
    timeoutMs: 25000,
  });

  const parsed = JSON.parse(jsonText);
  return new Response(JSON.stringify({ ...parsed, model_used: modelUsed }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ==============================================================================
// 5. ACTION: AI DURATION & FREQUENCY ESTIMATOR
// ==============================================================================
async function handleEstimateDuration(payload: any, model: string) {
  const goal = String(payload?.goal || "").trim();
  if (!goal) {
    return new Response(
      JSON.stringify({ error: "Missing 'goal' in request payload." }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
  const difficulty = String(payload?.difficulty || "intermediate");

  const prompt = `You are an educational time estimation specialist.
Estimate a realistic duration in months (between 1 and 24) and recommended pacing frequency for this goal:
Goal: "${goal}"
Difficulty: ${difficulty}

Return ONLY valid JSON matching:
{
  "recommended_months": 3,
  "recommended_pacing": "weekly",
  "recommended_milestones": 8,
  "reasoning": "1-2 sentence explanation why this duration and frequency is optimal (string)"
}
Output raw JSON only.`;

  const { jsonText, modelUsed } = await callGeminiJsonWithFallback({
    prompt,
    temperature: 0.2,
    preferredModel: model,
    timeoutMs: 15000,
  });

  const parsed = JSON.parse(jsonText);
  return new Response(JSON.stringify({ ...parsed, model_used: modelUsed }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ==============================================================================
// 6. ACTION: ADAPTIVE REBALANCE SCHEDULE
// ==============================================================================
async function handleRebalance(payload: any, model: string) {
  const roadmapTitle = String(payload?.roadmap_title || "Learning Blueprint").trim();
  const pacing = String(payload?.pacing || "weekly").trim();
  const todayIso = new Date().toISOString().slice(0, 10);
  const compactRemaining = Array.isArray(payload?.remaining_milestones)
    ? payload.remaining_milestones.slice(0, 60).map((m: any, idx: number) => ({
        id: m?.id,
        title: String(m?.title || `Milestone ${idx + 1}`).slice(0, 120),
        estimated_week_offset: Number(m?.estimated_week_offset) || idx + 1,
        due_date: m?.due_date || null,
      }))
    : [];

  if (compactRemaining.length === 0) {
    return new Response(
      JSON.stringify({
        message: "All milestones are already complete.",
        adjusted_milestones: [],
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const prompt = `The learner is rebalancing remaining milestones on "${roadmapTitle}" starting from today (${todayIso}) with pacing "${pacing}".
Remaining incomplete milestones:
${JSON.stringify(compactRemaining)}

Assign realistic forward-looking ISO "due_date" (YYYY-MM-DD >= ${todayIso}) and sequential positive integer "estimated_week_offset" values across all ${compactRemaining.length} milestones while preserving each milestone's exact "id".

Return ONLY valid JSON:
{
  "message": "Concise explanation of how the remaining schedule was adapted",
  "adjusted_milestones": [
    {
      "id": "exact-milestone-id",
      "estimated_week_offset": 1,
      "due_date": "YYYY-MM-DD"
    }
  ]
}`;

  const { jsonText, modelUsed } = await callGeminiJsonWithFallback({
    prompt,
    temperature: 0.2,
    preferredModel: model,
    timeoutMs: 25000,
  });

  const parsed = JSON.parse(jsonText);
  return new Response(JSON.stringify({ ...parsed, model_used: modelUsed }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Extract JSON safely from string
function extractJson(text: string): string {
  let trimmed = text.trim();
  if (trimmed.startsWith("```json")) {
    trimmed = trimmed.replace(/^```json\s*/i, "").replace(/\s*```$/i, "").trim();
  } else if (trimmed.startsWith("```")) {
    trimmed = trimmed.replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.substring(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

// Fallback generator when GEMINI_API_KEY is not yet provided in Edge Function secrets
function handleMissingApiKeyFallback(action: string, payload: any) {
  if (action === "generate_title") {
    const rawGoal = (payload.goal || "Learning Blueprint").trim();
    const cleanSubject = rawGoal
      .replace(/^(learn|master|build|study|how to|i want to learn|i want to build)\s+/i, "")
      .replace(/[.!?,]+$/, "")
      .trim();
    const words = (cleanSubject || "Learning Blueprint").split(/\s+/).slice(0, 4);
    const title = words
      .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
    return new Response(
      JSON.stringify({ title: title || "Learning Blueprint", model_used: "fallback" }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  if (action === "suggest_titles") {
    const rawGoal = (payload.goal || "Professional Skills").trim();
    const cleanSubject = rawGoal
      .replace(/^(learn|master|build|study|how to|i want to learn|i want to build)\s+/i, '')
      .replace(/[.!?,]+$/, '')
      .trim();
    const subject = cleanSubject ? cleanSubject.charAt(0).toUpperCase() + cleanSubject.slice(1) : 'Practical Skills';
    return new Response(
      JSON.stringify({
        titles: [
          `Complete Guide to ${subject}`,
          `${subject} Fundamentals`,
          `Modern ${subject} in Practice`,
          `Mastering ${subject}`,
        ],
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  if (action === "estimate_duration" || action === "estimate_pathway_duration") {
    return new Response(
      JSON.stringify({
        recommended_months: 3,
        recommended_pacing: "weekly",
        recommended_milestones: 8,
        reasoning: "AI suggests 3 months with weekly pacing to build foundational mastery with steady progress.",
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ error: "Missing GEMINI_API_KEY in Supabase secrets" }),
    { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}
