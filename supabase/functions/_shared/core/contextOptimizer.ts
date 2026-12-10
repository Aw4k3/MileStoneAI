// supabase/functions/_shared/core/contextOptimizer.ts
// Adaptive conversation & retrieval token optimizer: deduplication, constraint/fact retention,
// sliding-window relevance selection, extractive/LLM rolling memory, and baseline diffing.

import { estimateTextTokens, parseGeminiUsageMetadata, buildEstimatedUsage } from './tokenEstimator.ts';
import type {
  ChatTurnMessage,
  ContextMessageInput,
  ContextOptimizationInput,
  ContextOptimizationResult,
  RetrievedChunk,
  TaskComplexity,
  TokenManager,
  TokenUsageBreakdown,
} from './types.ts';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
  'is', 'are', 'was', 'were', 'be', 'been', 'this', 'that', 'these', 'those', 'it', 'its',
  'how', 'what', 'why', 'when', 'where', 'which', 'can', 'could', 'should', 'would', 'will',
  'do', 'does', 'did', 'have', 'has', 'had', 'i', 'you', 'we', 'my', 'your', 'please', 'help',
]);

const DEFAULT_HISTORY_BUDGETS: Record<TaskComplexity, number> = {
  simple: 900,
  standard: 1800,
  complex: 2600,
};

const DEFAULT_CONTEXT_BUDGETS: Record<TaskComplexity, number> = {
  simple: 600,
  standard: 1200,
  complex: 2000,
};

function tokenizeKeywords(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_+#.-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function jaccardAndOverlapSimilarity(tokensA: string[], tokensB: string[]): { jaccard: number; overlap: number } {
  if (tokensA.length === 0 && tokensB.length === 0) return { jaccard: 1, overlap: 1 };
  if (tokensA.length === 0 || tokensB.length === 0) return { jaccard: 0, overlap: 0 };
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  const minSize = Math.min(setA.size, setB.size);
  return {
    jaccard: union === 0 ? 0 : intersection / union,
    overlap: minSize === 0 ? 0 : intersection / minSize,
  };
}

function jaccardSimilarity(tokensA: string[], tokensB: string[]): number {
  return jaccardAndOverlapSimilarity(tokensA, tokensB).jaccard;
}

