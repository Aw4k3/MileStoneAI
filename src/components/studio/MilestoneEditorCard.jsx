// src/components/studio/MilestoneEditorCard.jsx
// Refined milestone outliner card with recessed .input-field controls, tabular stage index,
// drag-and-drop + keyboard reordering, dynamic lists, and single-stage AI rewriting.

import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  ExternalLink,
  GripVertical,
  Link2,
  Plus,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import Spinner from '../common/Spinner';
import { sanitizeExternalUrl, STUDIO_RESOURCE_TYPES } from '../../lib/studioApi';

function DynamicStringListField({
  label,
  placeholder,
  values = [],
  onChange,
  addLabel = 'Add item',
}) {
  const safeValues = Array.isArray(values) ? values : [];

  const updateAt = (idx, val) => {
    const next = [...safeValues];
    next[idx] = val;
    onChange(next);
  };

  const removeAt = (idx) => {
    onChange(safeValues.filter((_, i) => i !== idx));
  };

  const addItem = () => {
    onChange([...safeValues, '']);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#a3a9b8]">{label}</span>
        <button
          type="button"
          onClick={addItem}
          className="text-xs text-[#a3a9b8] hover:text-[#eef0f5] inline-flex items-center gap-1 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
          <span>{addLabel}</span>
        </button>
      </div>

      {safeValues.length === 0 ? (
        <button
          type="button"
          onClick={addItem}
          className="w-full h-9 px-3 rounded-lg border border-dashed border-white/[0.1] bg-[#07080d] text-xs text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.2] inline-flex items-center gap-1.5 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
          <span>{addLabel}</span>
        </button>
      ) : (
        <div className="space-y-2">
          {safeValues.map((item, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                type="text"
                value={item}
                onChange={(e) => updateAt(idx, e.target.value)}
                placeholder={placeholder}
                className="input-field h-9 py-1.5 text-xs flex-1"
              />
              <button
                type="button"
                onClick={() => removeAt(idx)}
                className="w-9 h-9 rounded-lg border border-white/[0.08] bg-[#07080d] text-[#7a8296] hover:text-[#e5484d] hover:border-rose-500/30 flex items-center justify-center shrink-0 transition-colors"
                aria-label={`Remove item ${idx + 1}`}
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function MilestoneEditorCard({
  milestone,
  index,
  totalCount,
  isExpanded,
  onToggleExpand,
  onChange,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onDelete,
  onRegenerateWithAi,
  isRegenerating = false,
  isDragging = false,
  isDragOver = false,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}) {
  const [topicDraft, setTopicDraft] = useState('');
  const [showAiPrompt, setShowAiPrompt] = useState(false);
  const [aiInstructions, setAiInstructions] = useState('');
  const reduceMotion = useReducedMotion();

  const stageNum = String(index + 1).padStart(2, '0');
  const stageLabel = `Stage ${stageNum}`;
  const topics = Array.isArray(milestone.key_topics) ? milestone.key_topics : [];
  const resources = Array.isArray(milestone.resources) ? milestone.resources : [];
  const objectivesCount = Array.isArray(milestone.learning_objectives)
    ? milestone.learning_objectives.filter((x) => String(x || '').trim()).length
    : 0;
  const resourcesCount = resources.filter((r) => r && (r.title || r.url)).length;

  const updateField = (field, value) => {
    onChange({ ...milestone, [field]: value });
  };

  const handleAddTopic = () => {
    const parts = topicDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const merged = Array.from(new Set([...topics, ...parts]));
    updateField('key_topics', merged);
    setTopicDraft('');
  };

  const handleRemoveTopic = (topicToRemove) => {
    updateField(
      'key_topics',
      topics.filter((t) => t !== topicToRemove)
    );
  };

  const addResource = () => {
    updateField('resources', [
      ...resources,
      { type: 'article', title: '', url: '', description: '', verified: false },
    ]);
  };

  const updateResource = (rIdx, patch) => {
    const next = resources.map((res, i) => (i === rIdx ? { ...res, ...patch } : res));
    updateField('resources', next);
  };

  const removeResource = (rIdx) => {
    updateField(
      'resources',
      resources.filter((_, i) => i !== rIdx)
    );
  };

  const triggerRegenerate = async () => {
    await onRegenerateWithAi?.(index, aiInstructions);
    setShowAiPrompt(false);
    setAiInstructions('');
  };

  return (
    <div
      draggable
      onDragStart={(e) => onDragStart?.(e, index)}
      onDragOver={(e) => onDragOver?.(e, index)}
      onDrop={(e) => onDrop?.(e, index)}
      onDragEnd={onDragEnd}
      className={`rounded-2xl border bg-[#11141c] transition-[border-color,background-color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        isDragOver
          ? 'border-blue-500 ring-2 ring-blue-500/25'
          : isDragging
          ? 'opacity-60 border-white/[0.18]'
          : 'border-white/[0.08] hover:border-white/[0.14]'
      }`}
    >
      {/* Card Header */}
      <div className="px-4 py-3.5 sm:px-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <span
            className="p-1.5 rounded-md text-[#7a8296] hover:text-[#a3a9b8] cursor-grab active:cursor-grabbing shrink-0 transition-colors"
            title="Drag to reorder milestone"
            aria-label={`Drag handle for ${stageLabel}`}
          >
            <GripVertical className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
          </span>

          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={isExpanded}
            className="flex items-center gap-3 text-left min-w-0 flex-1 group"
          >
            <span className="font-mono text-xs tnum text-blue-400 w-5 shrink-0">
              {stageNum}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm sm:text-[15px] font-medium text-[#eef0f5] truncate group-hover:text-white transition-colors">
                  {milestone.title?.trim() || 'Untitled milestone'}
                </span>
              </div>
              {!isExpanded && (
                <p className="text-xs font-mono tnum text-[#7a8296] truncate mt-0.5">
                  {milestone.estimated_effort?.trim() || `Stage ${index + 1}`} · {objectivesCount}{' '}
                  {objectivesCount === 1 ? 'objective' : 'objectives'} · {resourcesCount}{' '}
                  {resourcesCount === 1 ? 'resource' : 'resources'}
                </p>
              )}
            </div>

            <span className="w-7 h-7 rounded-md bg-[#0b0d14] border border-white/[0.08] text-[#7a8296] group-hover:text-[#eef0f5] flex items-center justify-center shrink-0 transition-colors">
              {isExpanded ? (
                <ChevronDown className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <ChevronRight className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
              )}
            </span>
          </button>
        </div>

        {/* Row Action Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {typeof onRegenerateWithAi === 'function' && (
            <button
              type="button"
              disabled={isRegenerating}
              onClick={() => setShowAiPrompt((prev) => !prev)}
              className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                showAiPrompt
                  ? 'bg-[#1a1e28] border-blue-500/40 text-[#eef0f5]'
                  : 'bg-[#0b0d14] border-white/[0.08] text-[#a3a9b8] hover:text-[#eef0f5] hover:border-white/[0.16]'
              }`}
              title="Rewrite this stage with AI"
            >
              {isRegenerating ? (
                <Spinner size="sm" />
              ) : (
                <Wand2 className="w-3.5 h-3.5 text-blue-400" strokeWidth={1.5} aria-hidden="true" />
              )}
              <span className="hidden sm:inline">Rewrite</span>
            </button>
          )}

          <div className="h-4 w-px bg-white/[0.08] mx-0.5 hidden sm:block" aria-hidden="true" />

          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMoveUp?.(index)}
            className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.16] disabled:opacity-30 flex items-center justify-center transition-colors"
            aria-label={`Move ${stageLabel} up`}
            title="Move up"
          >
            <ArrowUp className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={index >= totalCount - 1}
            onClick={() => onMoveDown?.(index)}
            className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.16] disabled:opacity-30 flex items-center justify-center transition-colors"
            aria-label={`Move ${stageLabel} down`}
            title="Move down"
          >
            <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onDuplicate?.(index)}
            className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.16] flex items-center justify-center transition-colors"
            aria-label={`Duplicate ${stageLabel}`}
            title="Duplicate milestone"
          >
            <CopyPlus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onDelete?.(index)}
            disabled={totalCount <= 1}
            className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-[#e5484d] hover:border-rose-500/30 disabled:opacity-30 flex items-center justify-center transition-colors"
            aria-label={`Delete ${stageLabel}`}
            title={totalCount <= 1 ? 'At least one milestone is required' : 'Delete milestone'}
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Inline AI Rewrite Prompt Drawer */}
      <AnimatePresence initial={false}>
        {showAiPrompt && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="mx-4 sm:mx-5 mb-4 p-3.5 rounded-xl bg-[#0b0d14] border border-white/[0.1] space-y-2.5"
          >
            <p className="text-xs text-[#a3a9b8]">
              Refine stage {stageNum} with AI (recommended external URLs are verified via HTTP)
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={aiInstructions}
                onChange={(e) => setAiInstructions(e.target.value)}
                placeholder="Optional guidance, e.g. emphasize async testing labs"
                className="input-field h-9 py-1.5 text-xs flex-1"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={triggerRegenerate}
                  disabled={isRegenerating}
                  className="btn-primary h-9 px-3.5 text-xs shrink-0"
                >
                  {isRegenerating ? 'Generating…' : 'Apply AI draft'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAiPrompt(false)}
                  className="btn-secondary h-9 px-3 text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Expanded Milestone Form */}
      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="px-4 sm:px-5 pb-6 pt-5 border-t border-white/[0.08] space-y-5"
          >
            {/* Stage Identity */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2 space-y-1.5">
                <label className="block text-xs font-medium text-[#a3a9b8]">
                  Milestone title
                </label>
                <input
                  type="text"
                  value={milestone.title}
                  onChange={(e) => updateField('title', e.target.value)}
                  placeholder="Foundations of Distributed Consensus"
                  className="input-field h-10 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#a3a9b8]">
                  Estimated effort
                </label>
                <input
                  type="text"
                  value={milestone.estimated_effort || ''}
                  onChange={(e) => updateField('estimated_effort', e.target.value)}
                  placeholder="Week 2 · 6 hrs"
                  className="input-field h-10 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#a3a9b8]">
                Stage description
              </label>
              <textarea
                rows={3}
                value={milestone.description}
                onChange={(e) => updateField('description', e.target.value)}
                placeholder="Explain what learners study in this stage and why it belongs here"
                className="input-field text-sm resize-y"
              />
            </div>

            {/* Learning Objectives & Key Topics */}
            <div className="pt-4 border-t border-white/[0.06] grid grid-cols-1 md:grid-cols-2 gap-5">
              <DynamicStringListField
                label="Learning objectives"
                placeholder="Implement Raft leader election from scratch"
                values={milestone.learning_objectives}
                onChange={(next) => updateField('learning_objectives', next)}
                addLabel="Add objective"
              />

              <div className="space-y-2">
                <span className="block text-xs font-medium text-[#a3a9b8]">Key topics</span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={topicDraft}
                    onChange={(e) => setTopicDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTopic();
                      }
                    }}
                    placeholder="Comma-separated topics, press Enter"
                    className="input-field h-9 py-1.5 text-xs flex-1"
                  />
                  <button
                    type="button"
                    onClick={handleAddTopic}
                    className="btn-secondary h-9 px-3 text-xs shrink-0"
                  >
                    Add
                  </button>
                </div>
                {topics.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {topics.map((topic) => (
                      <span
                        key={topic}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0b0d14] border border-white/[0.08] text-xs text-[#eef0f5]"
                      >
                        <span>{topic}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTopic(topic)}
                          className="text-[#7a8296] hover:text-[#e5484d] transition-colors"
                          aria-label={`Remove topic ${topic}`}
                        >
                          <X className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Study Notes & Materials */}
            <div className="pt-4 border-t border-white/[0.06] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-[#a3a9b8]">
                  Study materials &amp; notes
                </label>
                <span className="text-[11px] font-mono text-[#7a8296]">Markdown supported</span>
              </div>
              <textarea
                rows={3}
                value={milestone.study_notes || ''}
                onChange={(e) => updateField('study_notes', e.target.value)}
                placeholder="Write guided reading notes, code snippets, or architecture pitfalls"
                className="input-field text-sm font-sans resize-y"
              />
            </div>

            {/* External Resources & Links */}
            <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#a3a9b8] inline-flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[#7a8296]" strokeWidth={1.5} aria-hidden="true" />
                  <span>External resource links</span>
                </span>
                <button
                  type="button"
                  onClick={addResource}
                  className="text-xs text-[#a3a9b8] hover:text-[#eef0f5] inline-flex items-center gap-1 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  <span>Add link</span>
                </button>
              </div>

              {resources.length === 0 ? (
                <button
                  type="button"
                  onClick={addResource}
                  className="w-full h-9 px-3 rounded-lg border border-dashed border-white/[0.1] bg-[#07080d] text-xs text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.2] inline-flex items-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  <span>Add documentation, video, tutorial, article, or online course</span>
                </button>
              ) : (
                <div className="space-y-2.5">
                  {resources.map((res, rIdx) => {
                    const trimmedUrl = String(res.url || '').trim();
                    const hasUrlWarning =
                      trimmedUrl.length > 0 && !/^https?:\/\//i.test(trimmedUrl);
                    return (
                      <div
                        key={rIdx}
                        className="p-3 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <div className="sm:col-span-3">
                            <select
                              value={res.type || 'article'}
                              onChange={(e) => updateResource(rIdx, { type: e.target.value })}
                              className="input-field h-9 py-1.5 text-xs"
                              aria-label="Resource type"
                            >
                              {STUDIO_RESOURCE_TYPES.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-4">
                            <input
                              type="text"
                              value={res.title || ''}
                              onChange={(e) => updateResource(rIdx, { title: e.target.value })}
                              placeholder="Resource title"
                              className="input-field h-9 py-1.5 text-xs"
                            />
                          </div>
                          <div className="sm:col-span-5 flex items-center gap-1.5">
                            <input
                              type="url"
                              value={res.url || ''}
                              onChange={(e) =>
                                updateResource(rIdx, { url: e.target.value, verified: false })
                              }
                              placeholder="https://..."
                              className="input-field h-9 py-1.5 text-xs flex-1"
                            />
                            {trimmedUrl && !hasUrlWarning && (
                              <a
                                href={sanitizeExternalUrl(trimmedUrl)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-9 h-9 rounded-lg border border-white/[0.08] bg-[#1a1e28] text-[#7a8296] hover:text-blue-400 flex items-center justify-center shrink-0 transition-colors"
                                title="Open link in new tab"
                                aria-label="Open resource link"
                              >
                                <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => removeResource(rIdx)}
                              className="w-9 h-9 rounded-lg border border-white/[0.08] bg-[#1a1e28] text-[#7a8296] hover:text-[#e5484d] flex items-center justify-center shrink-0 transition-colors"
                              aria-label={`Remove resource ${rIdx + 1}`}
                            >
                              <X className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <input
                            type="text"
                            value={res.description || ''}
                            onChange={(e) =>
                              updateResource(rIdx, { description: e.target.value })
                            }
                            placeholder="Short description of what this covers (optional)"
                            className="input-field h-8 py-1 text-xs flex-1 min-w-[200px]"
                          />
                          {res.verified && (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#7a8296] shrink-0">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#4cc38a]" aria-hidden="true" />
                              Verified URL
                            </span>
                          )}
                          {hasUrlWarning && (
                            <span className="text-[11px] font-mono text-[#f5a623] shrink-0">
                              Include full https:// URL
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Recommended Activities & Additional Instructions */}
            <div className="pt-4 border-t border-white/[0.06] space-y-5">
              <DynamicStringListField
                label="Recommended activities & practical exercises"
                placeholder="Build a working CLI prototype and write integration tests"
                values={milestone.activities}
                onChange={(next) => updateField('activities', next)}
                addLabel="Add exercise"
              />

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#a3a9b8]">
                  Additional instructions
                </label>
                <textarea
                  rows={2}
                  value={milestone.additional_instructions || ''}
                  onChange={(e) => updateField('additional_instructions', e.target.value)}
                  placeholder="Optional prerequisites, verification criteria, or study guidance"
                  className="input-field text-sm resize-y"
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
