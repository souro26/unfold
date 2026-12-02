import { describe, it, expect, beforeEach } from 'vitest';
import {
  formatLearnerProfilePrompt,
  loadLearnerProfile,
  saveLearnerProfile,
} from '../src/services/LearnerProfile';
import { buildAdaptiveSystemPrompt, buildScreenTeachInstruction } from '../src/services/prompts';
import { generateEducatorReportMarkdown } from '../src/services/EducatorReport';
import {
  computePedagogicalReward,
  exportDpoPairsJSONL,
  exportPreferenceDatasetJSONL,
  recordPreference,
  recordPreferencePair,
} from '../src/services/PreferenceDatasetService';

describe('Cardinal Square Adaptive Pedagogy & Educator Tools', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists and formats grade level and Socratic vs Direct teaching style', () => {
    saveLearnerProfile({ gradeLevel: 'grades-3-5', teachingStyle: 'socratic' });
    const loaded = loadLearnerProfile();
    expect(loaded).toEqual({ gradeLevel: 'grades-3-5', teachingStyle: 'socratic' });

    const socraticPrompt = formatLearnerProfilePrompt(loaded);
    expect(socraticPrompt).toContain('Grades 3–5');
    expect(socraticPrompt).toContain('SOCRATIC COACH');

    const directPrompt = formatLearnerProfilePrompt({
      gradeLevel: 'grades-9-12',
      teachingStyle: 'direct',
    });
    expect(directPrompt).toContain('Grades 9–12');
    expect(directPrompt).toContain('DIRECT VISUAL TEACHER');
  });

  it('builds step-by-step student work review instructions with learner profile', () => {
    const instruction = buildScreenTeachInstruction({
      changeLevel: 'major',
      reviewWork: true,
      learnerProfile: { gradeLevel: 'grades-6-8', teachingStyle: 'socratic' },
    });

    expect(instruction).toContain('STUDENT WORK REVIEW');
    expect(instruction).toContain('[POINT:x,y:label]');
    expect(instruction).toContain('Grades 6–8');
  });

  it('generates a structured Educator / Parent Progress Report', () => {
    const report = generateEducatorReportMarkdown({
      profile: { gradeLevel: 'grades-6-8', teachingStyle: 'socratic' },
      turns: [
        {
          timestamp: new Date().toISOString(),
          changeLevel: 'major',
          screenText: '',
          explanation: 'Great thesis statement; try adding one concrete example in paragraph 2.',
          triggerType: 'user_question',
          topicHint: 'Persuasive Writing',
        },
      ],
      messages: [
        { role: 'user', content: 'How can I make my introduction stronger?', timestamp: Date.now() },
      ],
      topicTitle: 'Persuasive Essay Coaching',
    });

    expect(report).toContain('Student Session Progress Report');
    expect(report).toContain('Grades 6–8 (Socratic Coach)');
    expect(report).toContain('Persuasive Writing');
    expect(report).toContain('How can I make my introduction stronger?');
  });

  it('builds hardcore system prompts for Socratic Coach vs Direct Teacher', () => {
    const socraticSys = buildAdaptiveSystemPrompt('BASE_SYSTEM', {
      gradeLevel: 'grades-6-8',
      teachingStyle: 'socratic',
    });
    expect(socraticSys).toContain('BASE_SYSTEM');
    expect(socraticSys).toContain('HARDCORE SOCRATIC COACH RULES');
    expect(socraticSys).toContain('NEVER DO THE STUDENT\'S WORK FOR THEM');

    const directSys = buildAdaptiveSystemPrompt('BASE_SYSTEM', {
      gradeLevel: 'grades-6-8',
      teachingStyle: 'direct',
    });
    expect(directSys).toContain('DIRECT VISUAL TEACHER RULES');
    expect(directSys).not.toContain('HARDCORE SOCRATIC COACH RULES');
  });

  it('records and exports multi-grade RLHF preference JSONL including blackboard steps', () => {
    saveLearnerProfile({ gradeLevel: 'grades-3-5', teachingStyle: 'direct' });
    recordPreference({
      rating: 'up',
      mode: 'blackboard',
      prompt: 'what are basic shapes?',
      response: 'A circle is round with 0 corners, a square has 4 equal sides, and a triangle has 3 sides.',
      blackboardSteps: [
        { step: 1, title: 'The Circle', explanation: 'Round with 0 corners', elements: [] },
      ],
    });

    const jsonl = exportPreferenceDatasetJSONL();
    const row = JSON.parse(jsonl.split('\n')[0]);
    expect(row.label).toBe('preferred');
    expect(row.grade_level).toBe('grades-3-5');
    expect(row.teaching_style).toBe('direct');
    expect(row.mode).toBe('blackboard');
    expect(row.visual_steps_count).toBe(1);
  });

  it('computes pedagogical RLVR rewards and exports DPO chosen/rejected pairs', () => {
    const goodScore = computePedagogicalReward({
      response: 'Great start on your topic sentence! What concrete example could support your claim?',
      gradeLevel: 'grades-6-8',
      teachingStyle: 'socratic',
      mode: 'agent',
    });
    const badScore = computePedagogicalReward({
      response: 'Of course! Subject A connects to Context B with baseline components.',
      gradeLevel: 'grades-6-8',
      teachingStyle: 'socratic',
      mode: 'agent',
    });
    expect(goodScore).toBeGreaterThan(badScore);

    saveLearnerProfile({ gradeLevel: 'grades-6-8', teachingStyle: 'socratic' });
    recordPreferencePair({
      mode: 'agent',
      prompt: 'Check my thesis statement',
      chosen: 'Strong claim! What evidence from paragraph 2 backs it up?',
      rejected: 'Here is your rewritten essay: ...',
    });

    const dpoJsonl = exportDpoPairsJSONL();
    const pair = JSON.parse(dpoJsonl.split('\n')[0]);
    expect(pair.grade_level).toBe('grades-6-8');
    expect(pair.teaching_style).toBe('socratic');
    expect(pair.chosen[0].content).toContain('What evidence');
    expect(pair.rejected[0].content).toContain('rewritten essay');
  });
});
