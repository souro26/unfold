/**
 * Adaptive Learner Profile
 *
 * Persists the student's grade/pace level and teaching style (Socratic Coach vs Direct Visual Teacher)
 * so Unfold adapts vocabulary, scaffolding, and step-by-step feedback to each learner.
 */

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
  socratic: 'Socratic Coach',
  direct: 'Direct Teacher',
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

export function formatLearnerProfilePrompt(profile: LearnerProfile): string {
  const gradeGuidance: Record<GradeLevel, string> = {
    'grades-3-5':
      'LEARNER LEVEL: Grades 3–5 (ages 8–11). Use clear, encouraging, concrete everyday language, short sentences, and relatable physical examples. Avoid heavy jargon.',
    'grades-6-8':
      'LEARNER LEVEL: Grades 6–8 (ages 11–14). Use accessible, engaging explanations, connect ideas to real-world intuition, and define any technical term simply.',
    'grades-9-12':
      'LEARNER LEVEL: Grades 9–12 (high school). Use precise concepts with intuitive bridges to formal notation, proofs, or structured arguments.',
    'college-adult':
      'LEARNER LEVEL: College / Adult learner. Be rigorous, concise, and connect first-principles intuition to formal definitions.',
  };

  const styleGuidance =
    profile.teachingStyle === 'socratic'
      ? 'TEACHING STYLE (SOCRATIC COACH): Never just hand over the final answer or rewrite the student\'s work for them. Acknowledge what is right first, pinpoint the key next step or misconception, and end with ONE focused guiding question or small hint that helps the student reason it out.'
      : 'TEACHING STYLE (DIRECT VISUAL TEACHER): Explain the concept clearly step-by-step from first principles, highlight key takeaways, and include a concise check-for-understanding question at the end.';

  return `${gradeGuidance[profile.gradeLevel]}\n${styleGuidance}`;
}
