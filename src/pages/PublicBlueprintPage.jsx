// src/pages/PublicBlueprintPage.jsx
// Zero-login public view for any published blueprint (/blueprint/:slug).
// Anyone can explore all course details, milestones, notes, activities, and resources freely.
// Logged-in or post-login users get an explicit "Add to My Curriculum" confirmation workflow
// importing an independent copy into Curriculum Overview (roadmaps + milestones + deliverables + resources).

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  ArrowRight,
  BookmarkPlus,
  Bot,
  CheckCircle2,
  Compass,
  ExternalLink,
  Layers,
  Lock,
  Moon,
  QrCode,
  Send,
  Sliders,
  Sparkles,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import BrandMark from '../components/common/BrandMark';
import Modal from '../components/common/Modal';
import ProgressRing from '../components/common/ProgressRing';
import Spinner from '../components/common/Spinner';
import BlueprintCurriculumView from '../components/studio/BlueprintCurriculumView';
import BrandedQrModal from '../components/studio/BrandedQrModal';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useChat } from '../hooks/useChat';
import { usePublicBlueprint } from '../hooks/usePublicBlueprint';
import { useStats } from '../hooks/useStats';
import { sanitizeExternalUrl } from '../lib/studioApi';

const AUTH_GATE_COPY = {
  add: {
    title: 'Sign in to add this blueprint to your curriculum',
    description:
      'Create a free account or sign in to import this blueprint into your personal Curriculum Overview with Progress Tracking, AI Mentor, and AI Rebalancing.',
  },
  progress: {
    title: 'Sign in to track your personal progress',
    description:
      'Sign in or create an account to add this blueprint to your Curriculum Overview, check off milestones, earn XP, and resume your progress anytime.',
  },
  mentor: {
    title: 'Sign in to chat with your AI Mentor',
    description:
      'Sign in to add this blueprint to your curriculum, ask questions, get worked examples, and save private AI Mentor chats.',
  },
  rebalance: {
    title: 'Sign in to personalize with AI Rebalance',
    description:
      'Sign in to import this blueprint into your curriculum and adjust pacing, target dates, and focus guidance around your own schedule.',
  },
};

