/**
 * Educator / Parent Session Progress Report Generator
 *
 * Synthesizes session memory, conversation turns, and adaptive learner profile
 * into a structured summary for human educators, tutors, or parents.
 */

import { Message } from '../types';
import { LearnerTopicRecord } from './LearnerContextStore';
import { GRADE_LEVEL_LABELS, LearnerProfile, TEACHING_STYLE_LABELS } from './LearnerProfile';
import { SessionTurn } from './SessionMemory';

export interface EducatorReportInput {
  profile: LearnerProfile;
  turns: SessionTurn[];
  messages: Message[];
  topicTitle?: string;
  learnedTopics?: LearnerTopicRecord[];
}

export function generateEducatorReportMarkdown(input: EducatorReportInput): string {
  const now = new Date().toLocaleString();
  const gradeLabel = GRADE_LEVEL_LABELS[input.profile.gradeLevel];
  const styleLabel = TEACHING_STYLE_LABELS[input.profile.teachingStyle];

  const userQuestions = input.messages
    .filter((m) => m.role === 'user')
    .map((m) => m.content.trim())
    .filter(Boolean);

  const topics = Array.from(
    new Set(
      input.turns
        .map((t) => t.topicHint.trim())
        .filter((t) => t && t !== 'unknown topic')
    )
  );

  const cleanFocus =
    (input.topicTitle && input.topicTitle !== 'New chat' ? input.topicTitle : '') ||
    topics[0] ||
    userQuestions[0] ||
    'Interactive Tutoring Session';

  const lines: string[] = [
    `### Student Session Progress Report`,
    `- **Generated:** ${now}`,
    `- **Learner Level:** ${gradeLabel} (${styleLabel})`,
    `- **Session Focus:** ${cleanFocus}`,
    `- **Questions / Prompts Explored:** ${userQuestions.length}`,
    `- **Screen / Work Checkpoints:** ${input.turns.length}`,
    '',
  ];

  if (input.learnedTopics && input.learnedTopics.length > 0) {
    lines.push(`**Mastery & Practice Tracker:**`);
    for (const rec of input.learnedTopics.slice(0, 6)) {
      const status = rec.interactions >= 3 ? 'Building Fluency' : 'Practicing';
      lines.push(`- ${rec.topic} (${rec.domain}) — **${status}** (${rec.interactions} interaction${rec.interactions === 1 ? '' : 's'})`);
    }
    lines.push('');
  } else if (topics.length > 0) {
    lines.push(`**Topics Covered:**`);
    for (const topic of topics.slice(0, 6)) {
      lines.push(`- ${topic}`);
    }
    lines.push('');
  }

  if (userQuestions.length > 0) {
    lines.push(`**Student Questions & Prompts:**`);
    for (const q of userQuestions.slice(-5)) {
      lines.push(`- "${q.slice(0, 140)}${q.length > 140 ? '…' : ''}"`);
    }
    lines.push('');
  }

  const recentHighlights = input.turns
    .slice(-3)
    .map((t) => t.explanation.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (recentHighlights.length > 0) {
    lines.push(`**Recent Coaching Highlights:**`);
    for (const h of recentHighlights) {
      lines.push(`- ${h.slice(0, 180)}${h.length > 180 ? '…' : ''}`);
    }
    lines.push('');
  }

  lines.push(
    `**Suggested Next Step:** Have the student explain the main idea in their own words or try one independent follow-up problem without hints.`
  );

  return lines.join('\n');
}
