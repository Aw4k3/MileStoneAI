// src/hooks/usePublicBlueprint.js
// Loads public published blueprints without authentication, while managing
// independent per-learner enrollment copies for progress tracking, AI Mentor, and AI Rebalancing.

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { getPacingIntervalDays, normalizePacingKey } from '../lib/constants';
import { generateUUID } from '../lib/gemini';
import { rebalanceLearnerBlueprintWithAI } from '../lib/studioApi';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { findLocalPublishedBlueprintBySlug } from './useBlueprintStudio';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapStudioResourceToRoadmapResource(r, milestoneId, idx) {
  const validTypes = new Set(['course', 'book', 'video', 'docs', 'project']);
  const rawType = String(r?.type || 'docs').toLowerCase();
  const mappedType = validTypes.has(rawType)
    ? rawType
    : rawType === 'tutorial'
    ? 'course'
    : 'docs';
  return {
    id: generateUUID(),
    milestone_id: milestoneId,
    title: String(r?.title || 'Resource').slice(0, 160),
    description: String(r?.description || '').slice(0, 300),
    url: String(r?.url || 'https://developer.mozilla.org/'),
    type: mappedType,
    is_free: true,
    order_index: idx,
  };
}

function getLocalEnrollmentKey(userId, blueprintId) {
  return `milestone_ai_${userId}_studio_enroll_${blueprintId}`;
}