export default function PublicBlueprintPage() {
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { awardXp } = useStats();

  const {
    status,
    blueprint,
    mergedMilestones,
    learnerRoadmap,
    isAddedToCurriculum,
    loadingEnrollment,
    importing,
    addToMyCurriculum,
    toggleLearnerMilestone,
    runPersonalAiRebalance,
  } = usePublicBlueprint(slug);

  const [togglingId, setTogglingId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [qrModalOpen, setQrModalOpen] = useState(false);

  // Login Gate Prompt Modal (Scenario B logged-out visitor)
  const [authGateReason, setAuthGateReason] = useState(null); // null | 'add' | 'progress' | 'mentor' | 'rebalance'

  // Explicit Confirmation Modal for "Add to My Curriculum"
  const [addConfirmOpen, setAddConfirmOpen] = useState(false);
  const [pendingPostAddAction, setPendingPostAddAction] = useState(null); // null | { type: 'mentor', milestone } | { type: 'rebalance' } | { type: 'toggle', milestone }
  const handledPostAuthPromptRef = useRef(false);

  // AI Mentor Drawer State
  const [mentorOpen, setMentorOpen] = useState(false);
  const [mentorMilestoneId, setMentorMilestoneId] = useState('');
  const [chatInput, setChatInput] = useState('');

  // AI Rebalance Modal State
  const [rebalanceOpen, setRebalanceOpen] = useState(false);
  const [hoursPerWeek, setHoursPerWeek] = useState('6');
  const [strugglingTopics, setStrugglingTopics] = useState('');
  const [learnerGoal, setLearnerGoal] = useState('');
  const [rebalancing, setRebalancing] = useState(false);
  const [rebalanceError, setRebalanceError] = useState('');
  const [rebalanceResult, setRebalanceResult] = useState(null);

  const cleanSlug = encodeURIComponent(slug || '');
  const basePath = `/blueprint/${cleanSlug}`;
  const postAuthReturnPath = `${basePath}?addPrompt=1`;

  // Auto-open Add to My Curriculum prompt when returning from sign-in / registration
  useEffect(() => {
    const hasAddPrompt = searchParams.get('addPrompt') === '1';
    if (!hasAddPrompt || handledPostAuthPromptRef.current) return;
    if (authLoading || status !== 'ready' || !blueprint || !user || loadingEnrollment) return;

    handledPostAuthPromptRef.current = true;
    setSearchParams({}, { replace: true });

    if (isAddedToCurriculum) {
      setActionNotice(
        'This blueprint is already in your Curriculum Overview. Open it directly below or continue tracking here.'
      );
    } else {
      setAddConfirmOpen(true);
    }
  }, [
    searchParams,
    setSearchParams,
    authLoading,
    status,
    blueprint,
    user,
    loadingEnrollment,
    isAddedToCurriculum,
  ]);

  const completedCount = useMemo(
    () => mergedMilestones.filter((m) => m.is_completed).length,
    [mergedMilestones]
  );
  const progressPercent = useMemo(() => {
    if (mergedMilestones.length === 0) return 0;
    return Math.round((completedCount / mergedMilestones.length) * 100);
  }, [completedCount, mergedMilestones.length]);

  const activeMentorMilestone = useMemo(() => {
    if (mergedMilestones.length === 0) return null;
    return (
      mergedMilestones.find((m) => m.id === mentorMilestoneId) ||
      mergedMilestones.find((m) => !m.is_completed) ||
      mergedMilestones[0]
    );
  }, [mergedMilestones, mentorMilestoneId]);

  const mentorContext = useMemo(() => {
    if (!blueprint) return null;
    const active = activeMentorMilestone;
    const completedTitles = mergedMilestones
      .filter((m) => m.is_completed)
      .map((m) => m.title);
    const pendingTitles = mergedMilestones
      .filter((m) => !m.is_completed)
      .map((m) => m.title);

    return {
      title: blueprint.title,
      goalSummary: blueprint.description,
      overallProgressPercent: progressPercent,
      activeMilestone: active?.title || blueprint.title,
      milestoneDescription: [active?.description, active?.study_notes]
        .filter(Boolean)
        .join('\n\n'),
      learningObjectives: active?.learning_objectives || [],
      completedTaskTitles: completedTitles,
      pendingTaskTitles: pendingTitles,
      practicalExercises: active?.activities || [],
      projects: [],
    };
  }, [blueprint, activeMentorMilestone, mergedMilestones, progressPercent]);

  const {
    messages,
    isTyping,
    agentStatus,
    errorMessage: chatError,
    sendMessage,
    stopGenerating,
    clearMessages,
  } = useChat(learnerRoadmap?.id, mentorContext);

  useEffect(() => {
    if (!mentorOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setMentorOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mentorOpen]);

  const redirectToAuth = (mode = 'signin') => {
    const query =
      mode === 'signup'
        ? `/auth?mode=signup&redirect=${encodeURIComponent(postAuthReturnPath)}`
        : `/auth?redirect=${encodeURIComponent(postAuthReturnPath)}`;
    navigate(query, { state: { from: postAuthReturnPath, mode } });
  };

  // Handler 0: Open Add to My Curriculum flow (requires auth + explicit confirmation)
  const handleRequestAddToCurriculum = () => {
    if (!user) {
      setAuthGateReason('add');
      return;
    }
    if (isAddedToCurriculum) {
      setActionNotice(
        'Already Added to My Curriculum — click "Open in Curriculum" to view your roadmap.'
      );
      return;
    }
    setPendingPostAddAction(null);
    setAddConfirmOpen(true);
  };

  // Handler Confirm Import
  const handleConfirmAddToCurriculum = async () => {
    setActionError('');
    setActionNotice('');
    try {
      const res = await addToMyCurriculum();
      setAddConfirmOpen(false);

      if (res?.alreadyAdded) {
        setActionNotice('This blueprint is already in your Curriculum Overview.');
      } else {
        setActionNotice(
          `Added "${blueprint.title}" to your Curriculum Overview! All milestones, objectives, notes, and resources are now synced to your account.`
        );
      }

      const queued = pendingPostAddAction;
      setPendingPostAddAction(null);

      if (queued?.type === 'mentor') {
        if (queued.milestone?.id) setMentorMilestoneId(queued.milestone.id);
        setMentorOpen(true);
      } else if (queued?.type === 'rebalance') {
        setRebalanceError('');
        setRebalanceOpen(true);
      } else if (queued?.type === 'toggle' && queued.milestone?.id) {
        // Complete toggle right after explicit add when user clicked a stage checkbox
        setTogglingId(queued.milestone.id);
        try {
          await toggleLearnerMilestone(queued.milestone.id);
        } finally {
          setTogglingId(null);
        }
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to add this blueprint to your curriculum.');
    }
  };

  // Handler 1: Toggle Milestone Completion (requires auth + explicit enrollment confirmation)
  const handleToggleComplete = async (ms) => {
    if (!user) {
      setAuthGateReason('progress');
      return;
    }
    if (!isAddedToCurriculum) {
      setPendingPostAddAction({ type: 'toggle', milestone: ms });
      setAddConfirmOpen(true);
      return;
    }
    setActionError('');
    setTogglingId(ms.id);
    try {
      const result = await toggleLearnerMilestone(ms.id);
      if (result?.completed) {
        await awardXp(50, { milestoneId: ms.id }).catch(() => {});
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to save your progress right now.');
    } finally {
      setTogglingId(null);
    }
  };

  // Handler 2: Open AI Mentor (requires auth + curriculum membership)
  const handleOpenMentor = (targetMilestone = null) => {
    if (!user) {
      setAuthGateReason('mentor');
      return;
    }
    if (!isAddedToCurriculum) {
      setPendingPostAddAction({ type: 'mentor', milestone: targetMilestone });
      setAddConfirmOpen(true);
      return;
    }
    setActionError('');
    if (targetMilestone?.id) {
      setMentorMilestoneId(targetMilestone.id);
    }
    setMentorOpen(true);
  };

  // Handler 3: Open AI Rebalance Modal (requires auth + curriculum membership)
  const handleOpenRebalance = () => {
    if (!user) {
      setAuthGateReason('rebalance');
      return;
    }
    if (!isAddedToCurriculum) {
      setPendingPostAddAction({ type: 'rebalance' });
      setAddConfirmOpen(true);
      return;
    }
    setRebalanceError('');
    setRebalanceOpen(true);
  };

  const handleSubmitRebalance = async (e) => {
    e.preventDefault();
    setRebalanceError('');
    setRebalancing(true);
    try {
      const res = await runPersonalAiRebalance({
        hoursPerWeek: Number(hoursPerWeek) || 6,
        strugglingTopics: strugglingTopics.trim(),
        learnerGoal: learnerGoal.trim(),
      });
      setRebalanceResult(res);
    } catch (err) {
      setRebalanceError(err?.message || 'AI rebalancing failed. Please try again.');
    } finally {
      setRebalancing(false);
    }
  };

  const handleSendChat = async (e) => {
    e.preventDefault();
    const clean = chatInput.trim();
    if (!clean || isTyping || !learnerRoadmap) return;
    setChatInput('');
    await sendMessage(clean, 'tutor');
  };

  const handleQuickPrompt = async (promptText) => {
    if (isTyping || !learnerRoadmap) return;
    await sendMessage(promptText, 'tutor');
  };

  const gateInfo = authGateReason ? AUTH_GATE_COPY[authGateReason] : AUTH_GATE_COPY.add;

  return (
    <div className="min-h-screen flex flex-col bg-[#0b0d14] text-[#eef0f5]">
      {/* Public Top Navigation Bar */}
      <header className="sticky top-0 z-40 bg-[#0b0d14]/95 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <Link
            to="/"
            className="rounded-lg focus-visible:ring-2 focus-visible:ring-blue-500 transition-opacity hover:opacity-90"
            aria-label="Milestone AI home"
          >
            <BrandMark />
          </Link>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#7a8296] hover:text-[#eef0f5] hover:bg-[#1a1e28] border border-white/[0.08] transition-colors"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 text-blue-500" aria-hidden="true" />
              )}
            </button>

            {status === 'ready' && blueprint && (
              <button
                type="button"
                onClick={() => setQrModalOpen(true)}
                aria-label="Share blueprint and QR code"
                className="btn-secondary h-8 px-2.5 sm:px-3 text-xs"
              >
                <QrCode className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                <span className="hidden sm:inline">Share &amp; QR</span>
              </button>
            )}

            {user ? (
              <>
                <Link to="/studio" className="btn-secondary h-8 px-3 text-xs hidden sm:inline-flex">
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Studio</span>
                </Link>
                <Link to="/dashboard" className="btn-primary h-8 px-3 text-xs">
                  <span>Overview</span>
                </Link>
              </>
            ) : (
              <button
                type="button"
                onClick={() => redirectToAuth('signin')}
                className="btn-primary h-8 px-3.5 text-xs"
              >
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-8">
        {status === 'loading' ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3">
            <Spinner size="lg" />
            <p className="text-xs font-mono text-[#7a8296]">Loading learning blueprint…</p>
          </div>
        ) : status !== 'ready' || !blueprint ? (
          <div className="max-w-md mx-auto my-12 p-8 rounded-2xl bg-[#11141c] border border-white/[0.1] text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-300 flex items-center justify-center mx-auto">
              <Compass className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-medium text-[#eef0f5]">
                Blueprint unavailable
              </h1>
              <p className="text-xs text-[#7a8296] leading-relaxed">
                This blueprint could not be loaded. It may have been unpublished by its creator, deleted, or the link may be incorrect.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <Link to="/" className="btn-secondary h-9 px-4 text-xs">
                Explore Milestone AI
              </Link>
              <Link to="/studio" className="btn-primary h-9 px-4 text-xs">
                Create in Studio
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {actionNotice && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-3">
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  {actionNotice}
                </span>
                <div className="flex items-center gap-2">
                  {learnerRoadmap && (
                    <Link
                      to={`/roadmap/${learnerRoadmap.id}`}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30 font-mono text-[11px] inline-flex items-center gap-1"
                    >
                      <span>Open in Curriculum</span>
                      <ArrowRight className="w-3 h-3" aria-hidden="true" />
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => setActionNotice('')}
                    className="text-emerald-300 hover:text-white font-mono text-[11px]"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {actionError && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {actionError}
                </span>
                <button
                  type="button"
                  onClick={() => setActionError('')}
                  className="text-rose-300 hover:text-white font-mono"
                >
                  Dismiss
                </button>
              </div>
            )}

            <BlueprintCurriculumView
              blueprint={blueprint}
              milestones={mergedMilestones}
              isPreview={false}
              interactive={true}
              onToggleComplete={handleToggleComplete}
              togglingId={togglingId}
              onAskMentor={handleOpenMentor}
              completedCount={completedCount}
              headerExtra={
                <div className="pt-4 border-t border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Enrollment & Learning Mode Banner */}
                  <div className="flex items-center gap-3.5">
                    <ProgressRing progress={progressPercent} size={46} strokeWidth={4} />
                    <div className="space-y-0.5">
                      <p className="text-xs sm:text-sm font-medium text-[#eef0f5] tnum">
                        {!user
                          ? 'Public curriculum · Free to browse'
                          : isAddedToCurriculum
                          ? `In your curriculum · ${completedCount}/${mergedMilestones.length} completed (${progressPercent}%)`
                          : 'Not yet in your Curriculum Overview'}
                      </p>
                      <p className="text-[11px] text-[#7a8296] flex items-center gap-1.5">
                        {isAddedToCurriculum ? (
                          <>
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              Already Added to My Curriculum — personal progress &amp; AI guidance stay isolated from the original blueprint.
                            </span>
                          </>
                        ) : (
                          <>
                            <Lock
                              className="w-3.5 h-3.5 text-amber-300 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              {user
                                ? 'Add this blueprint to your curriculum to unlock Progress Tracking, AI Mentor, and AI Rebalancing.'
                                : 'Sign in to add to your curriculum, track milestones, chat with AI Mentor, or run AI Rebalance.'}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Interactive Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {user && isAddedToCurriculum ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-xs font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Added to Curriculum</span>
                        </span>
                        <Link
                          to={`/roadmap/${learnerRoadmap.id}`}
                          className="btn-primary h-9 px-3.5 text-xs"
                        >
                          <span>Open in Curriculum</span>
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </Link>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={handleRequestAddToCurriculum}
                        disabled={loadingEnrollment || importing}
                        className="btn-primary h-9 px-4 text-xs disabled:opacity-50"
                      >
                        {importing ? (
                          <Spinner size="sm" />
                        ) : (
                          <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>Add to My Curriculum</span>
                        {!user && <Lock className="w-3 h-3 opacity-70" aria-hidden="true" />}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleOpenMentor(null)}
                      disabled={loadingEnrollment}
                      className="btn-secondary h-9 px-3.5 text-xs"
                    >
                      <Bot className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                      <span>AI Mentor</span>
                      {(!user || !isAddedToCurriculum) && (
                        <Lock className="w-3 h-3 text-[#7a8296]" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleOpenRebalance}
                      disabled={loadingEnrollment}
                      className="btn-secondary h-9 px-3.5 text-xs"
                    >
                      <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>AI Rebalance</span>
                      {(!user || !isAddedToCurriculum) && (
                        <Lock className="w-3 h-3 text-[#7a8296]" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              }
            />
          </div>
        )}
      </main>

      {/* Public Share & Branded QR Modal */}
      {blueprint && (
        <BrandedQrModal
          isOpen={qrModalOpen}
          onClose={() => setQrModalOpen(false)}
          blueprint={blueprint}
        />
      )}

      {/* Scenario B: Authentication Gate Modal for Visitors */}
      <Modal
        isOpen={Boolean(authGateReason)}
        onClose={() => setAuthGateReason(null)}
        title={gateInfo.title}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2 text-xs text-[#a3a9b8] leading-relaxed">
            <p>{gateInfo.description}</p>
            <p className="text-[#eef0f5] font-medium">
              After signing in, you&apos;ll return directly to this blueprint to confirm adding it to your Curriculum Overview without changing the creator&apos;s master blueprint.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => redirectToAuth('signup')}
              className="btn-secondary h-9 px-4 text-xs"
            >
              Create free account
            </button>
            <button
              type="button"
              onClick={() => redirectToAuth('signin')}
              className="btn-primary h-9 px-4 text-xs"
            >
              Sign in &amp; return here
            </button>
          </div>
        </div>
      </Modal>

      {/* Explicit "Add to My Curriculum" Confirmation Modal */}
      <Modal
        isOpen={addConfirmOpen}
        onClose={() => {
          if (!importing) {
            setAddConfirmOpen(false);
            setPendingPostAddAction(null);
          }
        }}
        title="Add blueprint to my curriculum"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-2.5 text-xs">
            <p className="text-sm font-medium text-[#eef0f5]">
              {blueprint?.title}
            </p>
            <p className="text-[#7a8296] font-mono">
              {blueprint?.duration_label || 'Self-paced'} · {mergedMilestones.length}{' '}
              {mergedMilestones.length === 1 ? 'milestone' : 'milestones'}
            </p>
            <p className="text-[#a3a9b8] leading-relaxed pt-1">
              Confirming adds an independent copy to your <strong className="text-[#eef0f5]">Curriculum Overview</strong> with Progress Tracking, Deliverable Checklists, Micro-Quizzes, AI Mentor, and AI Rebalancing. Your personal updates will never affect the creator&apos;s published blueprint.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/[0.08]">
            <button
              type="button"
              disabled={importing}
              onClick={() => {
                setAddConfirmOpen(false);
                setPendingPostAddAction(null);
              }}
              className="btn-secondary h-9 px-4 text-xs disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={importing}
              onClick={handleConfirmAddToCurriculum}
              className="btn-primary h-9 px-4 text-xs disabled:opacity-50"
            >
              {importing ? (
                <>
                  <Spinner size="sm" />
                  <span>Adding to curriculum…</span>
                </>
              ) : (
                <>
                  <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Confirm &amp; Add to Curriculum</span>
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>

      {/* Authenticated AI Rebalance Modal */}
      <Modal
        isOpen={rebalanceOpen}
        onClose={() => setRebalanceOpen(false)}
        title="Personalize roadmap with AI Rebalance"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <p className="text-xs text-[#a3a9b8] leading-relaxed">
            Adjust target pace, pacing notes, and milestone schedule for your own independent learning path without changing the creator&apos;s original blueprint.
          </p>

          <form onSubmit={handleSubmitRebalance} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-mono text-[#a3a9b8]">
                  Weekly study hours
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={hoursPerWeek}
                  onChange={(e) => setHoursPerWeek(e.target.value)}
                  className="input-field h-9 py-1.5 text-xs font-mono tnum"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-mono text-[#a3a9b8]">
                  Personal outcome goal (optional)
                </label>
                <input
                  type="text"
                  value={learnerGoal}
                  onChange={(e) => setLearnerGoal(e.target.value)}
                  placeholder="Prepare for interviews"
                  className="input-field h-9 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-mono text-[#a3a9b8]">
                Topics you find challenging or want extra focus on
              </label>
              <textarea
                rows={2}
                value={strugglingTopics}
                onChange={(e) => setStrugglingTopics(e.target.value)}
                placeholder="Async concurrency, PostgreSQL indexing, or deploying containers"
                className="input-field text-xs"
              />
            </div>

            {rebalanceError && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5">
                {rebalanceError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRebalanceOpen(false)}
                className="btn-secondary h-9 px-3.5 text-xs"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={rebalancing}
                className="btn-primary h-9 px-4 text-xs disabled:opacity-50"
              >
                {rebalancing ? (
                  <>
                    <Spinner size="sm" />
                    <span>Analyzing &amp; rebalancing…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Apply AI Rebalance</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {rebalanceResult && (
            <div className="pt-3 border-t border-white/[0.08] space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 space-y-1.5">
                <p className="font-mono text-emerald-300 uppercase tracking-wider text-[10px]">
                  Rebalanced pace: {rebalanceResult.recommended_pacing}
                  {rebalanceResult.recommended_duration_label
                    ? ` · ${rebalanceResult.recommended_duration_label}`
                    : ''}
                </p>
                <p className="text-[#eef0f5] leading-relaxed">{rebalanceResult.analysis}</p>
              </div>

              {Array.isArray(rebalanceResult.sequence_recommendations) &&
                rebalanceResult.sequence_recommendations.length > 0 && (
                  <div className="space-y-1">
                    <p className="font-mono text-[#7a8296] text-[11px]">
                      Sequence &amp; study adjustments:
                    </p>
                    <ul className="space-y-1 text-[#a3a9b8]">
                      {rebalanceResult.sequence_recommendations.map((tip, idx) => (
                        <li key={idx}>• {tip}</li>
                      ))}
                    </ul>
                  </div>
                )}

              {Array.isArray(rebalanceResult.supplemental_materials) &&
                rebalanceResult.supplemental_materials.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="font-mono text-[#7a8296] text-[11px]">
                      Verified supplemental links:
                    </p>
                    <div className="space-y-1">
                      {rebalanceResult.supplemental_materials.map((res, rIdx) => (
                        <a
                          key={rIdx}
                          href={sanitizeExternalUrl(res.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#0b0d14] border border-white/[0.08] text-blue-300 hover:border-blue-500/40"
                        >
                          <span className="truncate">{res.title}</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
            </div>
          )}
        </div>
      </Modal>

      {/* Authenticated AI Mentor Slide-Over Drawer */}
      {mentorOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="AI Mentor"
        >
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm"
            onClick={() => setMentorOpen(false)}
            aria-hidden="true"
          />

          <aside className="relative z-10 w-full max-w-lg bg-[#11141c] border-l border-white/[0.12] flex flex-col h-full shadow-2xl">
            <div className="p-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/25 text-blue-400 flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-medium text-[#eef0f5]">AI Learning Mentor</h2>
                  <p className="text-[11px] font-mono text-[#7a8296] truncate">
                    Personal curriculum copy · {blueprint?.title}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {messages.length > 0 && (
                  <button
                    type="button"
                    disabled={isTyping}
                    onClick={clearMessages}
                    className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-rose-400 flex items-center justify-center disabled:opacity-40"
                    title="Clear conversation"
                    aria-label="Clear mentor conversation"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMentorOpen(false)}
                  className="w-8 h-8 rounded-lg border border-white/[0.08] bg-[#0b0d14] text-[#7a8296] hover:text-[#eef0f5] flex items-center justify-center"
                  aria-label="Close AI Mentor"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {mergedMilestones.length > 0 && (
              <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#0b0d14] flex items-center gap-2">
                <span className="text-[11px] font-mono text-[#7a8296] shrink-0">Stage focus:</span>
                <select
                  value={activeMentorMilestone?.id || ''}
                  onChange={(e) => setMentorMilestoneId(e.target.value)}
                  className="input-field h-9 py-1.5 text-xs flex-1 min-w-0"
                  aria-label="Select milestone focus for AI Mentor"
                >
                  {mergedMilestones.map((m, idx) => (
                    <option key={m.id} value={m.id}>
                      {String(idx + 1).padStart(2, '0')}. {m.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {messages.length === 0 ? (
                <div className="py-6 space-y-4">
                  <div className="p-4 rounded-xl bg-[#0b0d14] border border-white/[0.08] space-y-1.5">
                    <p className="text-xs font-medium text-[#eef0f5]">
                      Focused on: {activeMentorMilestone?.title || blueprint?.title}
                    </p>
                    <p className="text-xs text-[#7a8296] leading-relaxed">
                      Ask for clear explanations, worked coding examples, clarification on linked resources, or help completing recommended exercises.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[11px] font-mono text-[#7a8296] uppercase tracking-wider">
                      Quick prompts
                    </p>
                    {[
                      `Explain the key concepts of "${activeMentorMilestone?.title || 'this stage'}" in simple terms.`,
                      `Give me a practical step-by-step example to practice for this milestone.`,
                      `Break down the recommended activities here so I don't get stuck.`,
                    ].map((prompt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleQuickPrompt(prompt)}
                        className="w-full text-left p-2.5 rounded-xl bg-[#0b0d14] border border-white/[0.08] hover:border-blue-500/35 text-xs text-[#a3a9b8] hover:text-[#eef0f5] transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed ${
                          isUser
                            ? 'bg-[#1a1e28] border border-white/[0.12] text-[#eef0f5]'
                            : 'bg-[#0b0d14] border border-white/[0.08] text-[#eef0f5]'
                        }`}
                      >
                        {isUser ? (
                          <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                        ) : (
                          <div className="mentor-markdown max-w-none text-[#a3a9b8]">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>
                              {msg.content}
                            </ReactMarkdown>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {isTyping && (
                <div className="flex items-center gap-2 text-xs font-mono text-[#7a8296]">
                  <Spinner size="sm" />
                  <span>{agentStatus || 'Mentor thinking…'}</span>
                </div>
              )}

              {chatError && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5">
                  {chatError}
                </p>
              )}
            </div>

            <form
              onSubmit={handleSendChat}
              className="p-3.5 border-t border-white/[0.08] bg-[#0b0d14] flex items-end gap-2"
            >
              <textarea
                rows={2}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendChat(e);
                  }
                }}
                placeholder="Ask AI Mentor about this stage…"
                className="input-field text-xs py-2 flex-1 resize-none"
              />
              {isTyping ? (
                <button
                  type="button"
                  onClick={stopGenerating}
                  className="btn-secondary h-10 px-3 text-xs shrink-0"
                  aria-label="Stop generating"
                >
                  <Square className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!chatInput.trim()}
                  className="btn-primary h-10 px-3.5 text-xs shrink-0 disabled:opacity-40"
                  aria-label="Send message"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </form>
          </aside>
        </div>
      )}
    </div>
  );
}
