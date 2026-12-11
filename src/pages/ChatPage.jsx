// src/pages/ChatPage.jsx
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  Send,
  Square,
  Bot,
  User,
  ShieldCheck,
  Terminal,
  Copy,
  Check,
  GraduationCap,
  Target,
  Users,
  RotateCcw,
  Trash2,
  AlertCircle,
  BookOpen,
  Wrench,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
} from 'lucide-react';
import Layout from '../components/common/Layout';
import Spinner from '../components/common/Spinner';
import { useRoadmapDetail } from '../hooks/useRoadmapDetail';
import { useChat } from '../hooks/useChat';
import { useSettings } from '../hooks/useSettings';
import { MENTOR_PERSONAS, getMilestoneLabel } from '../lib/constants';

const PERSONA_ICONS = {
  tutor: GraduationCap,
  coach: Target,
  peer: Users,
};

export default function ChatPage() {
  const { id } = useParams();
  const { roadmap, milestones, loading: roadmapLoading } = useRoadmapDetail(id);
  const { settings } = useSettings();

  const defaultActiveMilestone = useMemo(
    () => milestones.find((m) => !m.is_completed) || milestones[0] || null,
    [milestones]
  );

  const [selectedMilestoneId, setSelectedMilestoneId] = useState('');

  useEffect(() => {
    setSelectedMilestoneId('');
  }, [id]);
  const activeMilestone = useMemo(() => {
    if (selectedMilestoneId) {
      return milestones.find((m) => m.id === selectedMilestoneId) || defaultActiveMilestone;
    }
    return defaultActiveMilestone;
  }, [milestones, selectedMilestoneId, defaultActiveMilestone]);

  const roadmapContext = useMemo(() => {
    const completedCount = milestones.filter((m) => m.is_completed).length;
    const progressPercent =
      milestones.length > 0 ? Math.round((completedCount / milestones.length) * 100) : 0;
    const deliverables = activeMilestone?.deliverables || [];
    const completedTaskTitles = deliverables.filter((d) => d.is_completed).map((d) => d.title);
    const pendingTaskTitles = deliverables.filter((d) => !d.is_completed).map((d) => d.title);

    return {
      title: roadmap?.title || 'Learning Blueprint',
      goalSummary: roadmap?.goal_summary || '',
      overallProgressPercent: progressPercent,
      activeMilestone: activeMilestone?.title || 'General curriculum',
      milestoneDescription: activeMilestone?.description || '',
      learningObjectives: activeMilestone?.learning_objectives || [],
      completedTaskTitles,
      pendingTaskTitles,
      practicalExercises: activeMilestone?.practical_exercises || [],
      projects: activeMilestone?.projects || [],
    };
  }, [roadmap, milestones, activeMilestone]);

  const [useKnowledgeBase, setUseKnowledgeBase] = useState(true);
  const [agentMode, setAgentMode] = useState('auto');
  const [expandedTraceMsgId, setExpandedTraceMsgId] = useState(null);

  const {
    messages,
    isTyping,
    agentStatus,
    pendingConfirmation,
    loading: chatLoading,
    errorMessage,
    sendMessage,
    stopGenerating,
    clearMessages,
    retryLastMessage,
    respondToToolConfirmation,
  } = useChat(id, roadmapContext, {
    routingMode: settings?.routing_mode,
    optimizationEnabled: settings?.token_optimization_enabled,
    useKnowledgeBase,
    agentMode,
  });

  const [inputText, setInputText] = useState('');
  const [persona, setPersona] = useState('tutor');
  const [hasEditedPersona, setHasEditedPersona] = useState(false);
  const [copiedId, setCopiedId] = useState(null);

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  // Sync default persona from user settings until manually changed in chat
  useEffect(() => {
    if (!hasEditedPersona && settings?.mentor_persona) {
      setPersona(settings.mentor_persona);
    }
  }, [settings?.mentor_persona, hasEditedPersona]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping, errorMessage]);

  const quickPrompts = useMemo(() => {
    const nextDeliverable = roadmapContext.pendingTaskTitles?.[0];
    const focusTitle = activeMilestone?.title || 'this milestone';

    const list = [];
    if (nextDeliverable) {
      list.push(`Walk me through: "${nextDeliverable}"`);
    }
    list.push(
      `Break down "${focusTitle}" into a focused 45-min plan`,
      `Explain the core concept of "${focusTitle}" with an analogy`,
      `Quiz me with a realistic scenario question`,
      `What common mistakes should I avoid here?`
    );
    return list;
  }, [activeMilestone, roadmapContext.pendingTaskTitles]);

  const resizeTextarea = (el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  };

  const handleSend = (text) => {
    const query = typeof text === 'string' ? text : inputText;
    if (!query.trim() || isTyping) return;
    sendMessage(query, persona);
    setInputText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleCopyMessage = (msgId, text) => {
    navigator.clipboard?.writeText(text)?.catch(() => {});
    setCopiedId(msgId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const formatMessageTime = (isoStr) => {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  if (roadmapLoading || chatLoading) {
    return (
      <Layout>
        <div className="py-24 flex flex-col items-center justify-center space-y-3">
          <Spinner size="lg" />
          <p className="text-xs text-[#7a8296] font-mono">Initializing mentor workspace…</p>
        </div>
      </Layout>
    );
  }

  const lastAssistantIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return i;
    }
    return -1;
  })();

  return (
    <Layout>
      <div className="flex flex-col h-[calc(100dvh-11.25rem)] md:h-[calc(100dvh-8.75rem)] max-w-4xl mx-auto rounded-2xl bg-[#11141c] border border-white/[0.1] overflow-hidden">
        {/* Studio Header */}
        <div className="px-4 py-3 bg-[#07080d] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Link
              to={`/roadmap/${roadmap?.id || id}`}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7a8296] hover:text-[#eef0f5] hover:bg-[#1a1e28] border border-white/[0.08] transition-colors shrink-0 focus-visible:ring-2 focus-visible:ring-blue-500"
              title="Return to blueprint"
              aria-label="Return to blueprint"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
            </Link>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#4cc38a] shrink-0" aria-hidden="true" />
                <h1 className="text-sm font-medium text-[#eef0f5] truncate">
                  {roadmap?.title || 'AI Mentor'}
                </h1>
              </div>

              {milestones.length > 1 ? (
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-[11px] font-mono text-[#7a8296] shrink-0">Focus:</span>
                  <select
                    aria-label="Select focus milestone"
                    value={activeMilestone?.id || ''}
                    onChange={(e) => setSelectedMilestoneId(e.target.value)}
                    className="bg-transparent text-[11px] font-mono text-[#a3a9b8] hover:text-[#eef0f5] focus:outline-none truncate max-w-[220px] sm:max-w-xs cursor-pointer"
                  >
                    {milestones.map((m, idx) => (
                      <option
                        key={m.id}
                        value={m.id}
                        className="bg-[#11141c] text-[#eef0f5]"
                      >
                        {getMilestoneLabel(m.estimated_week_offset || idx + 1, roadmap?.pacing)} ·{' '}
                        {m.title}
                        {m.is_completed ? ' ✓' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="text-xs font-mono text-[#7a8296] truncate">
                  Context · {activeMilestone?.title || 'General curriculum'}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden lg:flex items-center gap-1.5 text-[#7a8296] font-mono text-xs mr-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#4cc38a]" strokeWidth={1.5} aria-hidden="true" />
              <span>{roadmapContext.overallProgressPercent}% synced</span>
            </div>

            {/* Persona Switcher */}
            <div
              className="flex items-center seg-track text-xs"
              role="radiogroup"
              aria-label="Mentor Persona"
            >
              {MENTOR_PERSONAS.map((p) => {
                const Icon = PERSONA_ICONS[p.value] || Bot;
                const active = persona === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setHasEditedPersona(true);
                      setPersona(p.value);
                    }}
                    title={p.label}
                    className={`h-7 px-2 sm:px-2.5 text-xs font-medium flex items-center gap-1.5 seg-tab ${
                      active ? 'seg-tab-active' : ''
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                    <span className="hidden sm:inline">{p.label.split(' ')[1] || p.label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setUseKnowledgeBase((v) => !v)}
              aria-pressed={useKnowledgeBase}
              title={useKnowledgeBase ? 'Knowledge-base RAG grounding enabled' : 'Knowledge-base RAG grounding disabled'}
              className={`h-8 px-2.5 rounded-lg border text-xs font-mono flex items-center gap-1.5 transition-colors ${
                useKnowledgeBase
                  ? 'bg-blue-500/10 border-blue-500/30 text-blue-400'
                  : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296] hover:text-[#eef0f5]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span className="hidden md:inline">KB {useKnowledgeBase ? 'On' : 'Off'}</span>
            </button>

            <button
              type="button"
              onClick={() => setAgentMode((m) => (m === 'off' ? 'auto' : 'off'))}
              aria-pressed={agentMode !== 'off'}
              title={agentMode !== 'off' ? 'Agent tool selection & external MCP enabled' : 'Agent tools disabled (direct LLM only)'}
              className={`h-8 px-2.5 rounded-lg border text-xs font-mono flex items-center gap-1.5 transition-colors ${
                agentMode !== 'off'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-[#4cc38a]'
                  : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296] hover:text-[#eef0f5]'
              }`}
            >
              <Wrench className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span className="hidden md:inline">Tools {agentMode !== 'off' ? 'Auto' : 'Off'}</span>
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                disabled={isTyping}
                onClick={clearMessages}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7a8296] hover:text-rose-400 hover:bg-[#1a1e28] border border-white/[0.08] transition-colors disabled:opacity-40"
                title="Clear conversation"
                aria-label="Clear conversation"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {messages.length === 0 && (
            <div className="py-10 text-center space-y-3 max-w-md mx-auto">
              <div className="w-10 h-10 rounded-lg bg-[#1a1e28] border border-white/[0.08] text-blue-400 flex items-center justify-center mx-auto">
                <Bot className="w-5 h-5" strokeWidth={1.5} aria-hidden="true" />
              </div>
              <h2 className="text-base font-medium text-[#eef0f5]">Technical mentor ready</h2>
              <p className="text-xs text-[#7a8296] leading-relaxed">
                Context locked to{' '}
                <strong className="text-[#eef0f5] font-medium">{activeMilestone?.title}</strong>
                {roadmapContext.pendingTaskTitles.length > 0
                  ? ` (${roadmapContext.pendingTaskTitles.length} pending deliverables). Ask about concepts, debugging, or exercises.`
                  : '. Ask questions, request practice tasks, or verify your understanding.'}
              </p>
            </div>
          )}

          {messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isLastAssistant = !isUser && idx === lastAssistantIdx;
            return (
              <div
                key={msg.id}
                className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div className="w-7 h-7 rounded-lg bg-[#1a1e28] border border-white/[0.08] text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                  </div>
                )}
                <div
                  className={`max-w-[85%] sm:max-w-xl rounded-xl px-4 py-3 text-xs sm:text-sm leading-relaxed relative ${
                    isUser
                      ? 'bg-[#1a1e28] border border-white/[0.12] text-[#eef0f5]'
                      : 'bg-[#0b0d14] border border-white/[0.08] text-[#eef0f5]'
                  }`}
                >
                  {isUser ? (
                    <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                  ) : (
                    <>
                      <div className="mentor-markdown max-w-none text-[#a3a9b8]">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                      </div>

                      {msg.telemetry?.retrieval && (
                        <div className="mt-2.5 pt-2 border-t border-white/[0.06] space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-[#7a8296]">
                            <span className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400">
                              RAG: {msg.telemetry.retrieval.strategyUsed}
                            </span>
                            <span className="tnum">
                              {Math.round((msg.telemetry.retrieval.confidence || 0) * 100)}% conf
                            </span>
                            {Array.isArray(msg.telemetry.retrieval.graphPaths) &&
                              msg.telemetry.retrieval.graphPaths.length > 0 && (
                                <span
                                  className="text-blue-300"
                                  title={msg.telemetry.retrieval.graphPaths.map((p) => p.pathSummary).join(' | ')}
                                >
                                  · {msg.telemetry.retrieval.graphPaths.length} graph path
                                  {msg.telemetry.retrieval.graphPaths.length === 1 ? '' : 's'}
                                </span>
                              )}
                            {msg.telemetry.retrieval.fallbackTriggered && (
                              <span className="text-amber-300">· query expanded</span>
                            )}
                            {msg.telemetry.retrieval.insufficientEvidence && (
                              <span className="text-amber-300">· insufficient KB match</span>
                            )}
                          </div>
                          {Array.isArray(msg.telemetry.retrieval.citations) &&
                            msg.telemetry.retrieval.citations.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {msg.telemetry.retrieval.citations.map((cit) => (
                                  <Link
                                    key={cit.chunkId}
                                    to="/knowledge"
                                    className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#11141c] border border-white/[0.08] text-[#a3a9b8] hover:text-[#eef0f5] hover:border-blue-500/30 transition-colors"
                                  >
                                    [{cit.index}] {cit.documentTitle}
                                    {cit.sectionTitle ? ` § ${cit.sectionTitle}` : ''}
                                  </Link>
                                ))}
                              </div>
                            )}
                        </div>
                      )}
                      {msg.telemetry?.agent?.usedAgentLoop && (
                        <div className="mt-2.5 pt-2 border-t border-white/[0.06] space-y-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTraceMsgId((prev) => (prev === msg.id ? null : msg.id))
                            }
                            className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-[#7a8296] hover:text-[#eef0f5] transition-colors"
                          >
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-[#4cc38a]">
                              Agent: {msg.telemetry.agent.toolCallsExecuted} tool
                              {msg.telemetry.agent.toolCallsExecuted === 1 ? '' : 's'}
                            </span>
                            {Number(msg.telemetry.agent.externalMcpCalls) > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-400">
                                {msg.telemetry.agent.externalMcpCalls} MCP
                              </span>
                            )}
                            <span className="tnum">
                              · {msg.telemetry.agent.iterations} iter
                              {msg.telemetry.agent.iterations === 1 ? '' : 's'}
                            </span>
                            {Number(msg.telemetry.agent.toolTokens) > 0 && (
                              <span className="tnum">· {msg.telemetry.agent.toolTokens} tool tok</span>
                            )}
                            {expandedTraceMsgId === msg.id ? (
                              <ChevronUp className="w-3 h-3" strokeWidth={1.5} />
                            ) : (
                              <ChevronDown className="w-3 h-3" strokeWidth={1.5} />
                            )}
                          </button>

                          {expandedTraceMsgId === msg.id &&
                            Array.isArray(msg.telemetry.agent.traces) &&
                            msg.telemetry.agent.traces.length > 0 && (
                              <div className="space-y-1.5 pt-1">
                                {msg.telemetry.agent.traces.map((tr) => (
                                  <div
                                    key={`${tr.step}-${tr.qualifiedName}`}
                                    className="p-2 rounded-lg bg-[#11141c] border border-white/[0.08] text-[10px] font-mono space-y-0.5"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[#7a8296] tnum">#{tr.step}</span>
                                        <span className="text-[#eef0f5] font-medium">
                                          {tr.toolName}
                                        </span>
                                        <span
                                          className={`px-1 py-0.2 rounded ${
                                            tr.source === 'external_mcp'
                                              ? 'bg-blue-500/10 text-blue-400'
                                              : 'bg-white/[0.06] text-[#a3a9b8]'
                                          }`}
                                        >
                                          {tr.source === 'external_mcp'
                                            ? tr.serverName || 'External MCP'
                                            : 'Internal'}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2 tnum">
                                        <span
                                          className={
                                            tr.status === 'success'
                                              ? 'text-[#4cc38a]'
                                              : tr.status === 'confirmation_required' || tr.status === 'denied'
                                              ? 'text-amber-300'
                                              : 'text-rose-300'
                                          }
                                        >
                                          {tr.status}
                                        </span>
                                        <span className="text-[#7a8296]">{tr.latencyMs}ms</span>
                                      </div>
                                    </div>
                                    {tr.argsSummary && (
                                      <p className="text-[#7a8296] truncate">args: {tr.argsSummary}</p>
                                    )}
                                    {(tr.resultSummary || tr.error) && (
                                      <p className={tr.error ? 'text-rose-300' : 'text-[#a3a9b8] line-clamp-2'}>
                                        {tr.error || tr.resultSummary}
                                      </p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                        </div>
                      )}
                    </>
                  )}

                  <div className="flex items-center justify-between gap-3 mt-2 pt-1.5 border-t border-white/[0.06] text-[11px] text-[#7a8296] font-mono">
                    {!isUser && (
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(msg.id, msg.content)}
                          className="text-[#7a8296] hover:text-[#eef0f5] flex items-center gap-1 transition-colors"
                          title="Copy message text"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="w-3 h-3 text-[#4cc38a]" strokeWidth={1.5} aria-hidden="true" />
                              <span className="text-[#4cc38a]">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        {isLastAssistant && !isTyping && (
                          <button
                            type="button"
                            onClick={() => retryLastMessage(persona)}
                            className="text-[#7a8296] hover:text-[#eef0f5] flex items-center gap-1 transition-colors"
                            title="Regenerate response"
                          >
                            <RotateCcw className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                            <span>Regenerate</span>
                          </button>
                        )}

                        {msg.telemetry?.usage && (
                          <Link
                            to="/analytics"
                            className="hidden sm:inline-flex items-center gap-1 text-[10px] text-[#7a8296] hover:text-blue-400 transition-colors tnum"
                            title="Open Token Analytics & Optimization Dashboard"
                          >
                            <span>{msg.telemetry.modelUsed || 'gemini'}</span>
                            <span>·</span>
                            <span>
                              {msg.telemetry.usage.inputTokens} in / {msg.telemetry.usage.outputTokens} out
                            </span>
                            {Number(msg.telemetry.usage.estimatedSavedTokens) > 0 && (
                              <span className="text-[#4cc38a]">
                                (-{msg.telemetry.usage.estimatedSavedTokens} ctx)
                              </span>
                            )}
                          </Link>
                        )}
                      </div>
                    )}
                    <span className="ml-auto tnum">
                      {formatMessageTime(msg.created_at)}
                    </span>
                  </div>
                </div>
                {isUser && (
                  <div className="w-7 h-7 rounded-lg bg-[#1a1e28] border border-white/[0.08] text-[#a3a9b8] flex items-center justify-center shrink-0 mt-0.5">
                    <User className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                  </div>
                )}
              </div>
            );
          })}

          {pendingConfirmation && !isTyping && (
            <div
              className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-3 text-xs"
              role="region"
              aria-label="External MCP tool confirmation"
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" strokeWidth={1.5} aria-hidden="true" />
                <div className="min-w-0 space-y-1 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[#eef0f5]">
                      Approve external MCP tool call?
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#0b0d14] border border-white/[0.1] font-mono text-[10px] text-amber-300">
                      {pendingConfirmation.serverName || 'MCP'} · {pendingConfirmation.toolName}
                    </span>
                  </div>
                  <p className="text-[#a3a9b8] leading-relaxed">
                    {pendingConfirmation.reason}
                  </p>
                  <pre className="p-2.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] font-mono text-[11px] text-[#a3a9b8] overflow-x-auto max-h-32">
                    {JSON.stringify(pendingConfirmation.args || {}, null, 2)}
                  </pre>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Link
                  to="/settings"
                  className="text-[11px] font-mono text-[#7a8296] hover:text-[#eef0f5] mr-auto"
                >
                  Manage trust policy →
                </Link>
                <button
                  type="button"
                  onClick={() => respondToToolConfirmation(false)}
                  className="btn-secondary text-xs h-8 px-3"
                >
                  Deny Tool
                </button>
                <button
                  type="button"
                  onClick={() => respondToToolConfirmation(true)}
                  className="btn-primary text-xs h-8 px-3.5"
                >
                  Approve &amp; Run Tool
                </button>
              </div>
            </div>
          )}

          {isTyping && messages[messages.length - 1]?.role !== 'assistant' && (
            <div className="flex gap-3 justify-start">
              <div className="w-7 h-7 rounded-lg bg-[#1a1e28] border border-white/[0.08] text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                <Bot className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
              </div>
              <div className="bg-[#0b0d14] border border-white/[0.08] rounded-xl px-4 py-3 flex items-center gap-2 text-xs font-mono text-[#7a8296]">
                <Spinner size="sm" />
                <span>{agentStatus || 'Thinking…'}</span>
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-rose-300"
              role="alert"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#e5484d]" strokeWidth={1.5} aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => retryLastMessage(persona)}
                className="btn-secondary text-xs h-7 px-3 shrink-0 self-end sm:self-center"
              >
                <RotateCcw className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                Retry
              </button>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Quick Prompts Bar */}
        <div className="px-4 py-2 bg-[#07080d] border-t border-white/[0.08] flex items-center gap-2 overflow-x-auto shrink-0">
          <Terminal className="w-3.5 h-3.5 text-[#7a8296] shrink-0" strokeWidth={1.5} aria-hidden="true" />
          {quickPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={isTyping}
              onClick={() => handleSend(prompt)}
              className="text-xs text-[#a3a9b8] hover:text-[#eef0f5] bg-[#11141c] hover:bg-[#1a1e28] border border-white/[0.08] rounded-lg px-2.5 h-7 whitespace-nowrap transition-colors shrink-0 font-mono disabled:opacity-40"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Input Bar */}
        <div className="p-3 sm:p-4 bg-[#11141c] border-t border-white/[0.08] shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex items-end gap-2"
          >
            <textarea
              ref={textareaRef}
              id="chat-message-input"
              name="message"
              rows={1}
              autoComplete="off"
              value={inputText}
              onChange={(e) => {
                setInputText(e.target.value);
                resizeTextarea(e.target);
              }}
              onKeyDown={handleKeyDown}
              placeholder={`Ask about ${activeMilestone?.title || 'your active milestone'}… (Enter to send)`}
              className="input-field text-xs sm:text-sm min-h-[40px] max-h-32 py-2.5 resize-none"
              aria-label="Message to mentor"
            />
            {isTyping ? (
              <button
                type="button"
                onClick={stopGenerating}
                className="btn-secondary h-10 px-3.5 shrink-0 text-rose-400 border-rose-500/30"
                title="Stop generating"
                aria-label="Stop generating"
              >
                <Square className="w-3.5 h-3.5 fill-current" strokeWidth={1.5} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!inputText.trim()}
                className="btn-primary h-10 px-4 shrink-0 disabled:opacity-40"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}
          </form>
        </div>
      </div>
    </Layout>
  );
}
