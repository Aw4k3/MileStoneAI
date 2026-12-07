// src/hooks/useRoadmapDetail.js
import { useState, useEffect, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { MOCK_ROADMAPS, MOCK_MILESTONES } from '../lib/mockData';
import { generateUUID } from '../lib/gemini';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getRoadmapsStorageKey(userId) {
  return userId ? `milestone_ai_${userId}_roadmaps` : 'milestone_ai_guest_roadmaps';
}

function getMilestonesStorageKey(userId) {
  return userId ? `milestone_ai_${userId}_milestones` : 'milestone_ai_guest_milestones';
}

function getStoredRoadmap(userId, id) {
  try {
    const raw = localStorage.getItem(getRoadmapsStorageKey(userId));
    const list = raw ? JSON.parse(raw) : [];
    const found = list.find((r) => r.id === id);
    if (found) return found;

    if (userId) {
      const guestRaw = localStorage.getItem('milestone_ai_guest_roadmaps');
      const guestList = guestRaw ? JSON.parse(guestRaw) : [];
      return guestList.find((r) => r.id === id) || null;
    }
    return null;
  } catch {
    return null;
  }
}

function getStoredMilestones(userId, id) {
  try {
    const raw = localStorage.getItem(getMilestonesStorageKey(userId));
    const map = raw ? JSON.parse(raw) : {};
    if (map[id]) return map[id];

    if (userId) {
      const guestRaw = localStorage.getItem('milestone_ai_guest_milestones');
      const guestMap = guestRaw ? JSON.parse(guestRaw) : {};
      return guestMap[id] || null;
    }
    return null;
  } catch {
    return null;
  }
}

function updateStoredMilestones(userId, roadmapId, milestonesList) {
  try {
    const key = getMilestonesStorageKey(userId);
    const raw = localStorage.getItem(key);
    const map = raw ? JSON.parse(raw) : {};
    map[roadmapId] = milestonesList;
    localStorage.setItem(key, JSON.stringify(map));
  } catch (err) {
    console.warn('LocalStorage milestone update error:', err);
  }
}

function updateStoredRoadmapRecord(userId, roadmapId, partialUpdate) {
  try {
    const key = getRoadmapsStorageKey(userId);
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return;
    const updated = list.map((r) => (r.id === roadmapId ? { ...r, ...partialUpdate } : r));
    localStorage.setItem(key, JSON.stringify(updated));
  } catch (err) {
    console.warn('LocalStorage roadmap update error:', err);
  }
}

function sortAndNormalizeMilestones(list) {
  return [...(list || [])]
    .sort((a, b) => {
      const offsetDiff = (Number(a.estimated_week_offset) || 0) - (Number(b.estimated_week_offset) || 0);
      if (offsetDiff !== 0) return offsetDiff;
      return (a.order_index || 0) - (b.order_index || 0);
    })
    .map((m, idx) => ({
      ...m,
      estimated_week_offset: Number(m.estimated_week_offset) || idx + 1,
      learning_objectives: Array.isArray(m.learning_objectives) ? m.learning_objectives : [],
      practical_exercises: Array.isArray(m.practical_exercises) ? m.practical_exercises : [],
      projects: Array.isArray(m.projects) ? m.projects : [],
      deliverables: [...(m.deliverables || [])].sort((a, b) => (a.order_index || 0) - (b.order_index || 0)),
      resources: [...(m.resources || [])].sort((a, b) => (a.order_index || 0) - (b.order_index || 0)),
    }));
}

export function useRoadmapDetail(roadmapId) {
  const { user } = useAuth();
  const [roadmap, setRoadmap] = useState(null);
  const [milestones, setMilestones] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchDetail = useCallback(async () => {
    if (!roadmapId) return;
    setLoading(true);
    setError(null);

    const userId = user?.id || null;
    const isUuid = UUID_RE.test(roadmapId);

    // 1. Check local storage first for fast initial render
    const localRm = getStoredRoadmap(userId, roadmapId);
    const localMs = getStoredMilestones(userId, roadmapId);

    if (localRm) {
      setRoadmap(localRm);
      setMilestones(sortAndNormalizeMilestones(localMs || []));
      setLoading(false);
    }

    // 2. Check mock sample roadmaps
    if (!localRm) {
      const mockRm = MOCK_ROADMAPS.find((r) => r.id === roadmapId);
      if (mockRm) {
        setRoadmap(mockRm);
        setMilestones(sortAndNormalizeMilestones(MOCK_MILESTONES[mockRm.id] || []));
        setLoading(false);
        return;
      }
    }

    // 3. Query Supabase DB if ID is a valid UUID (authoritative refresh when online)
    if (isSupabaseConfigured && isUuid && (user || !localRm)) {
      try {
        const { data: rmData, error: rmError } = await supabase
          .from('roadmaps')
          .select('*')
          .eq('id', roadmapId)
          .single();

        if (rmError) throw rmError;

        const { data: msData, error: msError } = await supabase
          .from('milestones')
          .select('*, deliverables(*), resources(*)')
          .eq('roadmap_id', roadmapId)
          .order('order_index', { ascending: true });

        if (msError) throw msError;

        const normalizedMs = sortAndNormalizeMilestones(msData || []);
        setRoadmap(rmData);
        setMilestones(normalizedMs);
        updateStoredRoadmapRecord(userId, roadmapId, rmData);
        updateStoredMilestones(userId, roadmapId, normalizedMs);
        setLoading(false);
        return;
      } catch (err) {
        console.warn('Supabase fetch notice:', err.message);
      }
    }

    if (!localRm) {
      setRoadmap(null);
      setMilestones([]);
    }
    setLoading(false);
  }, [roadmapId, user]);

  useEffect(() => {
    fetchDetail();
  }, [fetchDetail]);

  const toggleDeliverable = async (milestoneId, deliverableId, currentStatus) => {
    const nextStatus = !currentStatus;
    const userId = user?.id || null;

    setMilestones((prev) => {
      const updated = prev.map((m) => {
        if (m.id !== milestoneId) return m;
        return {
          ...m,
          deliverables: (m.deliverables || []).map((d) =>
            d.id === deliverableId ? { ...d, is_completed: nextStatus } : d
          ),
        };
      });
      updateStoredMilestones(userId, roadmapId, updated);
      return updated;
    });

    if (isSupabaseConfigured && user && UUID_RE.test(roadmapId) && UUID_RE.test(deliverableId)) {
      try {
        await supabase
          .from('deliverables')
          .update({ is_completed: nextStatus })
          .eq('id', deliverableId);
      } catch (err) {
        console.error('Failed to toggle deliverable in Supabase:', err);
      }
    }
  };

  const toggleMilestone = async (milestoneId, currentStatus) => {
    const nextStatus = !currentStatus;
    const userId = user?.id || null;
    const nowIso = new Date().toISOString();

    const nextMilestones = milestones.map((m) =>
      m.id === milestoneId
        ? {
            ...m,
            is_completed: nextStatus,
            completed_at: nextStatus ? nowIso : null,
          }
        : m
    );

    const completedCount = nextMilestones.filter((m) => m.is_completed).length;
    const totalCount = nextMilestones.length;
    const allCompleted = totalCount > 0 && completedCount === totalCount;
    const nextRoadmapStatus = allCompleted ? 'completed' : 'active';

    setMilestones(nextMilestones);
    updateStoredMilestones(userId, roadmapId, nextMilestones);

    if (roadmap && roadmap.status !== nextRoadmapStatus) {
      setRoadmap((prev) => (prev ? { ...prev, status: nextRoadmapStatus } : prev));
      updateStoredRoadmapRecord(userId, roadmapId, { status: nextRoadmapStatus });
    }

    if (isSupabaseConfigured && user && UUID_RE.test(roadmapId) && UUID_RE.test(milestoneId)) {
      try {
        await supabase
          .from('milestones')
          .update({
            is_completed: nextStatus,
            completed_at: nextStatus ? nowIso : null,
          })
          .eq('id', milestoneId);

        if (roadmap && roadmap.status !== nextRoadmapStatus) {
          await supabase
            .from('roadmaps')
            .update({ status: nextRoadmapStatus })
            .eq('id', roadmapId)
            .eq('user_id', user.id);
        }
      } catch (err) {
        console.error('Failed to toggle milestone in Supabase:', err);
      }
    }

    return {
      nextCompleted: nextStatus,
      allCompleted,
      completedCount,
      totalCount,
    };
  };

  const applyRebalanceSchedule = async (adjustments = []) => {
    if (!Array.isArray(adjustments) || adjustments.length === 0) return [];
    const userId = user?.id || null;
    const byId = new Map(adjustments.map((item) => [String(item.id), item]));

    const nextMilestones = milestones.map((m) => {
      const adj = byId.get(String(m.id));
      if (!adj) return m;
      return {
        ...m,
        due_date: adj.due_date || m.due_date,
        estimated_week_offset:
          Number.isInteger(Number(adj.estimated_week_offset)) && Number(adj.estimated_week_offset) > 0
            ? Number(adj.estimated_week_offset)
            : m.estimated_week_offset,
      };
    });

    const latestDueDate = nextMilestones
      .map((m) => m.due_date)
      .filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
      .pop();

    setMilestones(nextMilestones);
    updateStoredMilestones(userId, roadmapId, nextMilestones);

    if (latestDueDate && roadmap) {
      setRoadmap((prev) => (prev ? { ...prev, target_end_date: latestDueDate } : prev));
      updateStoredRoadmapRecord(userId, roadmapId, { target_end_date: latestDueDate });
    }

    if (isSupabaseConfigured && user && UUID_RE.test(roadmapId)) {
      try {
        const dbUpdates = adjustments
          .filter((adj) => UUID_RE.test(String(adj.id)))
          .map((adj) =>
            supabase
              .from('milestones')
              .update({
                due_date: adj.due_date,
                estimated_week_offset: adj.estimated_week_offset,
              })
              .eq('id', adj.id)
              .eq('roadmap_id', roadmapId)
          );
        await Promise.all(dbUpdates);

        if (latestDueDate) {
          await supabase
            .from('roadmaps')
            .update({ target_end_date: latestDueDate })
            .eq('id', roadmapId)
            .eq('user_id', user.id);
        }
      } catch (err) {
        console.warn('Rebalance Supabase sync notice:', err.message);
      }
    }

    return nextMilestones;
  };

  const addMilestone = async (newMilestoneData) => {
    const userId = user?.id || null;
    const msId = generateUUID();
    const nextOffset = milestones.length + 1;
    const newMs = {
      id: msId,
      external_id: `${roadmapId}_m${nextOffset}`,
      roadmap_id: roadmapId,
      order_index: milestones.length,
      estimated_week_offset: nextOffset,
      title: newMilestoneData.title,
      description: newMilestoneData.description || '',
      learning_objectives: newMilestoneData.learning_objectives || [],
      practical_exercises: newMilestoneData.practical_exercises || [],
      projects: newMilestoneData.projects || [],
      is_completed: false,
      is_major: false,
      due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      xp_reward: 120,
      deliverables: (newMilestoneData.deliverables || []).map((d, i) => ({
        id: generateUUID(),
        milestone_id: msId,
        title: typeof d === 'string' ? d : d.title,
        is_completed: false,
        order_index: i,
      })),
      resources: (newMilestoneData.resources || []).map((r, i) => ({
        id: generateUUID(),
        milestone_id: msId,
        title: r.title,
        description: r.description || '',
        url: r.url || '',
        type: r.type || 'docs',
        is_free: typeof r.is_free === 'boolean' ? r.is_free : true,
        order_index: i,
      })),
    };

    setMilestones((prev) => {
      const updated = [...prev, newMs];
      updateStoredMilestones(userId, roadmapId, updated);
      return updated;
    });

    if (isSupabaseConfigured && user && UUID_RE.test(roadmapId)) {
      try {
        await supabase.from('milestones').insert({
          id: newMs.id,
          external_id: newMs.external_id,
          roadmap_id: newMs.roadmap_id,
          order_index: newMs.order_index,
          estimated_week_offset: newMs.estimated_week_offset,
          title: newMs.title,
          description: newMs.description,
          learning_objectives: newMs.learning_objectives,
          practical_exercises: newMs.practical_exercises,
          projects: newMs.projects,
          is_completed: false,
          is_major: false,
          xp_reward: newMs.xp_reward,
        });
      } catch (err) {
        console.warn('Failed to insert adaptive milestone to Supabase:', err);
      }
    }
  };

  return {
    roadmap,
    milestones,
    loading,
    error,
    refetch: fetchDetail,
    toggleDeliverable,
    toggleMilestone,
    applyRebalanceSchedule,
    addMilestone,
  };
}
