// src/hooks/usePublicBlueprint.js
// Loads published Blueprint Studio curriculums publicly without authentication,
// while handling authenticated explicit "Add to My Curriculum" imports into the
// user's independent Curriculum Overview (`roadmaps` + `milestones` + `deliverables` + `resources`).

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  buildImportedCurriculumPayload,
  loadUserCurriculumLocal,
  matchImportedBlueprint,
  rebalanceLearnerBlueprintWithAI,
  saveUserCurriculumLocal,
} from '../lib/studioApi';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { findLocalPublishedBlueprintBySlug } from './useBlueprintStudio';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export { loadUserCurriculumLocal, matchImportedBlueprint, saveUserCurriculumLocal };

export function usePublicBlueprint(slug) {
  const { user } = useAuth();
  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'not_found'
  const [blueprint, setBlueprint] = useState(null);
  const [masterMilestones, setMasterMilestones] = useState([]);

  // Learner's independent copy inside Curriculum Overview (null until explicitly added)
  const [learnerRoadmap, setLearnerRoadmap] = useState(null);
  const [learnerMilestones, setLearnerMilestones] = useState([]);
  const [loadingEnrollment, setLoadingEnrollment] = useState(false);
  const [importing, setImporting] = useState(false);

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

  // Passive lookup: detect whether signed-in user ALREADY added this blueprint to Curriculum Overview.
  // Never auto-inserts without explicit user confirmation.
  const loadLearnerEnrollment = useCallback(async () => {
    if (!user || !blueprint?.id) {
      setLearnerRoadmap(null);
      setLearnerMilestones([]);
      setLoadingEnrollment(false);
      return;
    }

    setLoadingEnrollment(true);
    try {
      const localStore = loadUserCurriculumLocal(user.id);
      const localMatch = matchImportedBlueprint(localStore.roadmaps, blueprint);

      if (isSupabaseConfigured) {
        try {
          let query = supabase.from('roadmaps').select('*').eq('user_id', user.id);
          const { data: existingRm, error } = UUID_RE.test(blueprint.id)
            ? await query.eq('source_blueprint_id', blueprint.id).maybeSingle()
            : await query.eq('source_blueprint_slug', blueprint.public_slug).maybeSingle();

          if (!error) {
            if (existingRm) {
              const { data: msRows } = await supabase
                .from('milestones')
                .select('*, deliverables(*), resources(*)')
                .eq('roadmap_id', existingRm.id)
                .order('order_index', { ascending: true });

              const msList = Array.isArray(msRows) ? msRows : [];
              setLearnerRoadmap(existingRm);
              setLearnerMilestones(msList);

              // Keep Dashboard/Roadmap local cache fresh
              const nextRms = [
                existingRm,
                ...localStore.roadmaps.filter((r) => r.id !== existingRm.id),
              ];
              saveUserCurriculumLocal(user.id, nextRms, {
                ...localStore.milestonesMap,
                [existingRm.id]: msList,
              });
              return;
            }
          }
        } catch (dbErr) {
          console.warn('Curriculum lookup notice:', dbErr?.message);
        }
      }

      if (localMatch) {
        setLearnerRoadmap(localMatch);
        setLearnerMilestones(localStore.milestonesMap[localMatch.id] || []);
      } else {
        setLearnerRoadmap(null);
        setLearnerMilestones([]);
      }
    } finally {
      setLoadingEnrollment(false);
    }
  }, [user, blueprint]);

  useEffect(() => {
    loadLearnerEnrollment();
  }, [loadLearnerEnrollment]);

  /**
   * Explicit confirmed import into the signed-in user's Curriculum Overview (`roadmaps`).
   * Prevents duplicate additions cleanly and works identically to AI-generated blueprints.
   */
  const addToMyCurriculum = useCallback(async () => {
    if (!user) {
      throw new Error('Authentication required to add blueprints to your curriculum.');
    }
    if (!blueprint) {
      throw new Error('Blueprint metadata unavailable.');
    }

    setImporting(true);
    try {
      const localStore = loadUserCurriculumLocal(user.id);
      const existingLocal = matchImportedBlueprint(localStore.roadmaps, blueprint);

      if (isSupabaseConfigured) {
        try {
          const { data: existingDb, error: lookupErr } = UUID_RE.test(blueprint.id)
            ? await supabase
                .from('roadmaps')
                .select('*')
                .eq('user_id', user.id)
                .eq('source_blueprint_id', blueprint.id)
                .maybeSingle()
            : await supabase
                .from('roadmaps')
                .select('*')
                .eq('user_id', user.id)
                .eq('source_blueprint_slug', blueprint.public_slug)
                .maybeSingle();

          if (!lookupErr && existingDb) {
            const { data: msRows } = await supabase
              .from('milestones')
              .select('*, deliverables(*), resources(*)')
              .eq('roadmap_id', existingDb.id)
              .order('order_index', { ascending: true });
            const msList = Array.isArray(msRows) ? msRows : [];
            setLearnerRoadmap(existingDb);
            setLearnerMilestones(msList);
            return { alreadyAdded: true, roadmap: existingDb, milestones: msList };
          }
        } catch {
          // continue cleanly to local duplicate check
        }
      }

      if (existingLocal || learnerRoadmap) {
        const dupRm = learnerRoadmap || existingLocal;
        const dupMs =
          learnerMilestones.length > 0
            ? learnerMilestones
            : localStore.milestonesMap[dupRm.id] || [];
        setLearnerRoadmap(dupRm);
        setLearnerMilestones(dupMs);
        return { alreadyAdded: true, roadmap: dupRm, milestones: dupMs };
      }

      const { roadmapRow, msRows } = buildImportedCurriculumPayload({
        userId: user.id,
        blueprint,
        masterMilestones,
      });

      // Persist immediately into standard Curriculum Overview localStorage caches
      saveUserCurriculumLocal(
        user.id,
        [roadmapRow, ...localStore.roadmaps],
        {
          ...localStore.milestonesMap,
          [roadmapRow.id]: msRows,
        }
      );

      if (isSupabaseConfigured) {
        await supabase.from('profiles').upsert(
          {
            id: user.id,
            email: user.email || '',
            display_name: user.display_name || user.email?.split('@')[0] || 'Learner',
          },
          { onConflict: 'id' }
        );

        let { error: rmErr } = await supabase.from('roadmaps').insert(roadmapRow);
        if (rmErr && (rmErr.code === 'PGRST204' || /source_blueprint/i.test(rmErr.message || ''))) {
          // Graceful fallback if SQL migration columns aren't pushed yet
          const {
            source_blueprint_id: _s1,
            source_blueprint_slug: _s2,
            ...baseRoadmap
          } = roadmapRow;
          const retryRes = await supabase.from('roadmaps').insert(baseRoadmap);
          rmErr = retryRes.error;
        }
        if (rmErr) throw rmErr;

        if (msRows.length > 0) {
          const cleanMsFull = msRows.map(
            ({ deliverables: _d, resources: _r, ...row }) => row
          );
          let { error: msErr } = await supabase.from('milestones').insert(cleanMsFull);

          if (
            msErr &&
            (msErr.code === 'PGRST204' ||
              /study_notes|key_topics|source_studio_milestone_id|estimated_effort|additional_instructions/i.test(
                msErr.message || ''
              ))
          ) {
            const cleanMsBase = cleanMsFull.map(
              ({
                source_studio_milestone_id: _m1,
                estimated_effort: _m2,
                key_topics: _m3,
                study_notes: _m4,
                additional_instructions: _m5,
                ...baseRow
              }) => baseRow
            );
            const retryMs = await supabase.from('milestones').insert(cleanMsBase);
            msErr = retryMs.error;
          }
          if (msErr) throw msErr;

          const allDeliverables = msRows.flatMap((m) => m.deliverables || []);
          const allResources = msRows.flatMap((m) => m.resources || []);
          await Promise.all([
            allDeliverables.length > 0
              ? supabase.from('deliverables').insert(
                  allDeliverables.map((d) => ({
                    id: d.id,
                    milestone_id: d.milestone_id,
                    title: d.title,
                    is_completed: d.is_completed,
                    order_index: d.order_index,
                  }))
                )
              : Promise.resolve(),
            allResources.length > 0
              ? supabase.from('resources').insert(allResources)
              : Promise.resolve(),
          ]);
        }
      }

      setLearnerRoadmap(roadmapRow);
      setLearnerMilestones(msRows);
      return { alreadyAdded: false, roadmap: roadmapRow, milestones: msRows };
    } finally {
      setImporting(false);
    }
  }, [user, blueprint, masterMilestones, learnerRoadmap, learnerMilestones]);

  const toggleLearnerMilestone = useCallback(
    async (masterMilestoneId) => {
      if (!user || !learnerRoadmap) {
        return { requiresAdd: true };
      }

      const masterIdx = masterMilestones.findIndex((mm) => mm.id === masterMilestoneId);
      const target = learnerMilestones.find(
        (m) =>
          m.source_studio_milestone_id === masterMilestoneId ||
          m.id === masterMilestoneId ||
          (masterIdx >= 0 && !m.source_studio_milestone_id && m.order_index === masterIdx)
      );
      if (!target) return null;

      const nextCompleted = !target.is_completed;
      const nowIso = nextCompleted ? new Date().toISOString() : null;

      const nextList = learnerMilestones.map((m) =>
        m.id === target.id ? { ...m, is_completed: nextCompleted, completed_at: nowIso } : m
      );
      setLearnerMilestones(nextList);

      const allDone = nextList.length > 0 && nextList.every((m) => m.is_completed);
      const nextRm = { ...learnerRoadmap, status: allDone ? 'completed' : 'active' };
      setLearnerRoadmap(nextRm);

      const store = loadUserCurriculumLocal(user.id);
      saveUserCurriculumLocal(
        user.id,
        store.roadmaps.map((r) => (r.id === nextRm.id ? nextRm : r)),
        { ...store.milestonesMap, [nextRm.id]: nextList }
      );

      if (isSupabaseConfigured) {
        await Promise.all([
          supabase
            .from('milestones')
            .update({ is_completed: nextCompleted, completed_at: nowIso })
            .eq('id', target.id)
            .eq('roadmap_id', nextRm.id),
          supabase
            .from('roadmaps')
            .update({ status: nextRm.status })
            .eq('id', nextRm.id)
            .eq('user_id', user.id),
        ]);
      }

      return { completed: nextCompleted, milestone: target, allDone };
    },
    [user, learnerRoadmap, learnerMilestones, masterMilestones]
  );

  const runPersonalAiRebalance = useCallback(
    async ({ hoursPerWeek, strugglingTopics, learnerGoal }) => {
      if (!user || !learnerRoadmap) {
        throw new Error('Add this blueprint to your curriculum before running AI Rebalance.');
      }

      const completed = learnerMilestones.filter((m) => m.is_completed);
      const remaining = learnerMilestones.filter((m) => !m.is_completed);

      const result = await rebalanceLearnerBlueprintWithAI({
        blueprintTitle: blueprint.title,
        currentPacing: learnerRoadmap.pacing,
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

      const nextList = learnerMilestones.map((m) => {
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
        ...learnerRoadmap,
        pacing: result.recommended_pacing || learnerRoadmap.pacing,
      };
      setLearnerRoadmap(nextRm);
      setLearnerMilestones(nextList);

      const store = loadUserCurriculumLocal(user.id);
      saveUserCurriculumLocal(
        user.id,
        store.roadmaps.map((r) => (r.id === nextRm.id ? nextRm : r)),
        { ...store.milestonesMap, [nextRm.id]: nextList }
      );

      if (isSupabaseConfigured) {
        await supabase
          .from('roadmaps')
          .update({ pacing: nextRm.pacing })
          .eq('id', nextRm.id)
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
                })
                .eq('id', m.id)
                .eq('roadmap_id', nextRm.id)
            )
        );
      }

      return result;
    },
    [user, blueprint, learnerRoadmap, learnerMilestones]
  );

  const mergedMilestones = masterMilestones.map((mm, idx) => {
    const personal = learnerMilestones.find(
      (lm) =>
        lm.source_studio_milestone_id === mm.id ||
        (!lm.source_studio_milestone_id && lm.order_index === idx)
    );
    return {
      ...mm,
      order_index: idx,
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
    isAddedToCurriculum: Boolean(learnerRoadmap),
    loadingEnrollment,
    importing,
    refreshPublicBlueprint: loadMasterBlueprint,
    addToMyCurriculum,
    toggleLearnerMilestone,
    runPersonalAiRebalance,
  };
}
