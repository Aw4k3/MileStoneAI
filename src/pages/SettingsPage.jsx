// src/pages/SettingsPage.jsx
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Settings as SettingsIcon,
  Bell,
  UserCircle,
  Download,
  Trash2,
  AlertTriangle,
  Check,
  Palette,
  Sun,
  Moon,
  GraduationCap,
  Target,
  Users,
  Smartphone,
  Cpu,
  BarChart3,
  Terminal,
  Copy,
} from 'lucide-react';
import Layout from '../components/common/Layout';
import Modal from '../components/common/Modal';
import Spinner from '../components/common/Spinner';
import McpServersPanel from '../components/settings/McpServersPanel';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { usePWA } from '../contexts/PWAContext';
import { useSettings } from '../hooks/useSettings';
import { useRoadmaps } from '../hooks/useRoadmaps';
import { useStats } from '../hooks/useStats';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { MENTOR_PERSONAS, PACING_OPTIONS } from '../lib/constants';
import { supabaseUrl } from '../lib/supabase';

const NOTIFICATION_EVENTS = [
  { key: 'milestone_completed', label: 'Milestone verified' },
  { key: 'blueprint_completed', label: 'Blueprint 100% completed' },
  { key: 'streak_milestones', label: '7-day & 30-day streak milestones' },
  { key: 'badges', label: 'Unlocked verified badges' },
];

const PERSONA_ICONS = {
  tutor: GraduationCap,
  coach: Target,
  peer: Users,
};

const ROUTING_MODES = [
  {
    value: 'auto',
    label: 'Auto (Complexity-aware)',
    hint: 'Lite for quick lookups, Flash/Pro for complex tasks',
  },
  {
    value: 'eco',
    label: 'Eco (Lite first)',
    hint: 'Prioritizes Flash-Lite models to minimize token budget',
  },
  {
    value: 'balanced',
    label: 'Balanced (Flash tier)',
    hint: 'Low-latency Flash routing with automatic Lite fallback',
  },
  {
    value: 'pro',
    label: 'Pro (Deep reasoning)',
    hint: 'Prioritizes Gemini Pro for dense synthesis & code review',
  },
];

