// src/hooks/useBlueprintStudio.js
// Manages creator blueprints and dynamic ordered milestones under Supabase RLS + local offline fallback.

import { useState, useEffect, useCallback } from 'react';
import { generateStudioSlug } from '../../supabase/functions/_shared/services/studioWorkflows.ts';
import { useAuth } from '../contexts/AuthContext';
import { generateUUID, sanitizeExternalUrl } from '../lib/gemini';
import { SHOWCASE_STUDIO_BLUEPRINTS } from '../lib/mockData';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getLocalStudioKey(userId) {
  return `milestone_ai_${userId || 'guest'}_studio_blueprints`;
}

export function loadLocalStudioStore(userId) {
  try {
    const raw = localStorage.getItem(getLocalStudioKey(userId));
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      return {
        blueprints: Array.isArray(parsed.blueprints) ? parsed.blueprints : [],
        milestonesByBlueprint:
          parsed.milestonesByBlueprint && typeof parsed.milestonesByBlueprint === 'object'
            ? parsed.milestonesByBlueprint
            : {},
      };
    }
  } catch {
    // non-fatal
  }
  return { blueprints: [], milestonesByBlueprint: {} };
}

export function saveLocalStudioStore(userId, store) {
  try {
    localStorage.setItem(getLocalStudioKey(userId), JSON.stringify(store));
  } catch {
    // non-fatal
  }
}

export function findLocalPublishedBlueprintBySlug(slug) {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug || typeof localStorage === 'undefined') return null;
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.endsWith('_studio_blueprints')) continue;
      const parsed = JSON.parse(localStorage.getItem(key) || '{}');
      const list = Array.isArray(parsed.blueprints) ? parsed.blueprints : [];
      const bp = list.find(
        (b) => b.public_slug === cleanSlug && b.status === 'published' && b.is_public
      );
      if (bp) {
        const ms = Array.isArray(parsed.milestonesByBlueprint?.[bp.id])
          ? parsed.milestonesByBlueprint[bp.id]
          : [];
        return {
          blueprint: {
            ...bp,
            creator_name: bp.creator_name || 'Milestone Creator',
          },
          milestones: [...ms].sort((a, b) => (a.order_index || 0) - (b.order_index || 0)),
        };
      }
    }
  } catch {
    // non-fatal
  }

  const showcaseHit = SHOWCASE_STUDIO_BLUEPRINTS.find(
    (entry) => entry.blueprint.public_slug === cleanSlug
  );
  if (showcaseHit) {
    return {
      blueprint: { ...showcaseHit.blueprint },
      milestones: showcaseHit.milestones.map((m) => ({ ...m })),
    };
  }

  return null;
}

function normalizeResourcesList(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => {
      const url = sanitizeExternalUrl(r?.url);
      if (!url) return null;
      return {
        id: r?.id || `res_${generateUUID().slice(0, 8)}`,
        title: String(r?.title || 'Learning Resource').trim(),
        url,
        type: String(r?.type || 'article'),
        description: String(r?.description || '').trim(),
        verified: Boolean(r?.verified),
      };
    })
    .filter(Boolean);
}

function normalizeMilestoneForSave(raw, blueprintId, idx) {
  const cleanId = raw?.id && UUID_RE.test(String(raw.id)) ? String(raw.id) : generateUUID();
  return {
    id: cleanId,
    blueprint_id: blueprintId,
    order_index: idx,
    title: String(raw?.title || `Milestone ${idx + 1}`).trim().slice(0, 220),
    description: String(raw?.description || '').trim(),
    estimated_effort: String(raw?.estimated_effort || `Stage ${idx + 1}`).trim().slice(0, 60),
    learning_objectives: Array.isArray(raw?.learning_objectives)
      ? raw.learning_objectives.map((x) => String(x).trim()).filter(Boolean)
      : [],
    key_topics: Array.isArray(raw?.key_topics)
      ? raw.key_topics.map((x) => String(x).trim()).filter(Boolean)
      : [],
    study_notes: String(raw?.study_notes || '').trim(),
    resources: normalizeResourcesList(raw?.resources),
    activities: Array.isArray(raw?.activities)
      ? raw.activities.map((x) => String(x).trim()).filter(Boolean)
      : [],
    additional_instructions: String(raw?.additional_instructions || '').trim(),
  };
}

