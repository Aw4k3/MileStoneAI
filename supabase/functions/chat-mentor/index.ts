// supabase/functions/chat-mentor/index.ts
// Milestone AI: Context-Aware Streaming AI Mentor Edge Function

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { buildCorsHeaders, jsonResponse, requireAuthenticatedUser } from "../_shared/security.ts";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";

const PERSONA_INSTRUCTIONS: Record<string, string> = {
  tutor:
    "Act as a Socratic Tutor: explain mental models clearly, guide step-by-step, and end with one sharp diagnostic check or follow-up prompt when helpful.",
  coach:
    "Act as a Strict Accountability Coach: prioritize execution, concrete milestones, timeboxing, verification checks, and direct unvarnished feedback.",
  peer:
    "Act as an Encouraging Study Peer: practical, collaborative, relatable analogies, keeping momentum high without losing technical rigor.",
};

const CANDIDATE_MODELS = [
  "gemini-3-flash-preview",
  "gemini-flash-latest",
  "gemini-flash-lite-latest",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-pro-preview",
];

function normalizeConversation(chatHistory: any[], latestMessage: string) {
  const rawTurns: { role: "user" | "model"; text: string }[] = [];

  for (const msg of Array.isArray(chatHistory) ? chatHistory : []) {
    const text = String(msg?.text ?? msg?.content ?? "").trim();
    if (!text) continue;
    const role = msg?.role === "assistant" || msg?.role === "model" ? "model" : "user";
    rawTurns.push({ role, text });
  }

  const trimmedLatest = String(latestMessage || "").trim();
  if (trimmedLatest) {
    const lastTurn = rawTurns[rawTurns.length - 1];
    if (!lastTurn || lastTurn.role !== "user" || lastTurn.text !== trimmedLatest) {
      rawTurns.push({ role: "user", text: trimmedLatest });
    }
  }

  // Gemini requires contents to begin with a 'user' turn and alternate roles cleanly
  const firstUserIdx = rawTurns.findIndex((t) => t.role === "user");
  const validTurns = firstUserIdx >= 0 ? rawTurns.slice(firstUserIdx) : [];

  const merged: { role: "user" | "model"; parts: { text: string }[] }[] = [];
  for (const turn of validTurns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.parts[0].text += `\n\n${turn.text}`;
    } else {
      merged.push({ role: turn.role, parts: [{ text: turn.text }] });
    }
  }

  if (merged.length === 0) {
    merged.push({
      role: "user",
      parts: [{ text: "How should I approach my active milestone right now?" }],
    });
  }

  return merged;
}

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, corsHeaders);
  }

  const authCheck = await requireAuthenticatedUser(req, corsHeaders, 30);
  if ("errorResponse" in authCheck) {
    return authCheck.errorResponse;
  }

  if (!GEMINI_API_KEY) {
    return jsonResponse({ error: "GEMINI_API_KEY secret is not configured on Supabase." }, 500, corsHeaders);
  }

  const jsonError = (error: string, status: number) =>
    jsonResponse({ error }, status, corsHeaders);

  try {
    const payload = await req.json();
    const ctx = payload?.roadmapContext || {
      title: payload?.roadmap_title || "Custom Blueprint",
      goalSummary: payload?.goal_summary || "",
      overallProgressPercent: payload?.overallProgressPercent || 0,
      activeMilestone: payload?.activeMilestone || payload?.active_milestone || "Getting Started",
      milestoneDescription: payload?.milestoneDescription || "",
      learningObjectives: payload?.learningObjectives || [],
      completedTaskTitles: payload?.completedTaskTitles || [],
      pendingTaskTitles: payload?.pendingTaskTitles || [],
      practicalExercises: payload?.practicalExercises || [],
      projects: payload?.projects || [],
    };

    const personaKey = String(payload?.persona || "tutor").toLowerCase();
    const personaStyle = PERSONA_INSTRUCTIONS[personaKey] || PERSONA_INSTRUCTIONS.tutor;

    const systemInstructionText = `You are the dedicated AI Mentor for Milestone AI supporting the user's learning blueprint "${ctx.title || "Custom Blueprint"}".

PERSONA STYLE:
${personaStyle}

CURRENT BLUEPRINT & MILESTONE CONTEXT:
- Blueprint: ${ctx.title || "Custom Blueprint"} (${Number(ctx.overallProgressPercent) || 0}% complete)
- Overall Goal: ${ctx.goalSummary || "Master core skills step by step"}
- Active Milestone: ${ctx.activeMilestone || "Core Foundations"}
${ctx.milestoneDescription ? `- Milestone Focus: ${ctx.milestoneDescription}` : ""}
- Learning Objectives: ${(ctx.learningObjectives || []).slice(0, 6).join("; ") || "Not specified"}
- Completed Deliverables: ${(ctx.completedTaskTitles || []).join(", ") || "None yet"}
- Pending Deliverables: ${(ctx.pendingTaskTitles || []).join(", ") || "Active deliverables"}
${ctx.practicalExercises?.length ? `- Exercises: ${(ctx.practicalExercises || []).slice(0, 4).join("; ")}` : ""}
${ctx.projects?.length ? `- Projects: ${(ctx.projects || []).slice(0, 3).join("; ")}` : ""}

GUIDELINES:
1. Stay anchored to "${ctx.title || "this curriculum"}" and prioritize the user's pending deliverables and active milestone.
2. Keep replies crisp, structured, and actionable—use Markdown headings, concise bullets, and runnable code blocks when useful.
3. If asked off-topic questions unrelated to learning or this blueprint, redirect politely back to the active milestone.`;

    const contents = normalizeConversation(
      payload?.chatHistory || payload?.messages || [],
      payload?.message || payload?.text || ""
    );

    let streamResponse: Response | null = null;
    let activeModel = "";
    const attemptErrors: string[] = [];

    for (const model of CANDIDATE_MODELS) {
      if (req.signal?.aborted) {
        return jsonError("Request aborted by client.", 499);
      }

      const connectController = new AbortController();
      const connectTimeout = setTimeout(() => connectController.abort(), 8000);
      const onClientAbort = () => connectController.abort();
      req.signal?.addEventListener("abort", onClientAbort, { once: true });

      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${GEMINI_API_KEY}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: connectController.signal,
          body: JSON.stringify({
            contents,
            system_instruction: { parts: [{ text: systemInstructionText }] },
            generationConfig: {
              temperature: 0.7,
              maxOutputTokens: 2048,
            },
          }),
        });

        clearTimeout(connectTimeout);
        req.signal?.removeEventListener("abort", onClientAbort);

        if (res.ok && res.body) {
          streamResponse = res;
          activeModel = model;
          break;
        }

        const errText = await res.text();
        attemptErrors.push(`${model}: HTTP ${res.status}`);
        console.warn(`[chat-mentor] ${model} HTTP ${res.status}:`, errText.slice(0, 200));
      } catch (err: any) {
        clearTimeout(connectTimeout);
        req.signal?.removeEventListener("abort", onClientAbort);
        const msg = err?.name === "AbortError" ? "connection timeout (8s)" : err?.message || String(err);
        attemptErrors.push(`${model}: ${msg}`);
        console.warn(`[chat-mentor] ${model} failed:`, msg);
      }
    }

    if (!streamResponse || !streamResponse.body) {
      return jsonError(
        `AI Mentor models are temporarily unavailable (${attemptErrors.slice(0, 3).join(", ")}).`,
        502
      );
    }

    const reader = streamResponse.body.getReader();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let buffer = "";
    let closed = false;

    const safeEnqueue = (controller: ReadableStreamDefaultController, text: string) => {
      if (closed) return;
      try {
        controller.enqueue(encoder.encode(text));
      } catch {
        closed = true;
      }
    };

    const safeClose = (controller: ReadableStreamDefaultController) => {
      if (closed) return;
      closed = true;
      try {
        controller.close();
      } catch {
        // already closed
      }
    };

    const emitSseLine = (controller: ReadableStreamDefaultController, line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) return;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") return;

      try {
        const parsed = JSON.parse(dataStr);
        const parts = parsed?.candidates?.[0]?.content?.parts || [];
        const chunkText = parts.map((p: any) => p?.text || "").join("");
        if (chunkText) {
          safeEnqueue(controller, `data: ${JSON.stringify({ chunk: chunkText })}\n\n`);
        }
      } catch {
        // Ignore partial SSE keepalive frames
      }
    };

    req.signal?.addEventListener(
      "abort",
      () => {
        closed = true;
        reader.cancel().catch(() => {});
      },
      { once: true }
    );

    const stream = new ReadableStream({
      async pull(controller) {
        if (closed) return;
        try {
          const { done, value } = await reader.read();
          if (done) {
            if (buffer.trim()) {
              emitSseLine(controller, buffer);
              buffer = "";
            }
            safeEnqueue(controller, "data: [DONE]\n\n");
            safeClose(controller);
            return;
          }

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || "";

          for (const line of lines) {
            emitSseLine(controller, line);
          }
        } catch (err: any) {
          if (!closed) {
            console.warn("[chat-mentor] stream read notice:", err?.message || err);
            safeEnqueue(controller, "data: [DONE]\n\n");
            safeClose(controller);
          }
        }
      },
      cancel() {
        closed = true;
        reader.cancel().catch(() => {});
      },
    });

    return new Response(stream, {
      headers: {
        ...corsHeaders,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Mentor-Model": activeModel,
      },
    });
  } catch (error: any) {
    console.error("[chat-mentor] error:", error?.message || error);
    return jsonError(error?.message || "Internal error in chat-mentor", 500);
  }
});
