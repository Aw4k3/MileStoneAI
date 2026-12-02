// src/hooks/useChat.js
import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { sendMentorMessage } from '../lib/gemini';
import { MOCK_CHAT_MESSAGES } from '../lib/mockData';

const DEFAULT_SUPABASE_URL = 'https://pgoeqctzvbzwhafcrcvq.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_AS_HS4FR0UicXljopFyJiQ_tucyBqeA';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getChatStorageKey(userId, roadmapId) {
  return `milestone_ai_${userId || 'guest'}_chat_${roadmapId}`;
}

function loadStoredChat(userId, roadmapId) {
  try {
    const raw = localStorage.getItem(getChatStorageKey(userId, roadmapId));
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredChat(userId, roadmapId, list) {
  try {
    localStorage.setItem(getChatStorageKey(userId, roadmapId), JSON.stringify(list));
  } catch {
    // Non-fatal
  }
}

function getSupabaseEndpointConfig() {
  const url =
    (import.meta.env.VITE_SUPABASE_URL &&
      !import.meta.env.VITE_SUPABASE_URL.includes('YOUR_PROJECT') &&
      import.meta.env.VITE_SUPABASE_URL) ||
    DEFAULT_SUPABASE_URL;
  const anonKey =
    (import.meta.env.VITE_SUPABASE_ANON_KEY &&
      !import.meta.env.VITE_SUPABASE_ANON_KEY.includes('your-anon-key') &&
      import.meta.env.VITE_SUPABASE_ANON_KEY) ||
    DEFAULT_SUPABASE_ANON_KEY;
  return { url, anonKey };
}

/**
 * If a user created a blueprint offline or pre-login (localStorage only),
 * ensure its parent roadmap row exists in Supabase before inserting chat_messages.
 */
async function syncLocalRoadmapIfMissing(userId, roadmapId, userObj) {
  if (!userId || !UUID_RE.test(roadmapId)) return false;
  try {
    const keys = [`milestone_ai_${userId}_roadmaps`, 'milestone_ai_guest_roadmaps'];
    let localRm = null;
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      const list = raw ? JSON.parse(raw) : [];
      if (Array.isArray(list)) {
        localRm = list.find((r) => r.id === roadmapId) || null;
        if (localRm) break;
      }
    }
    if (!localRm) return false;

    await supabase.from('profiles').upsert(
      {
        id: userId,
        display_name: userObj?.display_name || userObj?.email?.split('@')[0] || 'Adventurer',
        avatar_url: userObj?.avatar_url || null,
      },
      { onConflict: 'id' }
    );

    const { error } = await supabase.from('roadmaps').upsert(
      {
        id: localRm.id,
        user_id: userId,
        title: localRm.title || 'Learning Blueprint',
        goal_summary: localRm.goal_summary || '',
        difficulty: ['beginner', 'intermediate', 'advanced'].includes(localRm.difficulty)
          ? localRm.difficulty
          : 'intermediate',
        duration_months: Number(localRm.duration_months) || 3,
        estimated_duration_weeks: Number(localRm.estimated_duration_weeks) || 12,
        pacing: localRm.pacing || 'weekly',
        key_outcomes: Array.isArray(localRm.key_outcomes) ? localRm.key_outcomes : [],
        gemini_model: localRm.gemini_model === 'pro' ? 'pro' : 'flash',
        ai_model: localRm.ai_model || 'gemini-3-flash-preview',
        status: localRm.status || 'active',
      },
      { onConflict: 'id' }
    );

    return !error;
  } catch {
    return false;
  }
}

export function useChat(roadmapId, roadmapContext = {}) {
  const { user } = useAuth();
  const [messages, setMessages] = useState([]);
  const [isTyping, setIsTyping] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const abortControllerRef = useRef(null);

  const persistMessageToDb = useCallback(
    async (msgObj) => {
      if (!isSupabaseConfigured || !user || !UUID_RE.test(roadmapId || '')) return;
      try {
        const row = {
          roadmap_id: roadmapId,
          user_id: user.id,
          role: msgObj.role,
          content: msgObj.content,
          persona: msgObj.persona || 'tutor',
        };

        const { error } = await supabase.from('chat_messages').insert(row);
        if (error?.code === '23503') {
          // Foreign key missing: blueprint was saved locally; sync parent roadmap row and retry once
          const synced = await syncLocalRoadmapIfMissing(user.id, roadmapId, user);
          if (synced) {
            await supabase.from('chat_messages').insert(row);
          }
        }
      } catch (err) {
        console.warn('Chat message DB persistence notice:', err?.message);
      }
    },
    [roadmapId, user]
  );

  // Fetch persistent chat messages for roadmap
  const fetchMessages = useCallback(async () => {
    if (!roadmapId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMessage('');

    const isMockRoadmap = !UUID_RE.test(roadmapId);
    const cached = loadStoredChat(user?.id, roadmapId);

    if (cached) {
      setMessages(cached);
    } else if (isMockRoadmap) {
      const sample = MOCK_CHAT_MESSAGES.filter((m) => m.roadmap_id === roadmapId);
      setMessages(sample);
    } else {
      setMessages([]);
    }

    if (!isSupabaseConfigured || !user || isMockRoadmap) {
      setLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('*')
        .eq('roadmap_id', roadmapId)
        .order('created_at', { ascending: true });

      if (error) throw error;

      if (Array.isArray(data) && (data.length > 0 || !cached)) {
        setMessages(data);
        saveStoredChat(user.id, roadmapId, data);
      }
    } catch (err) {
      console.warn('Error fetching chat messages:', err?.message);
      if (!cached) {
        setMessages([]);
      }
    } finally {
      setLoading(false);
    }
  }, [roadmapId, user]);

  useEffect(() => {
    fetchMessages();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [fetchMessages]);

  const stopGenerating = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const clearMessages = useCallback(async () => {
    if (!roadmapId || isTyping) return;
    setErrorMessage('');
    setMessages([]);
    saveStoredChat(user?.id, roadmapId, []);

    if (isSupabaseConfigured && user && UUID_RE.test(roadmapId)) {
      try {
        await supabase
          .from('chat_messages')
          .delete()
          .eq('roadmap_id', roadmapId)
          .eq('user_id', user.id);
      } catch (err) {
        console.warn('Failed to clear DB chat history:', err?.message);
      }
    }
  }, [roadmapId, user, isTyping]);

  // Send a message with streaming AI Mentor + non-streaming proxy fallback
  const sendMessage = async (text, persona = 'tutor', options = {}) => {
    const cleanText = String(text || '').trim();
    if (!cleanText || isTyping) return;

    setErrorMessage('');

    const priorHistory = Array.isArray(options.baseMessages) ? options.baseMessages : messages;
    const userMsg = {
      id: `usr-${Date.now()}`,
      roadmap_id: roadmapId,
      user_id: user?.id || 'usr_guest',
      role: 'user',
      content: cleanText,
      persona,
      created_at: new Date().toISOString(),
    };

    const messagesWithUser = options.skipAppendUser ? priorHistory : [...priorHistory, userMsg];
    setMessages(messagesWithUser);
    saveStoredChat(user?.id, roadmapId, messagesWithUser);
    setIsTyping(true);

    if (!options.skipAppendUser) {
      persistMessageToDb(userMsg);
    }

    const botMsgId = `bot-${Date.now()}`;
    let accumulatedContent = '';
    let streamSucceeded = false;
    let wasAborted = false;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const requestTimer = window.setTimeout(() => controller.abort(), 35000);

    const ctx = {
      title: roadmapContext?.title || 'Curriculum Blueprint',
      goalSummary: roadmapContext?.goalSummary || '',
      overallProgressPercent: roadmapContext?.overallProgressPercent ?? 0,
      activeMilestone: roadmapContext?.activeMilestone || 'Active Milestone',
      milestoneDescription: roadmapContext?.milestoneDescription || '',
      learningObjectives: roadmapContext?.learningObjectives || [],
      completedTaskTitles: roadmapContext?.completedTaskTitles || [],
      pendingTaskTitles: roadmapContext?.pendingTaskTitles || [],
      practicalExercises: roadmapContext?.practicalExercises || [],
      projects: roadmapContext?.projects || [],
    };

    const historySlice = (options.skipAppendUser ? priorHistory.slice(0, -1) : priorHistory)
      .slice(-10)
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        text: m.content,
      }));

    // 1. Primary path: Streaming chat-mentor Edge Function
    if (isSupabaseConfigured) {
      try {
        const { url, anonKey } = getSupabaseEndpointConfig();
        let authHeader = `Bearer ${anonKey}`;
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData?.session?.access_token) {
            authHeader = `Bearer ${sessionData.session.access_token}`;
          }
        } catch {
          // Keep anon bearer fallback
        }

        const response = await fetch(`${url}/functions/v1/chat-mentor`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: anonKey,
            Authorization: authHeader,
          },
          signal: controller.signal,
          body: JSON.stringify({
            roadmapContext: ctx,
            persona,
            chatHistory: historySlice,
            message: cleanText,
          }),
        });

        if (response.ok && response.body) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let placeholderCreated = false;

          const appendChunk = (chunkText) => {
            if (!chunkText) return;
            accumulatedContent += chunkText;
            if (!placeholderCreated) {
              placeholderCreated = true;
              setMessages((prev) => [
                ...prev,
                {
                  id: botMsgId,
                  roadmap_id: roadmapId,
                  user_id: user?.id || 'bot_01',
                  role: 'assistant',
                  content: accumulatedContent,
                  persona,
                  created_at: new Date().toISOString(),
                },
              ]);
            } else {
              setMessages((prev) =>
                prev.map((m) => (m.id === botMsgId ? { ...m, content: accumulatedContent } : m))
              );
            }
          };

          const processLine = (line) => {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) return;
            const dataStr = trimmed.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') return;
            try {
              const parsed = JSON.parse(dataStr);
              if (parsed.chunk) {
                appendChunk(parsed.chunk);
              }
            } catch {
              // Ignore incomplete SSE fragment
            }
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              if (buffer.trim()) processLine(buffer);
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';
            for (const line of lines) {
              processLine(line);
            }
          }

          if (accumulatedContent.trim()) {
            streamSucceeded = true;
          }
        }
      } catch (streamErr) {
        if (streamErr?.name === 'AbortError') {
          wasAborted = true;
        } else {
          console.warn('Streaming chat-mentor notice, falling back:', streamErr?.message);
        }
      } finally {
        window.clearTimeout(requestTimer);
      }
    } else {
      window.clearTimeout(requestTimer);
    }

    // 2. Fallback path: Non-streaming gemini-proxy action="chat"
    if (!wasAborted && (!streamSucceeded || !accumulatedContent.trim())) {
      try {
        const aiResponse = await sendMentorMessage({
          messages: messagesWithUser.slice(-10),
          roadmap_title: ctx.title,
          goal_summary: ctx.goalSummary,
          active_milestone: ctx.activeMilestone,
          milestone_description: ctx.milestoneDescription,
          overall_progress_percent: ctx.overallProgressPercent,
          completed_tasks: ctx.completedTaskTitles,
          pending_tasks: ctx.pendingTaskTitles,
          learning_objectives: ctx.learningObjectives,
          persona,
        });

        const fallbackReply = String(aiResponse?.content || '').trim();
        if (!fallbackReply) {
          throw new Error('Empty mentor reply');
        }
        accumulatedContent = fallbackReply;

        const botMsg = {
          id: botMsgId,
          roadmap_id: roadmapId,
          user_id: user?.id || 'bot_01',
          role: 'assistant',
          content: accumulatedContent,
          persona,
          created_at: new Date().toISOString(),
        };

        setMessages((prev) => {
          const exists = prev.some((m) => m.id === botMsgId);
          const nextList = exists
            ? prev.map((m) => (m.id === botMsgId ? botMsg : m))
            : [...prev, botMsg];
          saveStoredChat(user?.id, roadmapId, nextList);
          return nextList;
        });
      } catch (err) {
        console.error('Mentor chat fallback error:', err);
        setErrorMessage(
          err?.message || 'Unable to reach the AI Mentor right now. Please try again.'
        );
      }
    }

    // Persist completed assistant message locally + Supabase
    if (accumulatedContent.trim()) {
      const finalBotMsg = {
        id: botMsgId,
        roadmap_id: roadmapId,
        user_id: user?.id || 'bot_01',
        role: 'assistant',
        content: accumulatedContent,
        persona,
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => {
        const exists = prev.some((m) => m.id === botMsgId);
        const nextList = exists
          ? prev.map((m) => (m.id === botMsgId ? finalBotMsg : m))
          : [...prev, finalBotMsg];
        saveStoredChat(user?.id, roadmapId, nextList);
        return nextList;
      });

      await persistMessageToDb(finalBotMsg);
    }

    abortControllerRef.current = null;
    setIsTyping(false);
  };

  const retryLastMessage = async (persona = 'tutor') => {
    if (isTyping || messages.length === 0) return;

    // Find the last user message and regenerate from there
    const lastUserIdx = [...messages].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) return;
    const actualIdx = messages.length - 1 - lastUserIdx;
    const lastUserMsg = messages[actualIdx];
    const trimmedMessages = messages.slice(0, actualIdx + 1);

    setMessages(trimmedMessages);
    saveStoredChat(user?.id, roadmapId, trimmedMessages);

    await sendMessage(lastUserMsg.content, persona, {
      skipAppendUser: true,
      baseMessages: trimmedMessages,
    });
  };

  return {
    messages,
    isTyping,
    loading,
    errorMessage,
    sendMessage,
    stopGenerating,
    clearMessages,
    retryLastMessage,
    refetch: fetchMessages,
  };
}