export function useBlueprintStudio() {
  const { user } = useAuth();
  const [blueprints, setBlueprints] = useState([]);
  const [milestoneCounts, setMilestoneCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const refreshBlueprints = useCallback(async () => {
    setLoading(true);
    const localStore = loadLocalStudioStore(user?.id);

    if (!isSupabaseConfigured || !user) {
      const counts = {};
      localStore.blueprints.forEach((b) => {
        counts[b.id] = (localStore.milestonesByBlueprint[b.id] || []).length;
      });
      setBlueprints(localStore.blueprints);
      setMilestoneCounts(counts);
      setLoading(false);
      return;
    }

    try {
      const { data: bps, error } = await supabase
        .from('studio_blueprints')
        .select('*')
        .eq('creator_id', user.id)
        .order('updated_at', { ascending: false });

      if (error) throw error;

      const list = Array.isArray(bps) ? bps : [];
      const ids = list.map((b) => b.id);
      const counts = {};
      ids.forEach((id) => {
        counts[id] = 0;
      });

      if (ids.length > 0) {
        const { data: msRows } = await supabase
          .from('studio_milestones')
          .select('id, blueprint_id')
          .in('blueprint_id', ids);
        (msRows || []).forEach((m) => {
          counts[m.blueprint_id] = (counts[m.blueprint_id] || 0) + 1;
        });
      }

      setBlueprints(list);
      setMilestoneCounts(counts);
    } catch (err) {
      console.warn('Studio list load notice (using local fallback):', err.message);
      const counts = {};
      localStore.blueprints.forEach((b) => {
        counts[b.id] = (localStore.milestonesByBlueprint[b.id] || []).length;
      });
      setBlueprints(localStore.blueprints);
      setMilestoneCounts(counts);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    refreshBlueprints();
  }, [refreshBlueprints]);

  const getBlueprintDetail = useCallback(
    async (blueprintId) => {
      if (!blueprintId) return null;

      if (isSupabaseConfigured && user && UUID_RE.test(blueprintId)) {
        const [{ data: bp, error: bpErr }, { data: msRows, error: msErr }] = await Promise.all([
          supabase
            .from('studio_blueprints')
            .select('*')
            .eq('id', blueprintId)
            .eq('creator_id', user.id)
            .maybeSingle(),
          supabase
            .from('studio_milestones')
            .select('*')
            .eq('blueprint_id', blueprintId)
            .order('order_index', { ascending: true }),
        ]);

        if (!bpErr && bp) {
          return {
            blueprint: bp,
            milestones: !msErr && Array.isArray(msRows) ? msRows : [],
          };
        }
      }

      const store = loadLocalStudioStore(user?.id);
      const bp = store.blueprints.find((b) => b.id === blueprintId);
      if (!bp) return null;
      return {
        blueprint: bp,
        milestones: [...(store.milestonesByBlueprint[blueprintId] || [])].sort(
          (a, b) => (a.order_index || 0) - (b.order_index || 0)
        ),
      };
    },
    [user]
  );

  const saveBlueprint = useCallback(
    async ({ blueprintId = null, blueprint, milestones = [] }) => {
      if (!user) {
        throw new Error('Authentication required to create or edit blueprints in Blueprint Studio.');
      }
      setSaving(true);
      try {
        const nowIso = new Date().toISOString();
        const store = loadLocalStudioStore(user?.id);
        const existingLocal = blueprintId
          ? store.blueprints.find((b) => b.id === blueprintId)
          : null;

        let targetId = blueprintId && UUID_RE.test(blueprintId) ? blueprintId : generateUUID();
        let existingRemote = null;

        if (isSupabaseConfigured && user && blueprintId && UUID_RE.test(blueprintId)) {
          const { data } = await supabase
            .from('studio_blueprints')
            .select('*')
            .eq('id', blueprintId)
            .eq('creator_id', user.id)
            .maybeSingle();
          existingRemote = data || null;
        }

        const existing = existingRemote || existingLocal;
        // Stable slug once created so editing never breaks already-shared URLs or QR codes
        const stableSlug = existing?.public_slug || generateStudioSlug(blueprint.title);
        const nextStatus = blueprint.status === 'published' ? 'published' : 'draft';
        const nextPublic = nextStatus === 'published';

        const blueprintRow = {
          id: targetId,
          creator_id: user?.id || 'guest_creator',
          creator_name: user?.display_name || 'Milestone Creator',
          public_slug: stableSlug,
          title: String(blueprint.title || 'Untitled Blueprint').trim().slice(0, 180),
          description: String(blueprint.description || '').trim(),
          duration_label: String(blueprint.duration_label || '4 weeks').trim().slice(0, 60),
          estimated_months: Math.max(1, Math.min(60, Math.round(Number(blueprint.estimated_months) || 1))),
          difficulty: ['beginner', 'intermediate', 'advanced'].includes(blueprint.difficulty)
            ? blueprint.difficulty
            : 'intermediate',
          pacing: blueprint.pacing || 'weekly',
          key_outcomes: Array.isArray(blueprint.key_outcomes)
            ? blueprint.key_outcomes.map((x) => String(x).trim()).filter(Boolean)
            : [],
          status: nextStatus,
          is_public: nextPublic,
          published_at: nextPublic ? existing?.published_at || nowIso : existing?.published_at || null,
          ai_generated: Boolean(blueprint.ai_generated ?? existing?.ai_generated),
          ai_model: String(blueprint.ai_model ?? existing?.ai_model ?? ''),
          created_at: existing?.created_at || nowIso,
          updated_at: nowIso,
        };

        const normalizedMilestones = (milestones || []).map((m, idx) =>
          normalizeMilestoneForSave(m, targetId, idx)
        );

        // Save local cache mirror
        const nextBlueprints = [
          blueprintRow,
          ...store.blueprints.filter((b) => b.id !== targetId),
        ];
        saveLocalStudioStore(user?.id, {
          blueprints: nextBlueprints,
          milestonesByBlueprint: {
            ...store.milestonesByBlueprint,
            [targetId]: normalizedMilestones,
          },
        });

        if (isSupabaseConfigured && user) {
          const { data: profileCheck } = await supabase
            .from('profiles')
            .select('id')
            .eq('id', user.id)
            .maybeSingle();

          if (!profileCheck) {
            await supabase.from('profiles').upsert(
              {
                id: user.id,
                email: user.email || '',
                display_name: user.display_name || user.email?.split('@')[0] || 'Creator',
              },
              { onConflict: 'id' }
            );
          }

          const dbPayload = { ...blueprintRow };
          delete dbPayload.creator_name;

          const { error: bpErr } = await supabase
            .from('studio_blueprints')
            .upsert(dbPayload, { onConflict: 'id' });
          if (bpErr) {
            if (bpErr.code === 'PGRST205' || /studio_blueprints/i.test(bpErr.message || '')) {
              throw new Error(
                'Database migration pending: apply supabase/migrations/20261212000000_blueprint_studio.sql in Supabase SQL Editor to publish Blueprint Studio curriculums publicly.'
              );
            }
            throw bpErr;
          }

          // Diff milestone IDs so unchanged/edited milestone UUIDs remain stable for learners
          const { data: existingMsRows } = await supabase
            .from('studio_milestones')
            .select('id')
            .eq('blueprint_id', targetId);

          const nextIds = new Set(normalizedMilestones.map((m) => m.id));
          const removedIds = (existingMsRows || [])
            .map((r) => r.id)
            .filter((id) => !nextIds.has(id));

          if (removedIds.length > 0) {
            await supabase
              .from('studio_milestones')
              .delete()
              .in('id', removedIds)
              .eq('blueprint_id', targetId);
          }

          if (normalizedMilestones.length > 0) {
            const { error: msUpsertErr } = await supabase
              .from('studio_milestones')
              .upsert(normalizedMilestones, { onConflict: 'id' });
            if (msUpsertErr) throw msUpsertErr;
          }
        }

        await refreshBlueprints();
        return { blueprint: blueprintRow, milestones: normalizedMilestones };
      } finally {
        setSaving(false);
      }
    },
    [user, refreshBlueprints]
  );

  const setPublishState = useCallback(
    async (blueprintId, publish) => {
      if (!user) {
        throw new Error('Authentication required to publish or unpublish blueprints.');
      }
      const nextStatus = publish ? 'published' : 'draft';
      const nowIso = new Date().toISOString();

      const store = loadLocalStudioStore(user?.id);
      const updatedLocal = store.blueprints.map((b) =>
        b.id === blueprintId
          ? {
              ...b,
              status: nextStatus,
              is_public: publish,
              published_at: publish ? b.published_at || nowIso : b.published_at,
              updated_at: nowIso,
            }
          : b
      );
      saveLocalStudioStore(user?.id, { ...store, blueprints: updatedLocal });

      if (isSupabaseConfigured && user && UUID_RE.test(blueprintId)) {
        const { data: current } = await supabase
          .from('studio_blueprints')
          .select('published_at, public_slug')
          .eq('id', blueprintId)
          .eq('creator_id', user.id)
          .maybeSingle();

        const { data: updated, error } = await supabase
          .from('studio_blueprints')
          .update({
            status: nextStatus,
            is_public: publish,
            published_at: publish ? current?.published_at || nowIso : current?.published_at || null,
          })
          .eq('id', blueprintId)
          .eq('creator_id', user.id)
          .select('*')
          .single();

        if (error) throw error;
        await refreshBlueprints();
        return updated;
      }

      await refreshBlueprints();
      return updatedLocal.find((b) => b.id === blueprintId) || null;
    },
    [user, refreshBlueprints]
  );

  const deleteBlueprint = useCallback(
    async (blueprintId) => {
      if (!user) {
        throw new Error('Authentication required to delete blueprints.');
      }
      const store = loadLocalStudioStore(user?.id);
      const nextMap = { ...store.milestonesByBlueprint };
      delete nextMap[blueprintId];
      saveLocalStudioStore(user?.id, {
        blueprints: store.blueprints.filter((b) => b.id !== blueprintId),
        milestonesByBlueprint: nextMap,
      });

      if (isSupabaseConfigured && user && UUID_RE.test(blueprintId)) {
        const { error } = await supabase
          .from('studio_blueprints')
          .delete()
          .eq('id', blueprintId)
          .eq('creator_id', user.id);
        if (error) throw error;
      }

      setBlueprints((prev) => prev.filter((b) => b.id !== blueprintId));
    },
    [user]
  );

  return {
    blueprints,
    milestoneCounts,
    loading,
    saving,
    refreshBlueprints,
    getBlueprintDetail,
    saveBlueprint,
    setPublishState,
    deleteBlueprint,
  };
}
