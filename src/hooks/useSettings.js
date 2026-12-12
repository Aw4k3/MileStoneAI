// src/hooks/useSettings.js
import { useState, useEffect, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { MOCK_SETTINGS } from '../lib/mockData';
import { clearLocalTelemetry } from '../lib/tokenTelemetry';
import { clearLocalKnowledgeBase } from './useKnowledgeBase';

const DEFAULT_NOTIFICATION_PREFS = {
  milestone_completed: true,
  blueprint_completed: true,
  streak_milestones: true,
  badges: true,
};

const FALLBACK_SETTINGS = {
  ...MOCK_SETTINGS,
  routing_mode: 'auto',
  token_optimization_enabled: true,
  push_enabled: false,
  notification_preferences: DEFAULT_NOTIFICATION_PREFS,
};

export function useSettings() {
  const { user } = useAuth();
  const [settings, setSettings] = useState(FALLBACK_SETTINGS);
  const [loading, setLoading] = useState(true);

  const fetchSettings = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }

    if (!isSupabaseConfigured) {
      setSettings(FALLBACK_SETTINGS);
      setLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('user_settings')
        .select('*')
        .eq('user_id', user.id)
        .single();

      if (error && error.code !== 'PGRST116') throw error;

      if (data) {
        setSettings({
          ...data,
          notification_preferences: {
            ...DEFAULT_NOTIFICATION_PREFS,
            ...data.notification_preferences,
          },
        });
      }
    } catch (err) {
      console.warn('Error fetching settings:', err.message);
      setSettings(FALLBACK_SETTINGS);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  // Update Settings mutation
  const updateSettings = async (partialUpdates) => {
    setSettings((prev) => ({ ...prev, ...partialUpdates }));

    if (isSupabaseConfigured && user) {
      try {
        const { error } = await supabase
          .from('user_settings')
          .update(partialUpdates)
          .eq('user_id', user.id);

        if (error) throw error;
      } catch (err) {
        console.error('Failed to update settings in Supabase:', err);
      }
    }
  };

  // Delete or reset all user data cleanly under PostgreSQL RLS policies
  const deleteAllUserData = async () => {
    if (!isSupabaseConfigured || !user) return;

    const ops = await Promise.all([
      supabase.from('studio_blueprints').delete().eq('creator_id', user.id),
      supabase.from('agent_tool_executions').delete().eq('user_id', user.id),
      supabase.from('mcp_server_connections').delete().eq('user_id', user.id),
      supabase.from('chat_messages').delete().eq('user_id', user.id),
      supabase.from('conversation_memory').delete().eq('user_id', user.id),
      supabase.from('entity_chunk_mentions').delete().eq('user_id', user.id),
      supabase.from('knowledge_relationships').delete().eq('user_id', user.id),
      supabase.from('knowledge_entities').delete().eq('user_id', user.id),
      supabase.from('knowledge_documents').delete().eq('user_id', user.id),
      supabase.from('evaluation_runs').delete().eq('user_id', user.id),
      supabase.from('retrieval_events').delete().eq('user_id', user.id),
      supabase.from('token_usage_logs').delete().eq('user_id', user.id),
      supabase.from('roadmaps').delete().eq('user_id', user.id),
      supabase.from('push_subscriptions').delete().eq('user_id', user.id),
      supabase
        .from('user_stats')
        .update({
          total_xp: 0,
          current_streak: 0,
          longest_streak: 0,
          last_activity_date: null,
          badges: [],
        })
        .eq('user_id', user.id),
      supabase
        .from('user_settings')
        .update({
          default_model: 'flash',
          routing_mode: 'auto',
          token_optimization_enabled: true,
          notification_pacing: 'daily',
          push_enabled: false,
          mentor_persona: 'tutor',
          notification_preferences: DEFAULT_NOTIFICATION_PREFS,
        })
        .eq('user_id', user.id),
    ]);

    const blockingError = ops.find(
      (r) =>
        r?.error &&
        !String(r.error.message || '').includes('does not exist') &&
        r.error.code !== '42P01'
    )?.error;
    if (blockingError) {
      throw blockingError;
    }

    clearLocalTelemetry();
    clearLocalKnowledgeBase(user.id);
    setSettings(FALLBACK_SETTINGS);
  };

  return {
    settings,
    loading,
    updateSettings,
    deleteAllUserData,
    refetch: fetchSettings,
  };
}
