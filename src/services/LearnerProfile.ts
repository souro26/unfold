/**
 * Adaptive Learner Profile
 *
 * Persists the student's grade/pace level and teaching style (Socratic Coach vs Direct Visual Teacher)
 * so Unfold adapts vocabulary, scaffolding, and step-by-step feedback to each learner.
 */

import { formatGradeHardSystemPrompt, formatTeachingModeHardPrompt } from './GradeCurriculum';

export type GradeLevel = 'grades-3-5' | 'grades-6-8' | 'grades-9-12' | 'college-adult';
export type TeachingStyle = 'socratic' | 'direct';

export interface LearnerProfile {
  gradeLevel: GradeLevel;
  teachingStyle: TeachingStyle;
}

const STORAGE_KEY = 'unfold_learner_profile';

const DEFAULT_PROFILE: LearnerProfile = {
  gradeLevel: 'grades-6-8',
  teachingStyle: 'socratic',
};

export const GRADE_LEVEL_LABELS: Record<GradeLevel, string> = {
  'grades-3-5': 'Grades 3–5',
  'grades-6-8': 'Grades 6–8',
  'grades-9-12': 'Grades 9–12',
  'college-adult': 'College / Pro',
};

export const TEACHING_STYLE_LABELS: Record<TeachingStyle, string> = {
  socratic: 'Guide Me',
  direct: 'Explain Clearly',
};

export function loadLearnerProfile(): LearnerProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const gradeLevel: GradeLevel =
        parsed?.gradeLevel && parsed.gradeLevel in GRADE_LEVEL_LABELS
          ? parsed.gradeLevel
          : DEFAULT_PROFILE.gradeLevel;
      const teachingStyle: TeachingStyle =
        parsed?.teachingStyle === 'direct' || parsed?.teachingStyle === 'socratic'
          ? parsed.teachingStyle
          : DEFAULT_PROFILE.teachingStyle;
      return { gradeLevel, teachingStyle };
    }
  } catch {}
  return { ...DEFAULT_PROFILE };
}

export function saveLearnerProfile(profile: LearnerProfile): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {}
}

export function formatLearnerProfilePrompt(
  profile: LearnerProfile,
  subjectHintText?: string
): string {
  const hardGradePrompt = formatGradeHardSystemPrompt(profile, subjectHintText);
  const hardModePrompt = formatTeachingModeHardPrompt(profile, subjectHintText);

  return `${hardGradePrompt}\n\n${hardModePrompt}`;
}
