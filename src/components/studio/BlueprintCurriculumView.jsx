// src/components/studio/BlueprintCurriculumView.jsx
// Shared faithful renderer for both Creator Preview and the public no-login Blueprint Page.

import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BookOpen,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  ExternalLink,
  FileText,
  Layers,
  ListChecks,
  Sparkles,
  Tag,
  Terminal,
  Video,
  Wrench,
} from 'lucide-react';
import { getPacingLabel } from '../../lib/constants';
import { sanitizeExternalUrl, STUDIO_RESOURCE_TYPES } from '../../lib/studioApi';

const RESOURCE_LABEL_MAP = Object.fromEntries(
  STUDIO_RESOURCE_TYPES.map((item) => [item.value, item.label])
);

function getResourceIcon(type) {
  switch (String(type || '').toLowerCase()) {
    case 'video':
      return Video;
    case 'course':
    case 'book':
      return BookOpen;
    case 'project':
      return Terminal;
    case 'tutorial':
      return Compass;
    case 'article':
    case 'docs':
    default:
      return FileText;
  }
}

export default function BlueprintCurriculumView({
  blueprint,
  milestones = [],
  isPreview = false,
  interactive = false,
  onToggleComplete,
  togglingId = null,
  onAskMentor,
  completedCount = 0,
  headerExtra = null,
}) {
  const [expandedIds, setExpandedIds] = useState(() => new Set());

  // Expand initial milestones gracefully so learners immediately see curriculum depth
  useEffect(() => {
    if (!Array.isArray(milestones) || milestones.length === 0) return;
    setExpandedIds((prev) => {
      if (prev.size > 0) return prev;
      const initial = new Set();
      if (milestones.length <= 6) {
        milestones.forEach((m) => initial.add(m.id));
      } else {
        const firstIncomplete = milestones.find((m) => !m.is_completed) || milestones[0];
        if (firstIncomplete) initial.add(firstIncomplete.id);
        milestones.slice(0, 2).forEach((m) => initial.add(m.id));
      }
      return initial;
    });
  }, [milestones]);

  const toggleExpanded = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    setExpandedIds(new Set(milestones.map((m) => m.id)));
  };

  const collapseAll = () => {
    setExpandedIds(new Set());
  };

  const allExpanded =
    milestones.length > 0 && milestones.every((m) => expandedIds.has(m.id));

  const keyOutcomes = Array.isArray(blueprint?.key_outcomes)
    ? blueprint.key_outcomes.map((o) => String(o || '').trim()).filter(Boolean)
    : [];

  const durationLabel =
    blueprint?.duration_label ||
    (blueprint?.estimated_months ? `${blueprint.estimated_months} months` : 'Self-paced');

  return (
    <div className="space-y-6">
      {/* Course Overview Hero Card */}
      <section className="rounded-2xl bg-[#11141c] border border-white/[0.12] p-5 sm:p-7 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            {isPreview && (
              <span className="px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/25">
                Creator Preview
              </span>
            )}
            <span className="px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 capitalize">
              {blueprint?.difficulty || 'intermediate'}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0b0d14] border border-white/[0.08] text-[#a3a9b8]">
              <Clock className="w-3.5 h-3.5 text-[#7a8296]" aria-hidden="true" />
              {durationLabel}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0b0d14] border border-white/[0.08] text-[#a3a9b8]">
              <Layers className="w-3.5 h-3.5 text-[#7a8296]" aria-hidden="true" />
              {milestones.length} {milestones.length === 1 ? 'milestone' : 'milestones'}
            </span>
            {blueprint?.pacing && (
              <span className="px-2.5 py-1 rounded-full bg-[#0b0d14] border border-white/[0.08] text-[#7a8296]">
                {getPacingLabel(blueprint.pacing)}
              </span>
            )}
          </div>

          {blueprint?.creator_name && (
            <span className="text-xs font-mono text-[#7a8296]">
              Curated by <span className="text-[#a3a9b8]">{blueprint.creator_name}</span>
            </span>
          )}
        </div>

        <div className="space-y-3">
          <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[#eef0f5] break-words">
            {blueprint?.title || 'Untitled Blueprint'}
          </h1>
          <p className="text-sm sm:text-base text-[#a3a9b8] leading-relaxed whitespace-pre-line">
            {blueprint?.description || 'Structured curriculum blueprint created on Milestone AI.'}
          </p>
        </div>

        {keyOutcomes.length > 0 && (
          <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
            <h2 className="text-xs font-mono uppercase tracking-wider text-[#7a8296]">
              What learners will achieve
            </h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {keyOutcomes.map((outcome, idx) => (
                <li
                  key={`${outcome}-${idx}`}
                  className="flex items-start gap-2 text-xs sm:text-sm text-[#eef0f5] bg-[#0b0d14] border border-white/[0.06] rounded-xl px-3.5 py-2.5"
                >
                  <CheckCircle2
                    className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>{outcome}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {headerExtra}
      </section>

      {/* Curriculum Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-base sm:text-lg font-medium text-[#eef0f5]">
            Curriculum milestones
          </h2>
          {interactive && milestones.length > 0 && (
            <span className="text-xs font-mono text-[#7a8296] tnum">
              ({completedCount}/{milestones.length} completed)
            </span>
          )}
        </div>

        {milestones.length > 1 && (
          <button
            type="button"
            onClick={allExpanded ? collapseAll : expandAll}
            className="text-xs font-mono text-blue-400 hover:text-blue-300 transition-colors"
          >
            {allExpanded ? 'Collapse all stages' : 'Expand all stages'}
          </button>
        )}
      </div>

      {/* Ordered Milestones List */}
      {milestones.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#11141c] border border-dashed border-white/[0.12] text-center text-sm text-[#7a8296]">
          No milestones have been added to this curriculum yet.
        </div>
      ) : (
        <div className="space-y-4">
          {milestones.map((m, index) => {
            const isExpanded = expandedIds.has(m.id);
            const stageNumber = String(index + 1).padStart(2, '0');
            const objectives = Array.isArray(m.learning_objectives)
              ? m.learning_objectives.filter((x) => String(x || '').trim())
              : [];
            const topics = Array.isArray(m.key_topics)
              ? m.key_topics.filter((x) => String(x || '').trim())
              : [];
            const activities = Array.isArray(m.activities)
              ? m.activities.filter((x) => String(x || '').trim())
              : [];
            const resources = Array.isArray(m.resources)
              ? m.resources.filter((r) => r && (r.title || r.url))
              : [];
            const hasStudyNotes = Boolean(String(m.study_notes || '').trim());
            const hasInstructions = Boolean(String(m.additional_instructions || '').trim());
            const hasPersonalNote = Boolean(String(m.personal_note || '').trim());
            const isToggling = togglingId === m.id;

            return (
              <article
                key={m.id || `stage-${index}`}
                className={`rounded-2xl border transition-colors ${
                  m.is_completed
                    ? 'bg-[#11141c]/80 border-emerald-500/25'
                    : 'bg-[#11141c] border-white/[0.1]'
                }`}
              >
                {/* Accordion Header */}
                <div className="p-4 sm:p-5 flex items-start gap-3">
                  {interactive && (
                    <button
                      type="button"
                      disabled={isToggling}
                      onClick={() => onToggleComplete?.(m, !m.is_completed)}
                      aria-label={
                        m.is_completed
                          ? `Mark stage ${index + 1} incomplete`
                          : `Mark stage ${index + 1} completed`
                      }
                      className={`mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                        m.is_completed
                          ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400'
                          : 'bg-[#0b0d14] border-white/[0.16] text-transparent hover:border-blue-400'
                      } disabled:opacity-50`}
                    >
                      <Check className="w-3.5 h-3.5" strokeWidth={2.5} aria-hidden="true" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleExpanded(m.id)}
                    aria-expanded={isExpanded}
                    className="flex-1 text-left flex items-start justify-between gap-3 min-w-0 group"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                        <span className="text-blue-400 tnum">Stage {stageNumber}</span>
                        {m.estimated_effort && (
                          <span className="px-2 py-0.5 rounded bg-[#0b0d14] border border-white/[0.08] text-[#a3a9b8]">
                            {m.estimated_effort}
                          </span>
                        )}
                        {m.due_date && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-blue-300 tnum">
                            <Calendar className="w-3 h-3" aria-hidden="true" />
                            Target {m.due_date}
                          </span>
                        )}
                        {m.is_completed && (
                          <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                            Completed
                          </span>
                        )}
                      </div>

                      <h3
                        className={`text-base sm:text-lg font-medium tracking-tight break-words group-hover:text-blue-300 transition-colors ${
                          m.is_completed ? 'text-[#a3a9b8] line-through decoration-white/20' : 'text-[#eef0f5]'
                        }`}
                      >
                        {m.title || `Milestone ${index + 1}`}
                      </h3>

                      {!isExpanded && m.description && (
                        <p className="text-xs text-[#7a8296] line-clamp-2">{m.description}</p>
                      )}
                    </div>

                    <span className="p-1.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] text-[#7a8296] group-hover:text-[#eef0f5] shrink-0">
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="w-4 h-4" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                </div>

                {/* Expanded Milestone Content */}
                {isExpanded && (
                  <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-white/[0.06] space-y-5">
                    {m.description && (
                      <p className="text-xs sm:text-sm text-[#a3a9b8] leading-relaxed whitespace-pre-line">
                        {m.description}
                      </p>
                    )}

                    {/* Personalized Rebalance Note (only visible to that authenticated learner) */}
                    {hasPersonalNote && (
                      <div className="p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/25 flex items-start gap-2.5">
                        <Sparkles
                          className="w-4 h-4 text-blue-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div className="space-y-1 text-xs">
                          <p className="font-mono text-blue-300 uppercase tracking-wider text-[10px]">
                            Your personalized pacing note
                          </p>
                          <p className="text-[#eef0f5] whitespace-pre-line">{m.personal_note}</p>
                        </div>
                      </div>
                    )}

                    {/* Learning Objectives & Key Topics */}
                    {(objectives.length > 0 || topics.length > 0) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {objectives.length > 0 && (
                          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2.5">
                            <h4 className="text-xs font-mono uppercase tracking-wider text-[#7a8296] flex items-center gap-1.5">
                              <ListChecks className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                              Learning objectives
                            </h4>
                            <ul className="space-y-1.5">
                              {objectives.map((obj, oIdx) => (
                                <li
                                  key={`${obj}-${oIdx}`}
                                  className="text-xs text-[#eef0f5] flex items-start gap-2 leading-relaxed"
                                >
                                  <span className="text-blue-400 font-mono text-[11px] mt-0.5">•</span>
                                  <span>{obj}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {topics.length > 0 && (
                          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2.5">
                            <h4 className="text-xs font-mono uppercase tracking-wider text-[#7a8296] flex items-center gap-1.5">
                              <Tag className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                              Key topics covered
                            </h4>
                            <div className="flex flex-wrap gap-1.5">
                              {topics.map((topic, tIdx) => (
                                <span
                                  key={`${topic}-${tIdx}`}
                                  className="px-2.5 py-1 rounded-lg bg-[#1a1e28] border border-white/[0.08] text-xs text-[#eef0f5]"
                                >
                                  {topic}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Study Materials & Notes */}
                    {hasStudyNotes && (
                      <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2">
                        <h4 className="text-xs font-mono uppercase tracking-wider text-[#7a8296] flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                          Study materials &amp; notes
                        </h4>
                        <div className="mentor-markdown max-w-none text-xs sm:text-sm text-[#a3a9b8]">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {m.study_notes}
                          </ReactMarkdown>
                        </div>
                      </div>
                    )}

                    {/* Practical Activities & Exercises */}
                    {activities.length > 0 && (
                      <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2.5">
                        <h4 className="text-xs font-mono uppercase tracking-wider text-[#7a8296] flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                          Recommended exercises &amp; activities
                        </h4>
                        <ol className="space-y-2">
                          {activities.map((act, aIdx) => (
                            <li
                              key={`${act}-${aIdx}`}
                              className="text-xs sm:text-sm text-[#eef0f5] flex items-start gap-2.5 leading-relaxed"
                            >
                              <span className="font-mono text-[11px] text-[#7a8296] tnum mt-0.5 shrink-0">
                                {String(aIdx + 1).padStart(2, '0')}.
                              </span>
                              <span>{act}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {/* External Resources */}
                    {resources.length > 0 && (
                      <div className="space-y-2.5">
                        <h4 className="text-xs font-mono uppercase tracking-wider text-[#7a8296]">
                          Curated resources &amp; links
                        </h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {resources.map((res, rIdx) => {
                            const safeUrl = sanitizeExternalUrl(res.url);
                            const ResIcon = getResourceIcon(res.type);
                            const typeLabel =
                              RESOURCE_LABEL_MAP[String(res.type || '').toLowerCase()] ||
                              'Resource';
                            return (
                              <a
                                key={`${res.url}-${rIdx}`}
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] hover:border-blue-500/40 hover:bg-[#1a1e28]/70 transition-colors flex items-start justify-between gap-3 group"
                              >
                                <div className="flex items-start gap-2.5 min-w-0">
                                  <div className="w-8 h-8 rounded-lg bg-[#1a1e28] border border-white/[0.08] flex items-center justify-center shrink-0 text-blue-400">
                                    <ResIcon className="w-4 h-4" aria-hidden="true" />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#7a8296]">
                                      <span className="uppercase">{typeLabel}</span>
                                      {res.verified && (
                                        <span className="text-emerald-400">· Verified URL</span>
                                      )}
                                    </div>
                                    <p className="text-xs sm:text-sm font-medium text-[#eef0f5] group-hover:text-blue-300 truncate mt-0.5">
                                      {res.title || safeUrl}
                                    </p>
                                    {res.description && (
                                      <p className="text-[11px] text-[#7a8296] line-clamp-2 mt-0.5">
                                        {res.description}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <ExternalLink
                                  className="w-3.5 h-3.5 text-[#7a8296] group-hover:text-blue-400 shrink-0 mt-1"
                                  aria-hidden="true"
                                />
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Additional Creator Instructions */}
                    {hasInstructions && (
                      <div className="p-3.5 rounded-xl bg-[#1a1e28]/60 border border-white/[0.08] space-y-1">
                        <h4 className="text-[11px] font-mono uppercase tracking-wider text-[#7a8296]">
                          Additional instructions
                        </h4>
                        <p className="text-xs text-[#a3a9b8] whitespace-pre-line leading-relaxed">
                          {m.additional_instructions}
                        </p>
                      </div>
                    )}

                    {/* Interactive Mentor Action per milestone */}
                    {interactive && typeof onAskMentor === 'function' && (
                      <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06]">
                        <span className="text-[11px] text-[#7a8296]">
                          Need clarification or examples for Stage {stageNumber}?
                        </span>
                        <button
                          type="button"
                          onClick={() => onAskMentor(m)}
                          className="btn-secondary h-8 px-3 text-xs"
                        >
                          <Bot className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                          <span>Ask AI Mentor</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
