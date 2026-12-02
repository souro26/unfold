/**
 * PreferenceDatasetService — Industry-Style RLHF / DPO & Verifiable Reward Pipeline
 *
 * Implements:
 * 1. Programmatic Pedagogical Reward Scoring (RLVR): scores Socratic no-spoiler compliance,
 *    absence of robotic template leakage ("Subject A", "Context B"), grade readability,
 *    and valid Blackboard visual step generation.
 * 2. Paired Preference Capture (DPO): pairs (prompt, system, chosen, rejected) when a user
 *    regenerates an alternative approach or rates responses across grades and modes.
 * 3. JSONL Exporters for both raw RLHF telemetry and TRL/OpenAI DPO training pairs.
 */

import { BlackboardStep } from '../types';
import { GradeLevel, TeachingStyle, loadLearnerProfile } from './LearnerProfile';
import { UNFOLD_SYSTEM_PROMPT, buildAdaptiveSystemPrompt } from './prompts';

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
  pedagogicalReward: number;
  reason?: string;
}

export interface DpoPreferencePair {
  id: string;
  timestamp: number;
  gradeLevel: GradeLevel;
  teachingStyle: TeachingStyle;
  mode: 'blackboard' | 'screen-teach' | 'agent';
  system: string;
  prompt: string;
  chosen: string;
  rejected: string;
  rewardChosen: number;
  rewardRejected: number;
}

export interface InteractionLogRecord {
  id: string;
  timestamp: number;
  gradeLevel: GradeLevel;
  teachingStyle: TeachingStyle;
  mode: 'blackboard' | 'screen-teach' | 'agent';
  prompt: string;
  response: string;
  blackboardSteps?: BlackboardStep[];
  pedagogicalReward: number;
  durationMs?: number;
}

const STORAGE_KEY = 'unfold_rlhf_feedback';
const PAIRS_STORAGE_KEY = 'unfold_dpo_pairs';
const ALL_LOGS_STORAGE_KEY = 'unfold_all_interactions_log';
const MAX_RECORDS = 500;

/**
 * Deterministic Verifiable Reward (RLVR) in [0, 1] for Unfold teaching responses.
 */
export function computePedagogicalReward(input: {
  prompt?: string;
  response: string;
  gradeLevel: GradeLevel;
  teachingStyle: TeachingStyle;
  mode: 'blackboard' | 'screen-teach' | 'agent';
  blackboardSteps?: BlackboardStep[];
}): number {
  const text = (input.response || '').trim();
  if (!text) return 0;

  let score = 0.4; // baseline for non-empty response

  // Penalize robotic fallback / developer template leakage
  const hasRoboticLeak =
    /\b(Subject A|Context B|baseline components|Visual Foundation & Anchor)\b/i.test(text) ||
    /^(Of course!|Great question!|Sure!|Certainly!)/i.test(text);
  if (!hasRoboticLeak) {
    score += 0.2;
  }

  // Penalize off-topic tangent/calculus drift when user asked about another subject (e.g. "shapes")
  if (input.prompt) {
    const promptWantsCalculus = /\b(tangent|secant|derivative|calculus|slope|integral)\b/i.test(input.prompt);
    const responseHasTangentDrift =
      /\b(tangent line|secant line|animateTangent)\b/i.test(text) ||
      (input.blackboardSteps || []).some((s) =>
        (s.elements || []).some((e: any) => Boolean(e?.animateTangent))
      );
    if (!promptWantsCalculus && responseHasTangentDrift) {
      score -= 0.35;
    }
  }

  // Socratic compliance check: ends with a guiding question & avoids dumping final answers
  if (input.teachingStyle === 'socratic') {
    const endsWithQuestion = /\?\s*$/.test(text) || /\?/.test(text.slice(-160));
    if (endsWithQuestion) score += 0.2;
  } else {
    // Direct teacher: clear explanation with substantive length
    if (text.length >= 60) score += 0.2;
  }

  // Visual / Blackboard grounding check
  if (input.mode === 'blackboard') {
    const steps = input.blackboardSteps || [];
    const hasElements = steps.some((s) => Array.isArray(s.elements) && s.elements.length > 0);
    if (steps.length >= 2 && hasElements) {
      score += 0.2;
    }
  } else {
    // Concise readability bonus for elementary grades
    if (input.gradeLevel === 'grades-3-5') {
      const avgWordsPerSentence =
        text.split(/\s+/).length / Math.max(1, text.split(/[.!?]+/).filter(Boolean).length);
      if (avgWordsPerSentence <= 22) score += 0.2;
    } else {
      score += 0.2;
    }
  }

  return Math.min(1, Math.max(0, Number(score.toFixed(2))));
}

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

