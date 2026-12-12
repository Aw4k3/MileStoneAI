// src/pages/BlueprintEditorPage.jsx
// Blueprint Studio Creator & Editor: Manual & AI-assisted curriculum generation,
// dynamic drag-and-drop milestone management, exact learner preview, and instant publishing with branded QR.

import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  CheckCircle2,
  Edit3,
  Eye,
  Globe,
  Lock,
  Plus,
  QrCode,
  Save,
  Wand2,
  X,
} from 'lucide-react';
import Layout from '../components/common/Layout';
import Spinner from '../components/common/Spinner';
import BlueprintCurriculumView from '../components/studio/BlueprintCurriculumView';
import BrandedQrModal from '../components/studio/BrandedQrModal';
import MilestoneEditorCard from '../components/studio/MilestoneEditorCard';
import { useBlueprintStudio } from '../hooks/useBlueprintStudio';
import { PACING_OPTIONS } from '../lib/constants';
import {
  createEmptyBlueprintForm,
  createEmptyStudioMilestone,
  generateStudioBlueprintWithAI,
  regenerateStudioMilestoneWithAI,
} from '../lib/studioApi';

const DIFFICULTY_OPTIONS = ['beginner', 'intermediate', 'advanced'];

export default function BlueprintEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isNewMode = !id || id === 'new';

  const {
    saving,
    getBlueprintDetail,
    saveBlueprint,
    setPublishState,
  } = useBlueprintStudio();

  const [activeId, setActiveId] = useState(isNewMode ? null : id);
  const [blueprint, setBlueprint] = useState(() => createEmptyBlueprintForm());
  const [milestones, setMilestones] = useState(() => [createEmptyStudioMilestone(0)]);

  const [loadingDetail, setLoadingDetail] = useState(!isNewMode);
  const [loadError, setLoadError] = useState('');
  const [viewMode, setViewMode] = useState(
    searchParams.get('view') === 'preview' ? 'preview' : 'edit'
  );
  const [showAiPanel, setShowAiPanel] = useState(
    isNewMode && searchParams.get('mode') === 'ai'
  );

  // AI Draft Generator State
  const [aiGoal, setAiGoal] = useState('');
  const [aiDuration, setAiDuration] = useState('');
  const [aiDifficulty, setAiDifficulty] = useState('intermediate');
  const [aiCount, setAiCount] = useState('');
  const [aiNotes, setAiNotes] = useState('');
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [regeneratingIdx, setRegeneratingIdx] = useState(null);

  // Accordion & Drag-and-drop State
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [dragIdx, setDragIdx] = useState(null);
  const [dragOverIdx, setDragOverIdx] = useState(null);

  // Feedback & Publish QR Modal State
  const [formError, setFormError] = useState('');
  const [noticeMessage, setNoticeMessage] = useState('');
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const reduceMotion = useReducedMotion();

  // Load existing blueprint for edit/preview
  useEffect(() => {
    let active = true;
    if (isNewMode) {
      setActiveId(null);
      setBlueprint(createEmptyBlueprintForm());
      const first = createEmptyStudioMilestone(0);
      setMilestones([first]);
      setExpandedIds(new Set([first.id]));
      setLoadingDetail(false);
      return undefined;
    }

    setLoadingDetail(true);
    setLoadError('');
    getBlueprintDetail(id)
      .then((detail) => {
        if (!active) return;
        if (!detail?.blueprint) {
          setLoadError('Blueprint not found or you do not have permission to edit it.');
          return;
        }
        setActiveId(detail.blueprint.id);
        setBlueprint({
          ...createEmptyBlueprintForm(),
          ...detail.blueprint,
          key_outcomes:
            Array.isArray(detail.blueprint.key_outcomes) && detail.blueprint.key_outcomes.length > 0
              ? detail.blueprint.key_outcomes
              : [''],
        });
        const loadedMs =
          Array.isArray(detail.milestones) && detail.milestones.length > 0
            ? detail.milestones
            : [createEmptyStudioMilestone(0)];
        setMilestones(loadedMs);
        setExpandedIds(new Set([loadedMs[0].id]));
      })
      .catch((err) => {
        if (active) setLoadError(err?.message || 'Failed to load blueprint details.');
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });

    return () => {
      active = false;
    };
  }, [id, isNewMode, getBlueprintDetail]);

  const updateBlueprintField = (field, value) => {
    setBlueprint((prev) => ({ ...prev, [field]: value }));
  };

  const updateOutcome = (idx, value) => {
    const outcomes = Array.isArray(blueprint.key_outcomes) ? [...blueprint.key_outcomes] : [];
    outcomes[idx] = value;
    updateBlueprintField('key_outcomes', outcomes);
  };

  const addOutcome = () => {
    const outcomes = Array.isArray(blueprint.key_outcomes) ? [...blueprint.key_outcomes] : [];
    outcomes.push('');
    updateBlueprintField('key_outcomes', outcomes);
  };

  const removeOutcome = (idx) => {
    const outcomes = Array.isArray(blueprint.key_outcomes) ? [...blueprint.key_outcomes] : [];
    updateBlueprintField(
      'key_outcomes',
      outcomes.filter((_, i) => i !== idx)
    );
  };

  // Milestone management
  const handleAddMilestone = () => {
    const fresh = createEmptyStudioMilestone(milestones.length);
    setMilestones((prev) => [...prev, fresh]);
    setExpandedIds((prev) => new Set([...prev, fresh.id]));
  };

  const handleMilestoneChange = (idx, updated) => {
    setMilestones((prev) => prev.map((m, i) => (i === idx ? updated : m)));
  };

  const handleMoveMilestone = (fromIdx, toIdx) => {
    if (toIdx < 0 || toIdx >= milestones.length || fromIdx === toIdx) return;
    setMilestones((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next.map((m, i) => ({ ...m, order_index: i }));
    });
  };

  const handleDuplicateMilestone = (idx) => {
    const src = milestones[idx];
    if (!src) return;
    const clone = {
      ...src,
      id: createEmptyStudioMilestone(idx + 1).id,
      title: `${src.title || 'Stage'} (Copy)`,
      learning_objectives: [...(src.learning_objectives || [])],
      key_topics: [...(src.key_topics || [])],
      activities: [...(src.activities || [])],
      resources: (src.resources || []).map((r) => ({ ...r })),
    };
    setMilestones((prev) => {
      const next = [...prev];
      next.splice(idx + 1, 0, clone);
      return next.map((m, i) => ({ ...m, order_index: i }));
    });
    setExpandedIds((prev) => new Set([...prev, clone.id]));
  };

  const handleDeleteMilestone = (idx) => {
    if (milestones.length <= 1) return;
    setMilestones((prev) =>
      prev.filter((_, i) => i !== idx).map((m, i) => ({ ...m, order_index: i }))
    );
  };

  const toggleMilestoneExpand = (msId) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(msId)) next.delete(msId);
      else next.add(msId);
      return next;
    });
  };

  // Drag & Drop handlers
  const handleDragStart = (e, idx) => {
    setDragIdx(idx);
    try {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(idx));
    } catch {
      // ignore synthetic events
    }
  };

  const handleDragOver = (e, idx) => {
    e.preventDefault();
    if (dragIdx !== null && dragIdx !== idx) {
      setDragOverIdx(idx);
    }
  };

  const handleDrop = (e, dropIdx) => {
    e.preventDefault();
    const fromIdx =
      dragIdx !== null ? dragIdx : Number.parseInt(e.dataTransfer?.getData('text/plain') || '-1', 10);
    if (!Number.isNaN(fromIdx) && fromIdx >= 0 && fromIdx !== dropIdx) {
      handleMoveMilestone(fromIdx, dropIdx);
    }
    setDragIdx(null);
    setDragOverIdx(null);
  };

  const handleDragEnd = () => {
    setDragIdx(null);
    setDragOverIdx(null);
  };

  // AI-Assisted Full Draft Generator
  const handleGenerateAiBlueprint = async (e) => {
    e.preventDefault();
    setFormError('');
    setNoticeMessage('');

    if (!aiGoal.trim() || aiGoal.trim().length < 5) {
      setFormError('Describe the course idea or learning goal before generating with AI.');
      return;
    }

    setIsGeneratingAi(true);
    try {
      const result = await generateStudioBlueprintWithAI({
        goal: aiGoal.trim(),
        targetDuration: aiDuration.trim() || undefined,
        targetDifficulty: aiDifficulty,
        milestoneCount: aiCount ? Number(aiCount) : undefined,
        focusNotes: aiNotes.trim() || undefined,
      });

      const draft = result.draft;
      const generatedMilestones = (draft.milestones || []).map((ms, idx) => ({
        ...createEmptyStudioMilestone(idx),
        title: ms.title,
        description: ms.description,
        estimated_effort: ms.estimated_effort || `Stage ${idx + 1}`,
        learning_objectives: ms.learning_objectives || [],
        key_topics: ms.key_topics || [],
        study_notes: ms.study_notes || '',
        resources: ms.resources || [],
        activities: ms.activities || [],
        additional_instructions: ms.additional_instructions || '',
      }));

      setBlueprint((prev) => ({
        ...prev,
        title: draft.title || prev.title,
        description: draft.description || prev.description,
        duration_label: draft.duration_label || prev.duration_label,
        estimated_months: draft.estimated_months || prev.estimated_months,
        difficulty: draft.difficulty || prev.difficulty,
        pacing: draft.pacing || prev.pacing,
        key_outcomes:
          Array.isArray(draft.key_outcomes) && draft.key_outcomes.length > 0
            ? draft.key_outcomes
            : [''],
        ai_generated: true,
        ai_model: result.model_used || '',
      }));

      if (generatedMilestones.length > 0) {
        setMilestones(generatedMilestones);
        setExpandedIds(new Set([generatedMilestones[0].id]));
      }

      const verifiedCount = result.stats?.verifiedResources ?? 0;
      const droppedCount = result.stats?.removedUnverified ?? 0;
      setNoticeMessage(
        `AI blueprint draft created with ${generatedMilestones.length} milestones. ${verifiedCount} external link${
          verifiedCount === 1 ? '' : 's'
        } verified live${
          droppedCount > 0 ? ` (${droppedCount} unverified/broken link(s) filtered out)` : ''
        }. Review and customize any section before publishing.`
      );
      setShowAiPanel(false);
    } catch (err) {
      setFormError(err?.message || 'AI blueprint generation failed. You can still author manually.');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  // Single Milestone AI Rewrite
  const handleRegenerateMilestone = async (idx, instructions) => {
    const target = milestones[idx];
    if (!target) return;
    setFormError('');
    setNoticeMessage('');
    setRegeneratingIdx(idx);
    try {
      const result = await regenerateStudioMilestoneWithAI({
        courseTitle: blueprint.title || aiGoal || 'Learning Blueprint',
        courseDescription: blueprint.description || '',
        milestoneTitle: target.title || `Stage ${idx + 1}`,
        milestoneIndex: idx,
        totalMilestones: milestones.length,
        instructions: instructions || '',
      });
      const updatedMs = result.milestone;
      setMilestones((prev) =>
        prev.map((m, i) =>
          i === idx
            ? {
                ...m,
                title: updatedMs.title || m.title,
                description: updatedMs.description || m.description,
                estimated_effort: updatedMs.estimated_effort || m.estimated_effort,
                learning_objectives: updatedMs.learning_objectives || m.learning_objectives,
                key_topics: updatedMs.key_topics || m.key_topics,
                study_notes: updatedMs.study_notes ?? m.study_notes,
                resources: updatedMs.resources || m.resources,
                activities: updatedMs.activities || m.activities,
                additional_instructions:
                  updatedMs.additional_instructions ?? m.additional_instructions,
              }
            : m
        )
      );
      setExpandedIds((prev) => new Set([...prev, target.id]));
      setNoticeMessage(
        `Stage ${idx + 1} updated by AI (${result.stats?.verifiedResources ?? 0} verified links kept).`
      );
    } catch (err) {
      setFormError(err?.message || 'Unable to regenerate milestone with AI.');
    } finally {
      setRegeneratingIdx(null);
    }
  };

  // Save / Publish handler
  const validateAndPersist = async (targetStatus) => {
    setFormError('');
    setNoticeMessage('');

    const cleanTitle = String(blueprint.title || '').trim();
    const cleanDesc = String(blueprint.description || '').trim();
    const validMilestones = milestones.filter((m) => String(m.title || '').trim().length > 0);

    if (!cleanTitle) {
      setFormError('Please enter a Course Name before saving.');
      return null;
    }
    if (!cleanDesc) {
      setFormError('Please enter a Course Description before saving.');
      return null;
    }
    if (validMilestones.length === 0) {
      setFormError('Add at least one milestone with a title.');
      return null;
    }

    const finalStatus = targetStatus || blueprint.status || 'draft';

    try {
      const saved = await saveBlueprint({
        blueprintId: activeId,
        blueprint: {
          ...blueprint,
          title: cleanTitle,
          description: cleanDesc,
          status: finalStatus,
        },
        milestones: validMilestones,
      });

      setActiveId(saved.blueprint.id);
      setBlueprint((prev) => ({
        ...prev,
        ...saved.blueprint,
        key_outcomes:
          Array.isArray(saved.blueprint.key_outcomes) && saved.blueprint.key_outcomes.length > 0
            ? saved.blueprint.key_outcomes
            : [''],
      }));
      setMilestones(saved.milestones);

      if (!id || id === 'new') {
        navigate(`/studio/${saved.blueprint.id}`, { replace: true });
      }

      if (finalStatus === 'published') {
        const bpSlug = saved.blueprint.public_slug || saved.blueprint.slug;
        setNoticeMessage(
          `Blueprint published! Anyone can open /blueprint/${bpSlug} or scan the branded QR code without logging in.`
        );
        setQrModalOpen(true);
      } else {
        setNoticeMessage('Draft saved cleanly.');
      }
      return saved;
    } catch (err) {
      setFormError(err?.message || 'Unable to save blueprint.');
      return null;
    }
  };

  const handleToggleUnpublish = async () => {
    if (!activeId) return;
    setFormError('');
    try {
      const updated = await setPublishState(activeId, false);
      setBlueprint((prev) => ({ ...prev, status: updated.status }));
      setNoticeMessage('Blueprint unpublished. Public visitors can no longer access the URL until republished.');
    } catch (err) {
      setFormError(err?.message || 'Unable to unpublish blueprint.');
    }
  };

  if (loadingDetail) {
    return (
      <Layout>
        <div className="py-24 flex flex-col items-center justify-center gap-3">
          <Spinner size="lg" />
          <p className="text-xs font-mono text-[#7a8296]">Loading blueprint editor…</p>
        </div>
      </Layout>
    );
  }

  if (loadError) {
    return (
      <Layout>
        <div className="py-16 max-w-lg mx-auto text-center space-y-4">
          <p className="text-sm text-rose-300">{loadError}</p>
          <Link to="/studio" className="btn-secondary h-9 px-4 text-xs inline-flex">
            Back to Blueprint Studio
          </Link>
        </div>
      </Layout>
    );
  }

  const publishedSlug = blueprint.public_slug || blueprint.slug || '';
  const isPublished = blueprint.status === 'published' && Boolean(publishedSlug);

  return (
    <Layout>
      <div className="space-y-6">
        {/* Top Action & Preview Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to="/studio"
              className="w-9 h-9 rounded-lg border border-white/[0.08] bg-[#11141c] text-[#a3a9b8] hover:text-[#eef0f5] hover:border-white/[0.16] flex items-center justify-center shrink-0 transition-colors"
              aria-label="Back to Blueprint Studio"
            >
              <ArrowLeft className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
            </Link>
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <h1 className="text-xl sm:text-2xl font-medium tracking-tight text-[#eef0f5] truncate">
                {blueprint.title?.trim() || 'New learning blueprint'}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border shrink-0 ${
                  isPublished
                    ? 'bg-emerald-500/10 text-[#4cc38a] border-emerald-500/25'
                    : 'bg-[#1a1e28] text-[#a3a9b8] border-white/[0.08]'
                }`}
              >
                {isPublished ? (
                  <Globe className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Lock className="w-3 h-3" strokeWidth={1.5} aria-hidden="true" />
                )}
                {isPublished ? 'Published' : 'Draft'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Edit / Exact Preview Switcher */}
            <div className="inline-flex seg-track text-xs" role="tablist" aria-label="Editor view">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'edit'}
                onClick={() => setViewMode('edit')}
                className={`h-8 px-3 font-medium seg-tab inline-flex items-center gap-1.5 ${
                  viewMode === 'edit' ? 'seg-tab-active' : ''
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'preview'}
                onClick={() => setViewMode('preview')}
                className={`h-8 px-3 font-medium seg-tab inline-flex items-center gap-1.5 ${
                  viewMode === 'preview' ? 'seg-tab-active' : ''
                }`}
              >
                <Eye className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>Preview</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => validateAndPersist(blueprint.status || 'draft')}
              disabled={saving}
              className="btn-secondary h-9 px-3.5 text-xs disabled:opacity-50"
            >
              {saving ? (
                <Spinner size="sm" />
              ) : (
                <Save className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              )}
              <span>{isPublished ? 'Save changes' : 'Save draft'}</span>
            </button>

            {isPublished ? (
              <>
                <button
                  type="button"
                  onClick={() => setQrModalOpen(true)}
                  className="btn-primary h-9 px-3.5 text-xs"
                >
                  <QrCode className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  <span>QR &amp; Public Link</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleUnpublish}
                  disabled={saving}
                  className="btn-secondary h-9 px-3 text-xs text-amber-300 border-amber-500/25 hover:bg-amber-500/10"
                >
                  Unpublish
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => validateAndPersist('published')}
                disabled={saving}
                className="btn-primary h-9 px-4 text-xs disabled:opacity-50"
              >
                {saving ? (
                  <Spinner size="sm" />
                ) : (
                  <Globe className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                )}
                <span>Publish blueprint</span>
              </button>
            )}
          </div>
        </div>

        {/* Notices */}
        {formError && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center justify-between gap-2">
            <span>{formError}</span>
            <button
              type="button"
              onClick={() => setFormError('')}
              className="text-rose-300 hover:text-white font-mono"
            >
              Dismiss
            </button>
          </div>
        )}

        {noticeMessage && (
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#4cc38a] shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <span>{noticeMessage}</span>
            </div>
            {isPublished && (
              <button
                type="button"
                onClick={() => setQrModalOpen(true)}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 font-mono text-[11px]"
              >
                View QR Code
              </button>
            )}
          </div>
        )}

        {/* EXACT LEARNER PREVIEW MODE */}
        {viewMode === 'preview' ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-[#11141c] border border-white/[0.08] flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-[#a3a9b8]">
                Reviewing the exact learner page before publishing. Return to Edit to adjust content, or publish to generate a share link and branded QR code.
              </span>
              <button
                type="button"
                onClick={() => setViewMode('edit')}
                className="btn-secondary h-8 px-3 text-xs"
              >
                Return to Editor
              </button>
            </div>

            <BlueprintCurriculumView
              blueprint={blueprint}
              milestones={milestones}
              isPreview={true}
              interactive={false}
            />
          </div>
        ) : (
          /* EDITOR WORKBENCH */
          <div className="space-y-8">
            {/* Section 1: Authoring Mode (Manual or AI-Assisted) */}
            <section className="rounded-2xl bg-[#11141c] border border-white/[0.08] p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base font-medium text-[#eef0f5]">
                    Creation mode
                  </h2>
                  <p className="text-xs text-[#7a8296] max-w-xl">
                    {showAiPanel
                      ? 'Describe your goal to generate structured milestones with HTTP-verified external links, then customize any section.'
                      : 'Build course details and curriculum stages manually below, or switch to AI-assisted to synthesize an editable starting draft.'}
                  </p>
                </div>

                <div
                  className="inline-flex seg-track text-xs self-start shrink-0"
                  role="tablist"
                  aria-label="Creation mode"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!showAiPanel}
                    onClick={() => setShowAiPanel(false)}
                    className={`h-8 px-3 font-medium seg-tab ${
                      !showAiPanel ? 'seg-tab-active' : ''
                    }`}
                  >
                    Manual builder
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={showAiPanel}
                    onClick={() => setShowAiPanel(true)}
                    className={`h-8 px-3 font-medium seg-tab inline-flex items-center gap-1.5 ${
                      showAiPanel ? 'seg-tab-active' : ''
                    }`}
                  >
                    <Wand2
                      className={`w-3.5 h-3.5 ${showAiPanel ? 'text-blue-400' : 'text-[#7a8296]'}`}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>AI-assisted draft</span>
                  </button>
                </div>
              </div>

              <AnimatePresence initial={false}>
                {showAiPanel && (
                  <motion.form
                    initial={reduceMotion ? false : { opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    onSubmit={handleGenerateAiBlueprint}
                    className="pt-5 border-t border-white/[0.08] space-y-4"
                  >
                    <div className="space-y-1.5">
                      <label
                        htmlFor="ai-blueprint-goal"
                        className="block text-xs font-medium text-[#a3a9b8]"
                      >
                        Course topic, learning goal, or curriculum brief
                      </label>
                      <textarea
                        id="ai-blueprint-goal"
                        rows={3}
                        value={aiGoal}
                        onChange={(e) => setAiGoal(e.target.value)}
                        placeholder="Full-stack Rust web services with Axum, SQLx PostgreSQL, authentication, testing, and Docker deployment"
                        className="input-field text-sm resize-y"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="ai-target-duration"
                          className="block text-xs font-medium text-[#a3a9b8]"
                        >
                          Preferred duration
                        </label>
                        <input
                          id="ai-target-duration"
                          type="text"
                          value={aiDuration}
                          onChange={(e) => setAiDuration(e.target.value)}
                          placeholder="8 weeks"
                          className="input-field h-10 text-sm"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="ai-target-difficulty"
                          className="block text-xs font-medium text-[#a3a9b8]"
                        >
                          Target difficulty
                        </label>
                        <select
                          id="ai-target-difficulty"
                          value={aiDifficulty}
                          onChange={(e) => setAiDifficulty(e.target.value)}
                          className="input-field h-10 text-sm capitalize"
                        >
                          {DIFFICULTY_OPTIONS.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="ai-milestone-count"
                          className="block text-xs font-medium text-[#a3a9b8]"
                        >
                          Milestones count
                        </label>
                        <input
                          id="ai-milestone-count"
                          type="number"
                          min={3}
                          max={12}
                          value={aiCount}
                          onChange={(e) => setAiCount(e.target.value)}
                          placeholder="Auto (5–7)"
                          className="input-field h-10 text-sm font-mono tnum"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="ai-focus-notes"
                        className="block text-xs font-medium text-[#a3a9b8]"
                      >
                        Emphasis or style notes
                      </label>
                      <input
                        id="ai-focus-notes"
                        type="text"
                        value={aiNotes}
                        onChange={(e) => setAiNotes(e.target.value)}
                        placeholder="Emphasize hands-on CLI benchmarks, official docs, and real debugging labs"
                        className="input-field h-10 text-sm"
                      />
                    </div>

                    <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-[#7a8296]">
                        Suggested external URLs are verified via HTTP and broken links are omitted
                      </p>
                      <button
                        type="submit"
                        disabled={isGeneratingAi}
                        className="btn-primary h-10 px-4 text-xs sm:text-sm disabled:opacity-50"
                      >
                        {isGeneratingAi ? (
                          <>
                            <Spinner size="sm" />
                            <span>Generating &amp; verifying links…</span>
                          </>
                        ) : (
                          <>
                            <Wand2 className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                            <span>Generate blueprint draft</span>
                          </>
                        )}
                      </button>
                    </div>
                  </motion.form>
                )}
              </AnimatePresence>
            </section>

            {/* Section 2: Course Details & Structure */}
            <section className="rounded-2xl bg-[#11141c] border border-white/[0.08] p-5 sm:p-6 space-y-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-white/[0.08]">
                <div>
                  <h2 className="text-base font-medium text-[#eef0f5]">
                    Course details &amp; structure
                  </h2>
                  <p className="text-xs text-[#7a8296] mt-0.5">
                    Define core course overview, study timeline calibration, and learner outcomes
                  </p>
                </div>
                <span className="text-xs font-mono tnum text-[#7a8296]">
                  {milestones.length} {milestones.length === 1 ? 'milestone' : 'milestones'}
                </span>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="blueprint-course-name"
                    className="block text-xs font-medium text-[#a3a9b8]"
                  >
                    Course name
                  </label>
                  <input
                    id="blueprint-course-name"
                    type="text"
                    value={blueprint.title}
                    onChange={(e) => updateBlueprintField('title', e.target.value)}
                    placeholder="Applied Distributed Systems Engineering"
                    className="input-field h-10 text-sm sm:text-base font-medium"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="blueprint-course-description"
                    className="block text-xs font-medium text-[#a3a9b8]"
                  >
                    Course description
                  </label>
                  <textarea
                    id="blueprint-course-description"
                    rows={4}
                    value={blueprint.description}
                    onChange={(e) => updateBlueprintField('description', e.target.value)}
                    placeholder="Explain what this curriculum covers, prerequisites, and what learners will build or master"
                    className="input-field text-sm resize-y"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="blueprint-duration-label"
                    className="block text-xs font-medium text-[#a3a9b8]"
                  >
                    Estimated duration
                  </label>
                  <input
                    id="blueprint-duration-label"
                    type="text"
                    value={blueprint.duration_label}
                    onChange={(e) => updateBlueprintField('duration_label', e.target.value)}
                    placeholder="8 weeks"
                    className="input-field h-10 text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="blueprint-estimated-months"
                    className="block text-xs font-medium text-[#a3a9b8]"
                  >
                    Months equivalent
                  </label>
                  <input
                    id="blueprint-estimated-months"
                    type="number"
                    min={1}
                    max={36}
                    value={blueprint.estimated_months}
                    onChange={(e) =>
                      updateBlueprintField(
                        'estimated_months',
                        Math.max(1, Number.parseInt(e.target.value || '1', 10) || 1)
                      )
                    }
                    className="input-field h-10 text-sm font-mono tnum"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="blueprint-difficulty"
                    className="block text-xs font-medium text-[#a3a9b8]"
                  >
                    Difficulty level
                  </label>
                  <select
                    id="blueprint-difficulty"
                    value={blueprint.difficulty}
                    onChange={(e) => updateBlueprintField('difficulty', e.target.value)}
                    className="input-field h-10 text-sm capitalize"
                  >
                    {DIFFICULTY_OPTIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="blueprint-pacing"
                    className="block text-xs font-medium text-[#a3a9b8]"
                  >
                    Default learner pacing
                  </label>
                  <select
                    id="blueprint-pacing"
                    value={blueprint.pacing}
                    onChange={(e) => updateBlueprintField('pacing', e.target.value)}
                    className="input-field h-10 text-sm"
                  >
                    {PACING_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Key Outcomes */}
              <div className="space-y-3 pt-5 border-t border-white/[0.08]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#a3a9b8]">
                    Learning outcomes
                  </span>
                  <button
                    type="button"
                    onClick={addOutcome}
                    className="text-xs text-[#a3a9b8] hover:text-[#eef0f5] inline-flex items-center gap-1 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                    <span>Add outcome</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(blueprint.key_outcomes || []).map((outcome, oIdx) => (
                    <div key={oIdx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={outcome}
                        onChange={(e) => updateOutcome(oIdx, e.target.value)}
                        placeholder={`Key outcome ${oIdx + 1}`}
                        className="input-field h-9 py-1.5 text-xs flex-1"
                      />
                      <button
                        type="button"
                        onClick={() => removeOutcome(oIdx)}
                        className="w-9 h-9 rounded-lg border border-white/[0.08] bg-[#07080d] text-[#7a8296] hover:text-[#e5484d] hover:border-rose-500/30 flex items-center justify-center shrink-0 transition-colors"
                        aria-label={`Remove outcome ${oIdx + 1}`}
                      >
                        <X className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Section 3: Milestones Outliner */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
                <div>
                  <div className="flex items-baseline gap-2.5">
                    <h2 className="text-base sm:text-lg font-medium text-[#eef0f5]">
                      Milestones
                    </h2>
                    <span className="text-xs font-mono tnum text-[#7a8296]">
                      {milestones.length} {milestones.length === 1 ? 'stage' : 'stages'}
                    </span>
                  </div>
                  <p className="text-xs text-[#7a8296] mt-0.5">
                    Drag cards or use row controls to sequence stages, add study materials, external links, and exercises
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {milestones.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allOpen = milestones.every((m) => expandedIds.has(m.id));
                        setExpandedIds(
                          allOpen ? new Set() : new Set(milestones.map((m) => m.id))
                        );
                      }}
                      className="btn-ghost h-9 px-3 text-xs"
                    >
                      {milestones.every((m) => expandedIds.has(m.id))
                        ? 'Collapse all'
                        : 'Expand all'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleAddMilestone}
                    className="btn-primary h-9 px-3.5 text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                    <span>Add milestone</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {milestones.map((ms, idx) => (
                  <MilestoneEditorCard
                    key={ms.id}
                    milestone={ms}
                    index={idx}
                    totalCount={milestones.length}
                    isExpanded={expandedIds.has(ms.id)}
                    onToggleExpand={() => toggleMilestoneExpand(ms.id)}
                    onChange={(updated) => handleMilestoneChange(idx, updated)}
                    onMoveUp={(i) => handleMoveMilestone(i, i - 1)}
                    onMoveDown={(i) => handleMoveMilestone(i, i + 1)}
                    onDuplicate={handleDuplicateMilestone}
                    onDelete={handleDeleteMilestone}
                    onRegenerateWithAi={handleRegenerateMilestone}
                    isRegenerating={regeneratingIdx === idx}
                    isDragging={dragIdx === idx}
                    isDragOver={dragOverIdx === idx}
                    onDragStart={handleDragStart}
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                    onDragEnd={handleDragEnd}
                  />
                ))}
              </div>

              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={handleAddMilestone}
                  className="btn-secondary h-9 px-4 text-xs"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                  <span>Add another milestone</span>
                </button>
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Branded QR Modal */}
      <BrandedQrModal
        isOpen={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        blueprint={blueprint}
      />
    </Layout>
  );
}