export default function SettingsPage() {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const { isStandalone, canUseNativePrompt, canInstallOnDemand, platform, promptInstall } = usePWA();
  const { settings, loading, updateSettings, deleteAllUserData } = useSettings();
  const { roadmaps, milestonesMap } = useRoadmaps();
  const { stats } = useStats();
  const {
    isSupported: pushSupported,
    requiresIosInstall,
    permission: pushPermission,
    isSubscribed,
    busy: pushBusy,
    statusError: pushError,
    subscribe,
    unsubscribe,
  } = usePushNotifications();

  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedMcpKey, setCopiedMcpKey] = useState('');
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirmationInput, setDeleteConfirmationInput] = useState('');
  const [isWiping, setIsWiping] = useState(false);
  const [wipeError, setWipeError] = useState('');
  const [dataWiped, setDataWiped] = useState(false);

  const handleCopyMcpSnippet = (key, text) => {
    navigator.clipboard?.writeText(text)?.catch(() => {});
    setCopiedMcpKey(key);
    setTimeout(() => setCopiedMcpKey(''), 1800);
  };

  const mcpRemoteUrl = `${supabaseUrl || 'https://<project-ref>.supabase.co'}/functions/v1/mcp-server`;
  const mcpStdioConfig = JSON.stringify(
    {
      mcpServers: {
        'milestone-ai': {
          command: 'node',
          args: ['mcp/stdio.mjs'],
          cwd: '/path/to/MilestoneAI',
          env: {
            SUPABASE_URL: supabaseUrl || 'https://<project-ref>.supabase.co',
            MILESTONE_USER_JWT: '<YOUR_SUPABASE_ACCESS_TOKEN>',
          },
        },
      },
    },
    null,
    2
  );
  const mcpHttpConfig = JSON.stringify(
    {
      mcpServers: {
        'milestone-ai-remote': {
          url: mcpRemoteUrl,
          headers: {
            Authorization: 'Bearer <YOUR_SUPABASE_ACCESS_TOKEN>',
          },
        },
      },
    },
    null,
    2
  );

  const triggerSaveNotification = () => {
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleThemeChange = (newTheme) => {
    setTheme(newTheme);
    triggerSaveNotification();
  };

  const handlePersonaChange = async (persona) => {
    await updateSettings({ mentor_persona: persona });
    triggerSaveNotification();
  };

  const handleRoutingModeChange = async (routingMode) => {
    await updateSettings({
      routing_mode: routingMode,
      default_model: routingMode === 'pro' ? 'pro' : 'flash',
    });
    triggerSaveNotification();
  };

  const handleOptimizationToggle = async () => {
    await updateSettings({
      token_optimization_enabled: settings?.token_optimization_enabled === false,
    });
    triggerSaveNotification();
  };

  const handleNotificationToggle = async () => {
    if (settings?.push_enabled && isSubscribed) {
      await unsubscribe();
      await updateSettings({ push_enabled: false });
      triggerSaveNotification();
      return;
    }

    if (settings?.push_enabled && !isSubscribed) {
      const res = await subscribe();
      if (!res.ok) {
        await updateSettings({ push_enabled: false });
        return;
      }
      await updateSettings({ push_enabled: true });
      triggerSaveNotification();
      return;
    }

    const res = await subscribe();
    if (res.ok) {
      await updateSettings({ push_enabled: true });
      triggerSaveNotification();
    }
  };

  const handlePreferenceToggle = async (prefKey) => {
    const currentPrefs = settings?.notification_preferences || {};
    const nextPrefs = {
      ...currentPrefs,
      [prefKey]: currentPrefs[prefKey] === false,
    };
    await updateSettings({ notification_preferences: nextPrefs });
    triggerSaveNotification();
  };

  const handlePacingChange = async (pacing) => {
    await updateSettings({ notification_pacing: pacing });
    triggerSaveNotification();
  };

  const handleExportAllData = () => {
    const fullExport = {
      exported_at: new Date().toISOString(),
      user,
      settings,
      stats,
      roadmaps,
      milestones_by_roadmap: milestonesMap,
    };

    const blob = new Blob([JSON.stringify(fullExport, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `milestone-ai-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleConfirmWipe = async (e) => {
    e.preventDefault();
    if (deleteConfirmationInput !== 'DELETE' || isWiping) return;

    setWipeError('');
    setIsWiping(true);
    try {
      await deleteAllUserData();
      const savedTheme = localStorage.getItem('milestone_theme');
      localStorage.clear();
      if (savedTheme) {
        localStorage.setItem('milestone_theme', savedTheme);
      }
      setShowDeleteModal(false);
      setDataWiped(true);
      await logout();
      window.location.href = '/';
    } catch (err) {
      setWipeError(err?.message || 'Unable to erase cloud data right now. Please try again.');
    } finally {
      setIsWiping(false);
    }
  };

  if (loading) {
    return (
      <Layout>
        <div className="py-24 flex flex-col items-center justify-center space-y-3">
          <Spinner size="lg" />
          <p className="text-xs text-[#7a8296] font-mono">Loading user preferences…</p>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
          <div>
            <h1 className="text-2xl font-medium text-[#eef0f5] flex items-center gap-2.5 tracking-tight">
              <SettingsIcon className="w-5 h-5 text-[#7a8296]" strokeWidth={1.5} aria-hidden="true" />
              Settings
            </h1>
            <p className="text-xs sm:text-sm text-[#7a8296] mt-1">
              Visual theme, default mentor tone, notifications, and account data
            </p>
          </div>

          <AnimatePresence>
            {savedNotice && (
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[#4cc38a] text-xs font-mono flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                Saved
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {dataWiped && (
          <div
            className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs"
            role="alert"
            aria-live="polite"
          >
            All user records wiped. Redirecting to landing page…
          </div>
        )}

        {/* 1. Interface Theme */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
          <div className="flex items-center gap-3">
            <Palette className="w-4 h-4 text-[#7a8296] shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <div>
              <h2 className="text-sm font-medium text-[#eef0f5]">Interface theme</h2>
              <p className="text-xs text-[#7a8296]">
                Selected theme applies across all sessions
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Interface Theme">
            <button
              type="button"
              role="radio"
              aria-checked={theme === 'dark'}
              onClick={() => handleThemeChange('dark')}
              className={`p-4 rounded-lg border text-left transition-colors flex items-start justify-between gap-3 ${
                theme === 'dark'
                  ? 'active-step-surface text-[#eef0f5]'
                  : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.18]'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#1a1e28] border border-white/[0.08] flex items-center justify-center text-blue-400 shrink-0">
                  <Moon className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                </div>
                <div>
                  <p className="font-medium text-xs text-[#eef0f5]">Dark mode</p>
                  <p className="text-xs text-[#7a8296] mt-0.5 leading-relaxed">
                    Low-glare ink surfaces for extended reading and study sessions.
                  </p>
                </div>
              </div>
              <div
                className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                  theme === 'dark'
                    ? 'bg-blue-500 border-blue-500 text-white'
                    : 'border-white/[0.2] bg-[#11141c]'
                }`}
              >
                {theme === 'dark' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={theme === 'light'}
              onClick={() => handleThemeChange('light')}
              className={`p-4 rounded-lg border text-left transition-colors flex items-start justify-between gap-3 ${
                theme === 'light'
                  ? 'active-step-surface text-[#eef0f5]'
                  : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.18]'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#1a1e28] border border-white/[0.08] flex items-center justify-center text-amber-400 shrink-0">
                  <Sun className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                </div>
                <div>
                  <p className="font-medium text-xs text-[#eef0f5]">Light mode</p>
                  <p className="text-xs text-[#7a8296] mt-0.5 leading-relaxed">
                    High-contrast daylight paper surfaces for bright environments.
                  </p>
                </div>
              </div>
              <div
                className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                  theme === 'light'
                    ? 'bg-blue-500 border-blue-500 text-white'
                    : 'border-white/[0.2] bg-[#11141c]'
                }`}
              >
                {theme === 'light' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
              </div>
            </button>
          </div>
        </div>

        {/* 2. Default Mentor Persona */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
          <div className="flex items-center gap-3">
            <UserCircle className="w-4 h-4 text-[#7a8296] shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <div>
              <h2 className="text-sm font-medium text-[#eef0f5]">Default mentor persona</h2>
              <p className="text-xs text-[#7a8296]">
                Default feedback style inside blueprint mentor chats
              </p>
            </div>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-3 gap-3"
            role="radiogroup"
            aria-label="Default Mentor Persona"
          >
            {MENTOR_PERSONAS.map((p) => {
              const isSelected = settings?.mentor_persona === p.value;
              const Icon = PERSONA_ICONS[p.value] || UserCircle;
              return (
                <button
                  key={p.value}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handlePersonaChange(p.value)}
                  className={`p-3.5 rounded-lg border text-left transition-colors flex items-center gap-3 ${
                    isSelected
                      ? 'active-step-surface text-[#eef0f5]'
                      : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="w-8 h-8 rounded-lg bg-[#1a1e28] border border-white/[0.08] flex items-center justify-center text-[#a3a9b8] shrink-0">
                    <Icon className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-xs text-[#eef0f5] truncate">{p.label}</p>
                    <p className="text-[11px] text-[#7a8296] font-mono truncate">{p.hint}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2b. AI Model Routing & Token Optimization */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Cpu className="w-4 h-4 text-[#7a8296] shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <div>
                <h2 className="text-sm font-medium text-[#eef0f5]">
                  Model routing &amp; token optimization
                </h2>
                <p className="text-xs text-[#7a8296]">
                  Configure complexity-based free-tier routing and sliding-window context trimming
                </p>
              </div>
            </div>
            <Link to="/analytics" className="btn-secondary text-xs h-8 px-3 self-start sm:self-auto shrink-0">
              <BarChart3 className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              Token analytics
            </Link>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3"
            role="radiogroup"
            aria-label="Model Routing Strategy"
          >
            {ROUTING_MODES.map((mode) => {
              const active = (settings?.routing_mode || 'auto') === mode.value;
              return (
                <button
                  key={mode.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleRoutingModeChange(mode.value)}
                  className={`p-3.5 rounded-lg border text-left transition-colors ${
                    active
                      ? 'active-step-surface text-[#eef0f5]'
                      : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296] hover:text-[#eef0f5] hover:border-white/[0.18]'
                  }`}
                >
                  <p className="font-medium text-xs text-[#eef0f5]">{mode.label}</p>
                  <p className="text-[11px] text-[#7a8296] mt-0.5 leading-relaxed">{mode.hint}</p>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#eef0f5]">
                Context compression &amp; rolling memory
              </p>
              <p className="text-xs text-[#7a8296] mt-0.5">
                Deduplicates retries, preserves technical constraints, and trims verbose prefixes
              </p>
            </div>
            <button
              type="button"
              onClick={handleOptimizationToggle}
              className={`w-11 h-6 flex items-center rounded-full p-1 cursor-pointer transition-colors shrink-0 ${
                settings?.token_optimization_enabled !== false
                  ? 'bg-blue-500'
                  : 'bg-[#1a1e28] border border-white/[0.12]'
              }`}
              aria-label="Toggle context optimization"
              aria-pressed={settings?.token_optimization_enabled !== false}
            >
              <div
                className={`bg-white w-4 h-4 rounded-full shadow-sm transform transition-transform ${
                  settings?.token_optimization_enabled !== false ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        {/* 3. Notifications & App Installation */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
          <div className="flex items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Bell className="w-4 h-4 text-[#7a8296] shrink-0 mt-0.5 sm:mt-0" strokeWidth={1.5} aria-hidden="true" />
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-medium text-[#eef0f5]">Milestone push notifications</h2>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                      settings?.push_enabled && isSubscribed
                        ? 'bg-emerald-500/10 border-emerald-500/25 text-[#4cc38a]'
                        : pushPermission === 'denied'
                        ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                        : 'bg-[#1a1e28] border-white/[0.08] text-[#7a8296]'
                    }`}
                  >
                    {settings?.push_enabled && isSubscribed
                      ? 'Device active'
                      : requiresIosInstall
                      ? 'Home Screen install required'
                      : pushPermission === 'denied'
                      ? 'Blocked in browser'
                      : !pushSupported
                      ? 'Browser unsupported'
                      : 'Off on this device'}
                  </span>
                </div>
                <p className="text-xs text-[#7a8296]">
                  Receive alerts when you verify milestones, unlock badges, hit streak targets, or complete blueprints.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={pushBusy}
              onClick={handleNotificationToggle}
              className={`w-11 h-6 flex items-center rounded-full p-1 cursor-pointer transition-colors shrink-0 disabled:opacity-50 ${
                settings?.push_enabled && isSubscribed
                  ? 'bg-blue-500'
                  : 'bg-[#1a1e28] border border-white/[0.12]'
              }`}
              aria-label="Toggle push notifications"
            >
              <div
                className={`bg-white w-4 h-4 rounded-full shadow-sm transform transition-transform ${
                  settings?.push_enabled && isSubscribed ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {pushError && (
            <div
              className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-200 text-xs leading-relaxed"
              role="alert"
            >
              {pushError}
            </div>
          )}

          {settings?.push_enabled && (
            <div className="pt-4 border-t border-white/[0.08] space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-mono text-[#7a8296] block">
                  Milestone triggers
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {NOTIFICATION_EVENTS.map((ev) => {
                    const enabled = settings?.notification_preferences?.[ev.key] !== false;
                    return (
                      <button
                        key={ev.key}
                        type="button"
                        onClick={() => handlePreferenceToggle(ev.key)}
                        className={`h-9 px-3 rounded-lg border text-xs flex items-center justify-between gap-2 transition-colors ${
                          enabled
                            ? 'active-step-surface text-[#eef0f5] font-medium'
                            : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296]'
                        }`}
                      >
                        <span className="truncate">{ev.label}</span>
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                            enabled
                              ? 'bg-blue-500 border-blue-500 text-white'
                              : 'border-white/[0.2] bg-transparent'
                          }`}
                        >
                          {enabled && <Check className="w-2.5 h-2.5" strokeWidth={2.5} aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="text-xs font-mono text-[#7a8296] block">
                  Notification cadence
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PACING_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handlePacingChange(opt.value)}
                      className={`h-9 px-3 rounded-lg border text-xs transition-colors ${
                        settings?.notification_pacing === opt.value
                          ? 'active-step-surface text-[#eef0f5] font-medium'
                          : 'bg-[#0b0d14] border-white/[0.08] text-[#7a8296] hover:text-[#eef0f5]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 3b. Install PWA App */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Smartphone className="w-4 h-4 text-[#7a8296] shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <div>
                <h2 className="text-sm font-medium text-[#eef0f5]">Install home screen app</h2>
                <p className="text-xs text-[#7a8296]">
                  {isStandalone
                    ? 'Running in installed standalone app mode on this device.'
                    : platform.isIos
                    ? 'Add Milestone AI to your iPhone or iPad Home Screen for standalone mode and push alerts.'
                    : 'Install Milestone AI locally for standalone launch without browser toolbars.'}
                </p>
              </div>
            </div>
            {isStandalone ? (
              <span className="text-xs font-mono text-[#4cc38a] px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 shrink-0 self-start sm:self-auto">
                Installed
              </span>
            ) : canInstallOnDemand || canUseNativePrompt ? (
              <button
                type="button"
                onClick={promptInstall}
                className="btn-secondary text-xs h-9 px-3.5 shrink-0 self-start sm:self-auto"
              >
                <Download className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                {canUseNativePrompt ? 'Install app' : 'How to install'}
              </button>
            ) : (
              <span className="text-xs font-mono text-[#7a8296] shrink-0 self-start sm:self-auto">
                Browser menu -&gt; Install
              </span>
            )}
          </div>
        </div>

        {/* 4. Data Export */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Download className="w-4 h-4 text-[#7a8296] shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <div>
                <h2 className="text-sm font-medium text-[#eef0f5]">Data portability</h2>
                <p className="text-xs text-[#7a8296]">
                  Download blueprints, milestones, progress metrics, and settings as JSON
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleExportAllData}
              className="btn-secondary text-xs h-9 px-3.5 shrink-0 self-start sm:self-auto"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              Export JSON backup
            </button>
          </div>
        </div>

        {/* 4b. MCP Server & External Client Connectivity */}
        <div className="p-5 sm:p-6 rounded-xl bg-[#11141c] border border-white/[0.08] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Terminal className="w-4 h-4 text-[#7a8296] shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <div>
                <h2 className="text-sm font-medium text-[#eef0f5]">
                  MCP server &amp; external clients
                </h2>
                <p className="text-xs text-[#7a8296]">
                  Connect desktop IDEs or agents via official `@modelcontextprotocol/sdk` (9 tools · 7 resources · 4 prompts)
                </p>
              </div>
            </div>
            <Link to="/docs" className="btn-secondary text-xs h-8 px-3 self-start sm:self-auto shrink-0">
              View MCP spec
            </Link>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#eef0f5] font-mono">
                  Streamable HTTP (Remote)
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyMcpSnippet('http', mcpHttpConfig)}
                  className="text-[11px] font-mono text-blue-400 hover:text-blue-300 flex items-center gap-1"
                >
                  {copiedMcpKey === 'http' ? (
                    <>
                      <Check className="w-3 h-3" strokeWidth={1.5} /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" strokeWidth={1.5} /> Copy JSON
                    </>
                  )}
                </button>
              </div>
              <pre className="text-[11px] font-mono text-[#a3a9b8] overflow-x-auto leading-relaxed">
                {mcpHttpConfig}
              </pre>
            </div>

            <div className="p-3.5 rounded-lg bg-[#0b0d14] border border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#eef0f5] font-mono">
                  Local stdio CLI (npm run mcp:stdio)
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyMcpSnippet('stdio', mcpStdioConfig)}
                  className="text-[11px] font-mono text-blue-400 hover:text-blue-300 flex items-center gap-1"
                >
                  {copiedMcpKey === 'stdio' ? (
                    <>
                      <Check className="w-3 h-3" strokeWidth={1.5} /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" strokeWidth={1.5} /> Copy JSON
                    </>
                  )}
                </button>
              </div>
              <pre className="text-[11px] font-mono text-[#a3a9b8] overflow-x-auto leading-relaxed">
                {mcpStdioConfig}
              </pre>
            </div>
          </div>

          <p className="text-[11px] text-[#7a8296] leading-relaxed">
            Every tool &amp; resource validates input schemas via Zod and isolates tenant records using Supabase JWT + Postgres RLS. Server API keys are never returned to MCP clients.
          </p>
        </div>

        {/* 4c. External MCP Servers (Agent Client) */}
        <McpServersPanel />

        {/* 5. Danger Zone */}
        <div className="p-5 sm:p-6 rounded-xl bg-rose-950/10 border border-rose-500/20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Trash2 className="w-4 h-4 text-[#e5484d] shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <div>
                <h2 className="text-sm font-medium text-rose-200">Erase all account data</h2>
                <p className="text-xs text-[#7a8296]">
                  Permanently remove all blueprints, milestones, mentor logs, and earned XP
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowDeleteModal(true)}
              className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium text-xs transition-colors shrink-0 self-start sm:self-auto"
            >
              Erase data
            </button>
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        title="Confirm data destruction"
      >
        <form onSubmit={handleConfirmWipe} className="space-y-4">
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-200 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#e5484d] mt-0.5" strokeWidth={1.5} aria-hidden="true" />
            <span>
              This action cannot be undone. All milestones, chat histories, and progress will be
              erased permanently.
            </span>
          </div>

          {wipeError && (
            <div
              className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs"
              role="alert"
            >
              {wipeError}
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="confirm-delete-input" className="text-xs text-[#a3a9b8] block">
              Type <strong className="text-[#e5484d] font-mono">DELETE</strong> to authorize data wipe
            </label>
            <input
              id="confirm-delete-input"
              name="confirmDelete"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={deleteConfirmationInput}
              onChange={(e) => setDeleteConfirmationInput(e.target.value)}
              placeholder="DELETE"
              className="input-field text-xs font-mono h-10"
              autoFocus
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowDeleteModal(false)}
              className="btn-secondary text-xs h-9 px-4"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={deleteConfirmationInput !== 'DELETE' || isWiping}
              className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-medium text-xs transition-colors"
            >
              {isWiping ? 'Erasing…' : 'Confirm erase'}
            </button>
          </div>
        </form>
      </Modal>
    </Layout>
  );
}