function normalizeForDupCheck(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[`'".,!?;:()[\]{}]/g, '')
    .trim();
}

function normalizeRole(role: ContextMessageInput['role']): 'user' | 'model' {
  return role === 'assistant' || role === 'model' ? 'model' : 'user';
}

function scoreLexicalOverlap(text: string, query: string): number {
  if (!query.trim()) return 0;
  const qTokens = tokenizeKeywords(query);
  if (qTokens.length === 0) return 0;
  const tSet = new Set(tokenizeKeywords(text));
  let hits = 0;
  for (const qt of qTokens) {
    if (tSet.has(qt)) hits += 1;
  }
  return hits / qTokens.length;
}

const FACT_SIGNAL_RE =
  /\b(using|use|prefer|must|constraint|budget|deadline|target|stack|version|error|exception|failed|decided|decision|instead of|without|avoid|free|supabase|postgres|react|python|rust|typescript|node|deno|gemini)\b/i;

export function extractPreservedFacts(
  turns: Array<{ role: string; text: string }>,
  existingFacts: string[] = [],
  maxFacts = 8
): string[] {
  const seenNorm = new Set<string>();
  const facts: string[] = [];

  const pushFact = (raw: string) => {
    const clean = String(raw || '').replace(/\s+/g, ' ').trim();
    if (clean.length < 12 || clean.length > 180) return;
    const norm = clean.toLowerCase();
    if (seenNorm.has(norm)) return;
    seenNorm.add(norm);
    facts.push(clean);
  };

  for (const f of existingFacts) {
    pushFact(f);
  }

  for (const turn of turns) {
    if (facts.length >= maxFacts) break;
    const lines = String(turn.text || '')
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 14 && s.length <= 170);

    for (const sentence of lines) {
      if (facts.length >= maxFacts) break;
      if (FACT_SIGNAL_RE.test(sentence)) {
        pushFact(sentence);
      }
    }
  }

  return facts.slice(0, maxFacts);
}

export function buildExtractiveMemorySummary(
  prunedTurns: ChatTurnMessage[],
  priorSummary = '',
  preservedFacts: string[] = [],
  maxChars = 720
): string {
  const parts: string[] = [];
  const cleanPrior = String(priorSummary || '').trim();
  if (cleanPrior) {
    parts.push(cleanPrior.slice(0, 320));
  }

  if (preservedFacts.length > 0) {
    parts.push(`Key facts: ${preservedFacts.slice(0, 4).join('; ')}`);
  }

  const userTopics = prunedTurns
    .filter((t) => t.role === 'user')
    .slice(-3)
    .map((t) => t.text.replace(/\s+/g, ' ').trim().slice(0, 100));

  if (userTopics.length > 0) {
    parts.push(`Earlier questions: ${userTopics.join(' | ')}`);
  }

  const combined = parts.join(' ').trim();
  return combined.length <= maxChars ? combined : `${combined.slice(0, maxChars - 3).trim()}...`;
}

export function buildLlmSummaryPrompt(
  priorSummary: string,
  turnsToAbsorb: ChatTurnMessage[],
  preservedFacts: string[]
): { systemInstruction: string; prompt: string } {
  const transcript = turnsToAbsorb
    .map((t) => `${t.role === 'model' ? 'Mentor' : 'Learner'}: ${t.text.slice(0, 350)}`)
    .join('\n');

  return {
    systemInstruction:
      'Summarize learning session history concisely (<=120 words). Preserve exact stack choices, errors, constraints, and decisions.',
    prompt: `${priorSummary ? `Existing memory: ${priorSummary}\n` : ''}${
      preservedFacts.length ? `Preserved facts: ${preservedFacts.join('; ')}\n` : ''
    }New turns to fold into memory:\n${transcript}\n\nReturn compact bullet-free prose capturing decisions, solved blockers, and active constraints.`,
  };
}

export function compressOlderTurnText(text: string, maxChars = 640): { text: string; compressed: boolean } {
  const clean = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (clean.length <= maxChars) {
    return { text: clean, compressed: clean.length < String(text || '').trim().length - 20 };
  }

  const head = clean.slice(0, Math.floor(maxChars * 0.62)).trimEnd();
  const tail = clean.slice(-Math.floor(maxChars * 0.28)).trimStart();
  const omitted = Math.max(0, clean.length - head.length - tail.length);
  return {
    text: `${head}\n[...${omitted} chars trimmed from earlier turn...]\n${tail}`,
    compressed: true,
  };
}

function mergeAdjacentSameRole(turns: ChatTurnMessage[]): ChatTurnMessage[] {
  const merged: ChatTurnMessage[] = [];
  for (const turn of turns) {
    const clean = turn.text.trim();
    if (!clean) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.text += `\n\n${clean}`;
    } else {
      merged.push({ role: turn.role, text: clean });
    }
  }
  return merged;
}

export function optimizeRetrievedChunks(
  chunks: RetrievedChunk[] = [],
  query = '',
  maxContextTokens = 1200
): {
  keptChunks: RetrievedChunk[];
  assembledContext: string;
  chunksDeduped: number;
  retrievedContextTokens: number;
} {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return {
      keptChunks: [],
      assembledContext: '',
      chunksDeduped: 0,
      retrievedContextTokens: 0,
    };
  }

  const ranked = [...chunks].sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
  const keptChunks: RetrievedChunk[] = [];
  const seenShingles: string[][] = [];
  let chunksDeduped = 0;
  let usedTokens = 0;

  for (const chunk of ranked) {
    const content = String(chunk.content || '').replace(/\s+/g, ' ').trim();
    if (!content) continue;

    const words = tokenizeKeywords(content);
    const isDuplicate = seenShingles.some((prevWords) => {
      const sim = jaccardAndOverlapSimilarity(words, prevWords);
      return sim.jaccard >= 0.62 || (Math.min(words.length, prevWords.length) >= 6 && sim.overlap >= 0.78);
    });
    if (isDuplicate) {
      chunksDeduped += 1;
      continue;
    }

    const header = `[${chunk.documentTitle || 'Doc'} | ${chunk.chunkId}] `;
    const headerTokens = estimateTextTokens(header);
    const remainingBudget = maxContextTokens - usedTokens;
    if (remainingBudget <= headerTokens + 24) {
      break;
    }

    let formattedContent = content;
    let totalPieceTokens = estimateTextTokens(header + formattedContent);

    if (totalPieceTokens > remainingBudget) {
      // Compress by picking query-relevant sentences first, or clipping cleanly to fit remaining budget
      const sentences = content.split(/(?<=[.!?])\s+/).filter(Boolean);
      if (sentences.length > 1 && query.trim()) {
        const scoredSentences = sentences
          .map((s, idx) => ({
            s,
            idx,
            score: scoreLexicalOverlap(s, query) + (idx === 0 ? 0.15 : 0),
          }))
          .sort((a, b) => b.score - a.score);

        const chosen: Array<{ s: string; idx: number }> = [];
        let accTokens = headerTokens;
        for (const item of scoredSentences) {
          const t = estimateTextTokens(item.s);
          if (accTokens + t <= remainingBudget) {
            chosen.push(item);
            accTokens += t;
          }
        }
        chosen.sort((a, b) => a.idx - b.idx);
        formattedContent = chosen.map((c) => c.s).join(' ').trim();
      }

      if (!formattedContent || estimateTextTokens(header + formattedContent) > remainingBudget) {
        const maxChars = Math.max(80, (remainingBudget - headerTokens) * 4 - 8);
        formattedContent = `${content.slice(0, maxChars).trim()}...`;
      }
      totalPieceTokens = estimateTextTokens(header + formattedContent);
    }

    seenShingles.push(words);
    keptChunks.push({ ...chunk, content: formattedContent });
    usedTokens += totalPieceTokens;
  }

  const assembledContext = keptChunks
    .map((c) => `[${c.documentTitle} | ${c.chunkId}] ${c.content}`)
    .join('\n\n');

  return {
    keptChunks,
    assembledContext,
    chunksDeduped,
    retrievedContextTokens: estimateTextTokens(assembledContext),
  };
}

/**
 * Production Phase 2 TokenManager:
 * - Duplicate/near-duplicate message detection
 * - Token-budget-aware sliding window + lexical relevance selection
 * - Long older-turn compression & retrieved chunk deduplication/compression
 * - Constraint/fact preservation + rolling memory summary trigger
 * - Honest apples-to-apples baseline calculation
 */
export class AdaptiveTokenManager implements TokenManager {
  estimateTextTokens(text: string): number {
    return estimateTextTokens(text);
  }

  parseProviderUsage(rawUsage: unknown, modelId: string): TokenUsageBreakdown {
    return parseGeminiUsageMetadata(rawUsage, modelId) || buildEstimatedUsage('', '', modelId);
  }

  optimizeContext(input: ContextOptimizationInput): ContextOptimizationResult {
    const complexity: TaskComplexity = input.complexity || 'standard';
    const optimizationEnabled = input.optimizationEnabled !== false;

    const cleanMessages = (input.messages || [])
      .map((m) => ({
        role: normalizeRole(m.role),
        text: String(m.content || '').trim(),
      }))
      .filter((m) => m.text.length > 0);

    // 1. Measure transparent unoptimized baseline (verbatim messages, baseline prompt, all chunks, tools)
    const baselineSystemTokens = estimateTextTokens(
      input.baselineSystemInstruction || input.systemInstruction || ''
    );
    const baselineHistoryTokens = cleanMessages.reduce(
      (sum, m) => sum + estimateTextTokens(m.text),
      0
    );
    const rawChunkText = (input.retrievedChunks || [])
      .map((c) => `[${c.documentTitle}] ${c.content}`)
      .join('\n\n');
    const baselineRetrievedTokens = estimateTextTokens(rawChunkText);
    const toolTokens = estimateTextTokens(input.toolDescriptionsText || '');
    const baselineInputTokens =
      baselineSystemTokens + baselineHistoryTokens + baselineRetrievedTokens + toolTokens;

    if (!optimizationEnabled) {
      const mergedVerbatim = mergeAdjacentSameRole(cleanMessages);
      const sysTokens = estimateTextTokens(input.systemInstruction || '');
      const histTokens = mergedVerbatim.reduce((sum, m) => sum + estimateTextTokens(m.text), 0);
      const inputTokens = sysTokens + histTokens + baselineRetrievedTokens + toolTokens;

      return {
        systemInstruction: input.systemInstruction,
        messages: mergedVerbatim,
        assembledContext: rawChunkText,
        estimatedSavedTokens: 0,
        baselineInputTokens,
        memorySummary: String(input.conversationSummary || ''),
        preservedFacts: [...(input.preservedFacts || [])],
        prunedMessages: [],
        optimizationStats: {
          optimizationEnabled: false,
          complexity,
          originalTurns: cleanMessages.length,
          keptTurns: mergedVerbatim.length,
          dedupedTurns: 0,
          prunedTurns: 0,
          compressedTurns: 0,
          chunksIn: (input.retrievedChunks || []).length,
          chunksKept: (input.retrievedChunks || []).length,
          chunksDeduped: 0,
          summaryApplied: false,
          summaryUpdateNeeded: false,
          factsPreservedCount: (input.preservedFacts || []).length,
        },
        breakdown: {
          systemTokens: sysTokens,
          historyTokens: histTokens,
          retrievedContextTokens: baselineRetrievedTokens,
          toolTokens,
          inputTokens,
        },
      };
    }

    // 2. Deduplicate identical or near-duplicate turns (keep latest phrasing)
    const dedupedReversed: ChatTurnMessage[] = [];
    const seenNormalized = new Set<string>();
    let dedupedTurns = 0;

    for (let i = cleanMessages.length - 1; i >= 0; i -= 1) {
      const turn = cleanMessages[i];
      const norm = `${turn.role}:${normalizeForDupCheck(turn.text)}`;
      if (seenNormalized.has(norm)) {
        dedupedTurns += 1;
        continue;
      }

      // Check immediate adjacent same-role near-duplicate (e.g., accidental double-send edit)
      const prevKept = dedupedReversed[dedupedReversed.length - 1];
      if (
        prevKept &&
        prevKept.role === turn.role &&
        jaccardSimilarity(tokenizeKeywords(prevKept.text), tokenizeKeywords(turn.text)) >= 0.9
      ) {
        dedupedTurns += 1;
        continue;
      }

      seenNormalized.add(norm);
      dedupedReversed.push({ ...turn });
    }
    const deduped = dedupedReversed.reverse();

    // 3. Compress long historical turns while leaving latest 2 turns untouched
    let compressedTurns = 0;
    const recentTailProtectedCount = 2;
    const processed = deduped.map((turn, idx) => {
      if (idx >= deduped.length - recentTailProtectedCount) {
        return { ...turn };
      }
      const res = compressOlderTurnText(turn.text, 640);
      if (res.compressed) compressedTurns += 1;
      return { role: turn.role, text: res.text };
    });

    // 4. Token-budget-aware sliding window + relevance retention
    const maxHistoryTokens = input.maxHistoryTokens ?? DEFAULT_HISTORY_BUDGETS[complexity];
    const queryText =
      String(input.query || '').trim() ||
      processed.filter((t) => t.role === 'user').slice(-1)[0]?.text ||
      '';

    const selectedIndices = new Set<number>();
    let historyTokenBudgetUsed = 0;

    // Step 4a: Guarantee at least the most recent turns (up to 4) if they fit budget
    const guaranteedStart = Math.max(0, processed.length - 4);
    for (let i = processed.length - 1; i >= guaranteedStart; i -= 1) {
      const tTokens = estimateTextTokens(processed[i].text);
      if (i === processed.length - 1 || historyTokenBudgetUsed + tTokens <= maxHistoryTokens) {
        selectedIndices.add(i);
        historyTokenBudgetUsed += tTokens;
      }
    }

    // Step 4b: Fill remaining history budget with highest-scoring older turns (relevance + facts + recency)
    const olderCandidates: Array<{ idx: number; score: number; tokens: number }> = [];
    for (let i = 0; i < guaranteedStart; i += 1) {
      const t = processed[i];
      const recencyScore = (i + 1) / Math.max(1, guaranteedStart);
      const lexicalScore = scoreLexicalOverlap(t.text, queryText);
      const constraintBonus = FACT_SIGNAL_RE.test(t.text) ? 0.35 : 0;
      olderCandidates.push({
        idx: i,
        score: lexicalScore * 0.55 + constraintBonus + recencyScore * 0.25,
        tokens: estimateTextTokens(t.text),
      });
    }

    olderCandidates.sort((a, b) => b.score - a.score);
    for (const candidate of olderCandidates) {
      if (historyTokenBudgetUsed + candidate.tokens <= maxHistoryTokens) {
        selectedIndices.add(candidate.idx);
        historyTokenBudgetUsed += candidate.tokens;
      }
    }

    const keptTurnsRaw: ChatTurnMessage[] = [];
    const prunedMessages: ChatTurnMessage[] = [];
    processed.forEach((turn, idx) => {
      if (selectedIndices.has(idx)) {
        keptTurnsRaw.push(turn);
      } else {
        prunedMessages.push(turn);
      }
    });

    const prunedFacts = extractPreservedFacts(prunedMessages, input.preservedFacts || []);
    const preservedFacts = extractPreservedFacts(processed, prunedFacts);

    const priorSummary = String(input.conversationSummary || '').trim();
    const needsExtractiveSummary = prunedMessages.length > 0 || Boolean(priorSummary);
    const memorySummary = needsExtractiveSummary
      ? buildExtractiveMemorySummary(
          prunedMessages,
          priorSummary,
          prunedMessages.length > 0 ? prunedFacts : preservedFacts
        )
      : '';

    const summaryTokens = memorySummary ? estimateTextTokens(memorySummary) : 0;
    const summaryUpdateNeeded =
      prunedMessages.length >= 2 &&
      prunedMessages.reduce((sum, m) => sum + estimateTextTokens(m.text), 0) >= 220;

    // Ensure final turn list starts with user & alternates roles cleanly for Gemini API
    const firstUserPos = keptTurnsRaw.findIndex((t) => t.role === 'user');
    const anchoredTurns = firstUserPos >= 0 ? keptTurnsRaw.slice(firstUserPos) : keptTurnsRaw;
    const finalMessages = mergeAdjacentSameRole(anchoredTurns);

    // 5. Optimize retrieved RAG/context chunks cleanly
    const maxContextTokens = input.maxContextTokens ?? DEFAULT_CONTEXT_BUDGETS[complexity];
    const chunkOpt = optimizeRetrievedChunks(
      input.retrievedChunks || [],
      queryText,
      maxContextTokens
    );

    // Attach memory summary cleanly to systemInstruction if present and not already embedded
    let finalSystemInstruction = String(input.systemInstruction || '').trim();
    let injectedMemoryTokens = 0;
    const summaryAlreadyEmbedded =
      finalSystemInstruction.includes('MEMORY_SUMMARY:') ||
      finalSystemInstruction.includes('CONVERSATION_MEMORY:');

    if (memorySummary && !summaryAlreadyEmbedded) {
      const memoryLine = `\nCONVERSATION_MEMORY: ${memorySummary}`;
      finalSystemInstruction += memoryLine;
      injectedMemoryTokens = summaryTokens;
    }

    const systemTokens = estimateTextTokens(finalSystemInstruction);
    const turnsTokens = finalMessages.reduce((sum, m) => sum + estimateTextTokens(m.text), 0);
    const historyTokens = turnsTokens + (summaryAlreadyEmbedded ? summaryTokens : injectedMemoryTokens);
    const optimizedInputTokens =
      (summaryAlreadyEmbedded ? systemTokens : systemTokens - injectedMemoryTokens) +
      historyTokens +
      chunkOpt.retrievedContextTokens +
      toolTokens;

    const estimatedSavedTokens = Math.max(0, baselineInputTokens - optimizedInputTokens);

    return {
      systemInstruction: finalSystemInstruction,
      messages: finalMessages,
      assembledContext: chunkOpt.assembledContext,
      estimatedSavedTokens,
      baselineInputTokens,
      memorySummary,
      preservedFacts,
      prunedMessages,
      optimizationStats: {
        optimizationEnabled: true,
        complexity,
        originalTurns: cleanMessages.length,
        keptTurns: finalMessages.length,
        dedupedTurns,
        prunedTurns: prunedMessages.length,
        compressedTurns,
        chunksIn: (input.retrievedChunks || []).length,
        chunksKept: chunkOpt.keptChunks.length,
        chunksDeduped: chunkOpt.chunksDeduped,
        summaryApplied: Boolean(memorySummary),
        summaryUpdateNeeded,
        factsPreservedCount: preservedFacts.length,
      },
      breakdown: {
        systemTokens: summaryAlreadyEmbedded ? systemTokens : Math.max(0, systemTokens - injectedMemoryTokens),
        historyTokens,
        retrievedContextTokens: chunkOpt.retrievedContextTokens,
        toolTokens,
        inputTokens: optimizedInputTokens,
      },
    };
  }
}
