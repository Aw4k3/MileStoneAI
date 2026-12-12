// src/components/studio/MilestoneEditorCard.jsx
// Modular expandable milestone editor card with drag-and-drop + accessible reordering,
// dynamic objectives/topics/activities/resources, and optional per-stage AI regeneration.

import React, { useState } from 'react';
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
  Sparkles,
  Trash2,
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
        <span className="text-xs font-mono text-[#a3a9b8]">{label}</span>
        <button
          type="button"
          onClick={addItem}
          className="text-[11px] font-mono text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
        >
          <Plus className="w-3 h-3" aria-hidden="true" />
          <span>{addLabel}</span>
        </button>
      </div>

      {safeValues.length === 0 ? (
        <button
          type="button"
          onClick={addItem}
          className="w-full py-2 px-3 rounded-lg border border-dashed border-white/[0.1] text-xs text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.2] text-left transition-colors"
        >
          + {addLabel}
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
                className="input-base text-xs py-2 flex-1"
              />
              <button
                type="button"
                onClick={() => removeAt(idx)}
                className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-rose-400 hover:border-rose-500/30 flex items-center justify-center shrink-0"
                aria-label={`Remove item ${idx + 1}`}
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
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

  const stageLabel = `Stage ${String(index + 1).padStart(2, '0')}`;
  const topics = Array.isArray(milestone.key_topics) ? milestone.key_topics : [];
  const resources = Array.isArray(milestone.resources) ? milestone.resources : [];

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
      className={`rounded-2xl border bg-[#11141c] transition-all ${
        isDragOver
          ? 'border-blue-500 ring-2 ring-blue-500/30'
          : isDragging
          ? 'opacity-60 border-white/[0.2]'
          : 'border-white/[0.1]'
      }`}
    >
      {/* Card Header */}
      <div className="p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <span
            className="p-1.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] text-[#7a8296] cursor-grab active:cursor-grabbing shrink-0"
            title="Drag to reorder milestone"
            aria-label={`Drag handle for ${stageLabel}`}
          >
            <GripVertical className="w-4 h-4" aria-hidden="true" />
          </span>

          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={isExpanded}
            className="flex items-center gap-2 text-left min-w-0 flex-1 group"
          >
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20 shrink-0 tnum">
              {stageLabel}
            </span>
            <span className="text-sm sm:text-base font-medium text-[#eef0f5] truncate group-hover:text-blue-300 transition-colors">
              {milestone.title?.trim() || 'Untitled milestone'}
            </span>
            <span className="text-[#7a8296] shrink-0">
              {isExpanded ? (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              )}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {typeof onRegenerateWithAi === 'function' && (
            <button
              type="button"
              disabled={isRegenerating}
              onClick={() => setShowAiPrompt((prev) => !prev)}
              className="h-7 px-2 rounded-lg border border-white/[0.08] bg-[#0b0d14] hover:border-blue-500/35 text-[11px] font-mono text-blue-300 inline-flex items-center gap-1 disabled:opacity-50"
              title="Regenerate this milestone with AI"
            >
              {isRegenerating ? (
                <Spinner size="sm" />
              ) : (
                <Sparkles className="w-3 h-3" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">AI rewrite</span>
            </button>
          )}

          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMoveUp?.(index)}
            className="w-7 h-7 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-[#eef0f5] disabled:opacity-30 flex items-center justify-center"
            aria-label={`Move ${stageLabel} up`}
            title="Move up"
          >
            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={index >= totalCount - 1}
            onClick={() => onMoveDown?.(index)}
            className="w-7 h-7 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-[#eef0f5] disabled:opacity-30 flex items-center justify-center"
            aria-label={`Move ${stageLabel} down`}
            title="Move down"
          >
            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onDuplicate?.(index)}
            className="w-7 h-7 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-[#eef0f5] flex items-center justify-center"
            aria-label={`Duplicate ${stageLabel}`}
            title="Duplicate milestone"
          >
            <CopyPlus className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onDelete?.(index)}
            disabled={totalCount <= 1}
            className="w-7 h-7 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-rose-400 hover:border-rose-500/30 disabled:opacity-30 flex items-center justify-center"
            aria-label={`Delete ${stageLabel}`}
            title={totalCount <= 1 ? 'At least one milestone is required' : 'Delete milestone'}
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Inline AI Rewrite Prompt Drawer */}
      {showAiPrompt && (
        <div className="mx-4 mb-3 p-3 rounded-xl bg-[#0b0d14] border border-blue-500/25 space-y-2.5">
          <p className="text-[11px] font-mono text-blue-300">
            Regenerate {stageLabel} with AI (links will be HTTP-verified)
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={aiInstructions}
              onChange={(e) => setAiInstructions(e.target.value)}
              placeholder="Optional refinement (e.g., focus more on async patterns & include hands-on testing lab)"
              className="input-base text-xs py-2 flex-1"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={triggerRegenerate}
                disabled={isRegenerating}
                className="btn-primary h-8 px-3 text-xs shrink-0"
              >
                {isRegenerating ? 'Generating…' : 'Apply AI draft'}
              </button>
              <button
                type="button"
                onClick={() => setShowAiPrompt(false)}
                className="btn-secondary h-8 px-2.5 text-xs"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Expanded Milestone Form */}
      {isExpanded && (
        <div className="px-4 pb-5 pt-3 border-t border-white/[0.08] space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2 space-y-1.5">
              <label className="block text-xs font-mono text-[#a3a9b8]">
                Milestone title *
              </label>
              <input
                type="text"
                value={milestone.title}
                onChange={(e) => updateField('title', e.target.value)}
                placeholder="e.g., Foundations of Distributed Consensus"
                className="input-base text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-mono text-[#a3a9b8]">
                Estimated duration / effort
              </label>
              <input
                type="text"
                value={milestone.estimated_effort || ''}
                onChange={(e) => updateField('estimated_effort', e.target.value)}
                placeholder="e.g., Week 2 · 6 hours"
                className="input-base text-sm"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-mono text-[#a3a9b8]">
              Milestone description *
            </label>
            <textarea
              rows={3}
              value={milestone.description}
              onChange={(e) => updateField('description', e.target.value)}
              placeholder="Explain what learners study in this stage and why it matters."
              className="input-base text-xs sm:text-sm resize-y"
            />
          </div>

          {/* Learning Objectives & Key Topics */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <DynamicStringListField
              label="Learning objectives"
              placeholder="e.g., Implement Raft leader election from scratch"
              values={milestone.learning_objectives}
              onChange={(next) => updateField('learning_objectives', next)}
              addLabel="Add objective"
            />

            <div className="space-y-2">
              <span className="block text-xs font-mono text-[#a3a9b8]">Key topics</span>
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
                  placeholder="Type topic & press Enter (comma-separated)"
                  className="input-base text-xs py-2 flex-1"
                />
                <button
                  type="button"
                  onClick={handleAddTopic}
                  className="btn-secondary h-8 px-3 text-xs shrink-0"
                >
                  Add
                </button>
              </div>
              {topics.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {topics.map((topic) => (
                    <span
                      key={topic}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0b0d14] border border-white/[0.1] text-xs text-[#eef0f5]"
                    >
                      <span>{topic}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTopic(topic)}
                        className="text-[#7a8296] hover:text-rose-400"
                        aria-label={`Remove topic ${topic}`}
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Study Notes & Materials */}
          <div className="space-y-1.5">
            <label className="block text-xs font-mono text-[#a3a9b8]">
              Study materials &amp; notes (Markdown supported)
            </label>
            <textarea
              rows={3}
              value={milestone.study_notes || ''}
              onChange={(e) => updateField('study_notes', e.target.value)}
              placeholder="Write guided reading notes, architectural tips, code snippets, or key takeaways..."
              className="input-base text-xs sm:text-sm font-sans resize-y"
            />
          </div>

          {/* External Resources & Links */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono text-[#a3a9b8] flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                External resource links
              </span>
              <button
                type="button"
                onClick={addResource}
                className="text-[11px] font-mono text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                <span>Add resource link</span>
              </button>
            </div>

            {resources.length === 0 ? (
              <button
                type="button"
                onClick={addResource}
                className="w-full py-2.5 px-3 rounded-lg border border-dashed border-white/[0.1] text-xs text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.2] text-left transition-colors"
              >
                + Add documentation, video, tutorial, article, or online course link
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
                            className="input-base text-xs py-2"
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
                            className="input-base text-xs py-2"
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
                            className="input-base text-xs py-2 flex-1"
                          />
                          {trimmedUrl && !hasUrlWarning && (
                            <a
                              href={sanitizeExternalUrl(trimmedUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#1a1e28] text-[#7a8296] hover:text-blue-400 flex items-center justify-center shrink-0"
                              title="Test link in new tab"
                              aria-label="Open resource link"
                            >
                              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => removeResource(rIdx)}
                            className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#1a1e28] text-[#7a8296] hover:text-rose-400 flex items-center justify-center shrink-0"
                            aria-label={`Remove resource ${rIdx + 1}`}
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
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
                          placeholder="Short description of what this link covers (optional)"
                          className="input-base text-xs py-1.5 flex-1 min-w-[200px]"
                        />
                        {res.verified && (
                          <span className="text-[10px] font-mono text-emerald-400 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20">
                            HTTP verified
                          </span>
                        )}
                        {hasUrlWarning && (
                          <span className="text-[10px] font-mono text-amber-400">
                            Enter full https:// URL
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Recommended Activities & Exercises */}
          <DynamicStringListField
            label="Recommended activities & practical exercises"
            placeholder="e.g., Build a working CLI prototype and write integration tests"
            values={milestone.activities}
            onChange={(next) => updateField('activities', next)}
            addLabel="Add exercise"
          />

          {/* Additional Instructions */}
          <div className="space-y-1.5">
            <label className="block text-xs font-mono text-[#a3a9b8]">
              Additional instructions
            </label>
            <textarea
              rows={2}
              value={milestone.additional_instructions || ''}
              onChange={(e) => updateField('additional_instructions', e.target.value)}
              placeholder="Optional prerequisites, completion checklist criteria, or common pitfalls to watch for..."
              className="input-base text-xs sm:text-sm resize-y"
            />
          </div>
        </div>
      )}
    </div>
  );
}