export function usePublicBlueprint(slug) {
  const { user } = useAuth();
  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'not_found' | 'error'
  const [blueprint, setBlueprint] = useState(null);
  const [masterMilestones, setMasterMilestones] = useState([]);

  // Independent learner copy (null until authenticated learner starts interacting or already enrolled)
  const [learnerRoadmap, setLearnerRoadmap] = useState(null);
  const [learnerMilestones, setLearnerMilestones] = useState([]);
  const [loadingEnrollment, setLoadingEnrollment] = useState(false);

  const loadMasterBlueprint = useCallback(async () => {
    const cleanSlug = String(slug || '').trim().toLowerCase();
    if (!cleanSlug) {
      setStatus('not_found');
      return;
    }
    setStatus('loading');

    if (isSupabaseConfigured) {
      try {
        const { data, error } = await supabase.rpc('get_public_blueprint', {
          p_slug: cleanSlug,
        });
        if (!error && data?.blueprint) {
          setBlueprint(data.blueprint);
          setMasterMilestones(Array.isArray(data.milestones) ? data.milestones : []);
          setStatus('ready');
          return;
        }
        // Only fall back to local store if local creator tested offline before deploying SQL
        const localHit = findLocalPublishedBlueprintBySlug(cleanSlug);
        if (localHit) {
          setBlueprint(localHit.blueprint);
          setMasterMilestones(localHit.milestones);
          setStatus('ready');
          return;
        }
        setBlueprint(null);
        setMasterMilestones([]);
        setStatus('not_found');
        return;
      } catch (err) {
        console.warn('Public blueprint RPC notice:', err.message);
      }
    }

    const localHit = findLocalPublishedBlueprintBySlug(cleanSlug);
    if (localHit) {
      setBlueprint(localHit.blueprint);
      setMasterMilestones(localHit.milestones);
      setStatus('ready');
    } else {
      setBlueprint(null);
      setMasterMilestones([]);
      setStatus('not_found');
    }
  }, [slug]);

  useEffect(() => {
    loadMasterBlueprint();
  }, [loadMasterBlueprint]);

  // Load or sync authenticated learner's existing private enrollment without modifying master
  const loadLearnerEnrollment = useCallback(async () => {
    if (!user || !blueprint?.id) {
      setLearnerRoadmap(null);
      setLearnerMilestones([]);
      return;
    }

    setLoadingEnrollment(true);
    try {
      if (isSupabaseConfigured) {
        const query = supabase.from('roadmaps').select('*').eq('user_id', user.id);
        const { data: existingRm, error } = UUID_RE.test(blueprint.id)
          ? await query.eq('source_blueprint_id', blueprint.id).maybeSingle()
          : await query.eq('source_blueprint_slug', blueprint.public_slug).maybeSingle();

        if (!error && existingRm) {
          const { data: msRows } = await supabase
            .from('milestones')
            .select('*, resources(*)')
            .eq('roadmap_id', existingRm.id)
            .order('order_index', { ascending: true });

          const currentList = Array.isArray(msRows) ? msRows : [];
          // Sync compatible master updates into learner copy while preserving is_completed & personal dates
          const bySourceId = new Map();
          currentList.forEach((m) => {
            if (m.source_studio_milestone_id) {
              bySourceId.set(m.source_studio_milestone_id, m);
            }
          });

          const newMasterMilestones = [];
          const intervalDays = getPacingIntervalDays(existingRm.pacing || blueprint.pacing);
          const nowMs = Date.now();

          masterMilestones.forEach((mm, idx) => {
            const matched =
              bySourceId.get(mm.id) ||
              (!UUID_RE.test(blueprint.id)
                ? currentList.find((m) => m.order_index === idx)
                : null);
            if (!matched) {
              const msId = generateUUID();
              newMasterMilestones.push({
                id: msId,
                roadmap_id: existingRm.id,
                source_studio_milestone_id: mm.id,
                order_index: idx,
                estimated_week_offset: idx + 1,
                title: mm.title,
                description: mm.description || '',
                estimated_effort: mm.estimated_effort || '',
                learning_objectives: mm.learning_objectives || [],
                key_topics: mm.key_topics || [],
                study_notes: mm.study_notes || '',
                practical_exercises: mm.activities || [],
                additional_instructions: mm.additional_instructions || '',
                is_completed: false,
                is_major: false,
                due_date: new Date(nowMs + (idx + 1) * intervalDays * 86_400_000)
                  .toISOString()
                  .slice(0, 10),
                xp_reward: 100,
                resources: (mm.resources || []).map((r, rIdx) =>
                  mapStudioResourceToRoadmapResource(r, msId, rIdx)
                ),
              });
            }
          });

          if (newMasterMilestones.length > 0) {
            const insertMs = newMasterMilestones.map(({ resources: _r, ...row }) => row);
            await supabase.from('milestones').insert(insertMs);
            const allNewRes = newMasterMilestones.flatMap((m) => m.resources);
            if (allNewRes.length > 0) {
              await supabase.from('resources').insert(allNewRes);
            }
            const { data: refreshed } = await supabase
              .from('milestones')
              .select('*, resources(*)')
              .eq('roadmap_id', existingRm.id)
              .order('order_index', { ascending: true });
            setLearnerRoadmap(existingRm);
            setLearnerMilestones(Array.isArray(refreshed) ? refreshed : currentList);
            return;
          }

          setLearnerRoadmap(existingRm);
          setLearnerMilestones(currentList);
          return;
        }
      }

      const localRaw = localStorage.getItem(getLocalEnrollmentKey(user.id, blueprint.id));
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        setLearnerRoadmap(parsed.roadmap || null);
        setLearnerMilestones(Array.isArray(parsed.milestones) ? parsed.milestones : []);
      } else {
        setLearnerRoadmap(null);
        setLearnerMilestones([]);
      }
    } catch (err) {
      console.warn('Enrollment load notice:', err.message);
    } finally {
      setLoadingEnrollment(false);
    }
  }, [user, blueprint, masterMilestones]);

  useEffect(() => {
    loadLearnerEnrollment();
  }, [loadLearnerEnrollment]);

  /**
   * Lazily clones a private learner roadmap copy owned exclusively by auth user
   * so progress, chat sessions, and AI rebalancing remain isolated from master & other learners.
   */
  const ensureLearnerEnrollment = useCallback(async () => {
    if (!user || !blueprint) return null;
    if (learnerRoadmap) {
      return { roadmap: learnerRoadmap, milestones: learnerMilestones };
    }

    const rmId = generateUUID();
    const nowMs = Date.now();
    const pacing = normalizePacingKey(blueprint.pacing);
    const intervalDays = getPacingIntervalDays(pacing);

    const isDbMaster = UUID_RE.test(blueprint.id || '');
    const roadmapRow = {
      id: rmId,
      user_id: user.id,
      source_blueprint_id: isDbMaster ? blueprint.id : null,
      source_blueprint_slug: blueprint.public_slug,
      title: blueprint.title,
      goal_summary: blueprint.description || '',
      difficulty: ['beginner', 'intermediate', 'advanced'].includes(blueprint.difficulty)
        ? blueprint.difficulty
        : 'intermediate',
      duration_months: Math.max(1, Math.min(24, Number(blueprint.estimated_months) || 1)),
      estimated_duration_weeks: Math.max(1, (Number(blueprint.estimated_months) || 1) * 4),
      pacing,
      key_outcomes: Array.isArray(blueprint.key_outcomes) ? blueprint.key_outcomes : [],
      gemini_model: 'flash',
      ai_model: 'studio-copy',
      status: 'active',
    };

    const msRows = masterMilestones.map((mm, idx) => {
      const msId = generateUUID();
      return {
        id: msId,
        roadmap_id: rmId,
        source_studio_milestone_id: isDbMaster && UUID_RE.test(mm.id || '') ? mm.id : null,
        order_index: idx,
        estimated_week_offset: idx + 1,
        title: mm.title,
        description: mm.description || '',
        estimated_effort: mm.estimated_effort || '',
        learning_objectives: mm.learning_objectives || [],
        key_topics: mm.key_topics || [],
        study_notes: mm.study_notes || '',
        practical_exercises: mm.activities || [],
        additional_instructions: mm.additional_instructions || '',
        is_completed: false,
        is_major: idx === masterMilestones.length - 1,
        due_date: new Date(nowMs + (idx + 1) * intervalDays * 86_400_000)
          .toISOString()
          .slice(0, 10),
        xp_reward: 100,
        resources: (mm.resources || []).map((r, rIdx) =>
          mapStudioResourceToRoadmapResource(r, msId, rIdx)
        ),
      };
    });

    if (isSupabaseConfigured) {
      await supabase.from('profiles').upsert(
        {
          id: user.id,
          email: user.email || '',
          display_name: user.display_name || user.email?.split('@')[0] || 'Learner',
        },
        { onConflict: 'id' }
      );

      const { error: rmErr } = await supabase.from('roadmaps').insert(roadmapRow);
      if (rmErr) throw rmErr;

      if (msRows.length > 0) {
        const cleanMs = msRows.map(({ resources: _r, ...row }) => row);
        const { error: msErr } = await supabase.from('milestones').insert(cleanMs);
        if (msErr) throw msErr;

        const allResources = msRows.flatMap((m) => m.resources);
        if (allResources.length > 0) {
          await supabase.from('resources').insert(allResources);
        }
      }
    }

    try {
      localStorage.setItem(
        getLocalEnrollmentKey(user.id, blueprint.id),
        JSON.stringify({ roadmap: roadmapRow, milestones: msRows })
      );
    } catch {
      // non-fatal
    }

    setLearnerRoadmap(roadmapRow);
    setLearnerMilestones(msRows);
    return { roadmap: roadmapRow, milestones: msRows };
  }, [user, blueprint, masterMilestones, learnerRoadmap, learnerMilestones]);

  const toggleLearnerMilestone = useCallback(
    async (masterMilestoneId) => {
      if (!user) return null;
      const enrolled = await ensureLearnerEnrollment();
      if (!enrolled) return null;

      const masterIdx = masterMilestones.findIndex((mm) => mm.id === masterMilestoneId);
      const target = enrolled.milestones.find(
        (m) =>
          m.source_studio_milestone_id === masterMilestoneId ||
          m.id === masterMilestoneId ||
          (masterIdx >= 0 && !m.source_studio_milestone_id && m.order_index === masterIdx)
      );
      if (!target) return null;

      const nextCompleted = !target.is_completed;
      const nowIso = nextCompleted ? new Date().toISOString() : null;

      const nextList = enrolled.milestones.map((m) =>
        m.id === target.id ? { ...m, is_completed: nextCompleted, completed_at: nowIso } : m
      );
      setLearnerMilestones(nextList);

      const allDone = nextList.length > 0 && nextList.every((m) => m.is_completed);
      const nextRm = { ...enrolled.roadmap, status: allDone ? 'completed' : 'active' };
      setLearnerRoadmap(nextRm);

      try {
        localStorage.setItem(
          getLocalEnrollmentKey(user.id, blueprint.id),
          JSON.stringify({ roadmap: nextRm, milestones: nextList })
        );
      } catch {
        // non-fatal
      }

      if (isSupabaseConfigured) {
        await Promise.all([
          supabase
            .from('milestones')
            .update({ is_completed: nextCompleted, completed_at: nowIso })
            .eq('id', target.id)
            .eq('roadmap_id', enrolled.roadmap.id),
          supabase
            .from('roadmaps')
            .update({ status: nextRm.status })
            .eq('id', enrolled.roadmap.id)
            .eq('user_id', user.id),
        ]);
      }

      return { completed: nextCompleted, milestone: target, allDone };
    },
    [user, blueprint, ensureLearnerEnrollment]
  );

  const runPersonalAiRebalance = useCallback(
    async ({ hoursPerWeek, strugglingTopics, learnerGoal }) => {
      if (!user || !blueprint) return null;
      const enrolled = await ensureLearnerEnrollment();
      if (!enrolled) return null;

      const completed = enrolled.milestones.filter((m) => m.is_completed);
      const remaining = enrolled.milestones.filter((m) => !m.is_completed);

      const result = await rebalanceLearnerBlueprintWithAI({
        blueprintTitle: blueprint.title,
        currentPacing: enrolled.roadmap.pacing,
        hoursPerWeek,
        strugglingTopics,
        learnerGoal,
        completedMilestones: completed.map((m) => ({ title: m.title })),
        remainingMilestones: remaining.map((m) => ({
          id: m.id,
          order_index: m.order_index,
          title: m.title,
          estimated_week_offset: m.estimated_week_offset,
        })),
      });

      const byId = new Map();
      (result.adjusted_milestones || []).forEach((adj) => {
        byId.set(String(adj.id), adj);
      });

      const nextList = enrolled.milestones.map((m) => {
        if (m.is_completed) return m;
        const adj = byId.get(m.id);
        if (!adj) return m;
        const focusNote = adj.focus_note ? `\n\nPersonalized AI Pacing Note: ${adj.focus_note}` : '';
        return {
          ...m,
          due_date: adj.due_date || m.due_date,
          estimated_week_offset: adj.estimated_week_offset || m.estimated_week_offset,
          additional_instructions: adj.focus_note
            ? `${m.additional_instructions || ''}${focusNote}`.trim()
            : m.additional_instructions,
        };
      });

      const nextRm = {
        ...enrolled.roadmap,
        pacing: result.recommended_pacing || enrolled.roadmap.pacing,
      };
      setLearnerRoadmap(nextRm);
      setLearnerMilestones(nextList);

      try {
        localStorage.setItem(
          getLocalEnrollmentKey(user.id, blueprint.id),
          JSON.stringify({ roadmap: nextRm, milestones: nextList })
        );
      } catch {
        // non-fatal
      }

      if (isSupabaseConfigured) {
        await supabase
          .from('roadmaps')
          .update({ pacing: nextRm.pacing })
          .eq('id', enrolled.roadmap.id)
          .eq('user_id', user.id);

        await Promise.all(
          nextList
            .filter((m) => !m.is_completed)
            .map((m) =>
              supabase
                .from('milestones')
                .update({
                  due_date: m.due_date,
                  estimated_week_offset: m.estimated_week_offset,
                  additional_instructions: m.additional_instructions,
                })
                .eq('id', m.id)
                .eq('roadmap_id', enrolled.roadmap.id)
            )
        );
      }

      return result;
    },
    [user, blueprint, ensureLearnerEnrollment]
  );

  // Merge live master content with learner's independent progress & personalized dates cleanly
  const mergedMilestones = masterMilestones.map((mm, idx) => {
    const personal = learnerMilestones.find(
      (lm) =>
        lm.source_studio_milestone_id === mm.id ||
        (!lm.source_studio_milestone_id && lm.order_index === idx)
    );
    return {
      ...mm,
      order_index: idx,
      // Keep live creator content primary for materials, overlay personal completion/schedule
      learnerMilestoneId: personal?.id || null,
      is_completed: Boolean(personal?.is_completed),
      completed_at: personal?.completed_at || null,
      due_date: personal?.due_date || null,
      personal_note: personal?.additional_instructions || '',
    };
  });

  return {
    status,
    blueprint,
    masterMilestones,
    mergedMilestones,
    learnerRoadmap,
    learnerMilestones,
    loadingEnrollment,
    refreshPublicBlueprint: loadMasterBlueprint,
    ensureLearnerEnrollment,
    toggleLearnerMilestone,
    runPersonalAiRebalance,
  };
}
