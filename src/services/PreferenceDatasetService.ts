/**
 * PreferenceDatasetService — Multi-Grade RLHF / DPO Preference & Eval Capture
 *
 * Records structured thumbs-up / thumbs-down feedback across all grade levels,
 * coaching styles (Socratic vs Direct), modes (Blackboard video, Screen Teach, Voice),
 * and generated visual lesson plans so Unfold can export JSONL datasets for
 * preference tuning (RLHF/DPO) and offline pedagogical evaluations.
 */

import { BlackboardStep } from '../types';
import { GradeLevel, TeachingStyle, loadLearnerProfile } from './LearnerProfile';

export interface PreferenceRecord {
  id: string;
  timestamp: number;
  rating: 'up' | 'down';
  gradeLevel: GradeLevel;
  teachingStyle: TeachingStyle;
  mode: 'blackboard' | 'screen-teach' | 'agent';
  prompt: string;
  response: string;
  blackboardSteps?: BlackboardStep[];
  reason?: string;
}

const STORAGE_KEY = 'unfold_rlhf_feedback';
const MAX_RECORDS = 500;

export function loadPreferenceRecords(): PreferenceRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordPreference(input: {
  rating: 'up' | 'down';
  mode: 'blackboard' | 'screen-teach' | 'agent';
  prompt: string;
  response: string;
  blackboardSteps?: BlackboardStep[];
  reason?: string;
}): PreferenceRecord {
  const profile = loadLearnerProfile();
  const record: PreferenceRecord = {
    id: `pref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    rating: input.rating,
    gradeLevel: profile.gradeLevel,
    teachingStyle: profile.teachingStyle,
    mode: input.mode,
    prompt: input.prompt.trim(),
    response: input.response.trim(),
    blackboardSteps: input.blackboardSteps,
    reason: input.reason?.trim() || undefined,
  };

  try {
    const existing = loadPreferenceRecords();
    existing.push(record);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(existing.slice(-MAX_RECORDS)));
  } catch {}

  return record;
}

export function exportPreferenceDatasetJSONL(records: PreferenceRecord[] = loadPreferenceRecords()): string {
  return records
    .map((r) =>
      JSON.stringify({
        id: r.id,
        timestamp: new Date(r.timestamp).toISOString(),
        label: r.rating === 'up' ? 'preferred' : 'rejected',
        grade_level: r.gradeLevel,
        teaching_style: r.teachingStyle,
        mode: r.mode,
        prompt: r.prompt,
        completion: r.response,
        visual_steps_count: r.blackboardSteps?.length ?? 0,
        blackboard_steps: r.blackboardSteps ?? undefined,
        reason: r.reason,
      })
    )
    .join('\n');
}