export function loadDpoPairs(): DpoPreferencePair[] {
  try {
    const raw = localStorage.getItem(PAIRS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadInteractionLogs(): InteractionLogRecord[] {
  try {
    const raw = localStorage.getItem(ALL_LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function logInteraction(input: {
  mode: 'blackboard' | 'screen-teach' | 'agent';
  prompt: string;
  response: string;
  blackboardSteps?: BlackboardStep[];
  durationMs?: number;
}): InteractionLogRecord {
  const profile = loadLearnerProfile();
  const pedagogicalReward = computePedagogicalReward({
    prompt: input.prompt,
    response: input.response,
    gradeLevel: profile.gradeLevel,
    teachingStyle: profile.teachingStyle,
    mode: input.mode,
    blackboardSteps: input.blackboardSteps,
  });

  const record: InteractionLogRecord = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    gradeLevel: profile.gradeLevel,
    teachingStyle: profile.teachingStyle,
    mode: input.mode,
    prompt: input.prompt.trim(),
    response: input.response.trim(),
    blackboardSteps: input.blackboardSteps,
    pedagogicalReward,
    durationMs: input.durationMs,
  };

  try {
    const existing = loadInteractionLogs();
    existing.push(record);
    localStorage.setItem(ALL_LOGS_STORAGE_KEY, JSON.stringify(existing.slice(-MAX_RECORDS)));
  } catch {}

  return record;
}

export function exportAllInteractionsJSONL(logs: InteractionLogRecord[] = loadInteractionLogs()): string {
  return logs
    .map((r) =>
      JSON.stringify({
        id: r.id,
        timestamp: new Date(r.timestamp).toISOString(),
        grade_level: r.gradeLevel,
        teaching_style: r.teachingStyle,
        mode: r.mode,
        pedagogical_reward: r.pedagogicalReward,
        duration_ms: r.durationMs,
        prompt: r.prompt,
        completion: r.response,
        visual_steps_count: r.blackboardSteps?.length ?? 0,
        blackboard_steps: r.blackboardSteps ?? undefined,
      })
    )
    .join('\n');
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
  const pedagogicalReward = computePedagogicalReward({
    response: input.response,
    gradeLevel: profile.gradeLevel,
    teachingStyle: profile.teachingStyle,
    mode: input.mode,
    blackboardSteps: input.blackboardSteps,
  });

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
    pedagogicalReward,
    reason: input.reason?.trim() || undefined,
  };

  try {
    const existing = loadPreferenceRecords();
    existing.push(record);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(existing.slice(-MAX_RECORDS)));
  } catch {}

  return record;
}

export function recordPreferencePair(input: {
  mode: 'blackboard' | 'screen-teach' | 'agent';
  prompt: string;
  chosen: string;
  rejected: string;
  chosenSteps?: BlackboardStep[];
  rejectedSteps?: BlackboardStep[];
}): DpoPreferencePair {
  const profile = loadLearnerProfile();
  const pair: DpoPreferencePair = {
    id: `dpo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    gradeLevel: profile.gradeLevel,
    teachingStyle: profile.teachingStyle,
    mode: input.mode,
    system: buildAdaptiveSystemPrompt(UNFOLD_SYSTEM_PROMPT, profile),
    prompt: input.prompt.trim(),
    chosen: input.chosen.trim(),
    rejected: input.rejected.trim(),
    rewardChosen: computePedagogicalReward({
      response: input.chosen,
      gradeLevel: profile.gradeLevel,
      teachingStyle: profile.teachingStyle,
      mode: input.mode,
      blackboardSteps: input.chosenSteps,
    }),
    rewardRejected: computePedagogicalReward({
      response: input.rejected,
      gradeLevel: profile.gradeLevel,
      teachingStyle: profile.teachingStyle,
      mode: input.mode,
      blackboardSteps: input.rejectedSteps,
    }),
  };

  try {
    const existing = loadDpoPairs();
    existing.push(pair);
    localStorage.setItem(PAIRS_STORAGE_KEY, JSON.stringify(existing.slice(-MAX_RECORDS)));
  } catch {}

  return pair;
}

export function exportPreferenceDatasetJSONL(records: PreferenceRecord[] = loadPreferenceRecords()): string {
  return records
    .map((r) =>
      JSON.stringify({
        id: r.id,
        timestamp: new Date(r.timestamp).toISOString(),
        label: r.rating === 'up' ? 'preferred' : 'rejected',
        pedagogical_reward: r.pedagogicalReward,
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

/**
 * Exports industry-standard DPO pairs: { prompt, chosen, rejected, ... }
 * suitable for HuggingFace TRL DPOTrainer or OpenAI/NVIDIA preference fine-tuning.
 */
export function exportDpoPairsJSONL(pairs: DpoPreferencePair[] = loadDpoPairs()): string {
  return pairs
    .map((p) =>
      JSON.stringify({
        id: p.id,
        grade_level: p.gradeLevel,
        teaching_style: p.teachingStyle,
        mode: p.mode,
        reward_chosen: p.rewardChosen,
        reward_rejected: p.rewardRejected,
        prompt: [
          { role: 'system', content: p.system },
          { role: 'user', content: p.prompt },
        ],
        chosen: [{ role: 'assistant', content: p.chosen }],
        rejected: [{ role: 'assistant', content: p.rejected }],
      })
    )
    .join('\n');
}
