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
  exportAllInteractionsJSONL,
  exportDpoPairsJSONL,
  exportPreferenceDatasetJSONL,
  logInteraction,
  recordPreference,
  recordPreferencePair,
} from '../src/services/PreferenceDatasetService';
import { AgentOrchestrator } from '../src/services/AgentOrchestrator';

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
    expect(directPrompt).toContain('EXPLAIN CLEARLY (DIRECT TEACHER)');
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
    expect(report).toContain('Grades 6–8 (Guide Me)');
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

  it('auto-logs every prompt and penalizes off-topic tangent drift', () => {
    saveLearnerProfile({ gradeLevel: 'grades-3-5', teachingStyle: 'direct' });
    const onTopic = logInteraction({
      mode: 'blackboard',
      prompt: 'make a video on shapes',
      response: 'A circle is round with 0 corners, a square has 4 equal sides, and a triangle has 3 sides.',
      blackboardSteps: [
        { step: 1, title: 'Circle', explanation: 'Round', elements: [{ id: 'c1', type: 'circle', color: '#00f0ff', strokeWidth: 2, start: { x: 200, y: 200 }, radius: 50 }] },
        { step: 2, title: 'Square', explanation: '4 sides', elements: [{ id: 's1', type: 'rect', color: '#50fa7b', strokeWidth: 2, start: { x: 350, y: 150 }, width: 100, height: 100 }] },
      ],
    });
    const offTopic = logInteraction({
      mode: 'blackboard',
      prompt: 'make a video on shapes',
      response: 'Here is a tangent line and secant line on a curve.',
      blackboardSteps: [
        { step: 1, title: 'Tangent', explanation: 'Tangent line', elements: [{ id: 'p1', type: 'plot', color: '#00f0ff', strokeWidth: 2, start: { x: 100, y: 100 }, width: 400, height: 300, animateTangent: { tMin: 0, tMax: 1, speed: 1 } } as any] },
      ],
    });

    expect(onTopic.pedagogicalReward).toBeGreaterThan(offTopic.pedagogicalReward);
    const logsJsonl = exportAllInteractionsJSONL();
    expect(logsJsonl.split('\n').length).toBe(2);
  });

  it('recovers truncated JSON steps and keeps LLM Markdown audio instead of canned fallback', () => {
    const orchestrator = AgentOrchestrator.getInstance() as any;
    const pedagogy = orchestrator.deconstructPedagogy('what are numbers');
    const spatial = orchestrator.architectSpatialBlueprint(pedagogy);

    const truncatedResponse = [
      '### Step 1: Counting Dots',
      'Numbers help us count how many apples or dots we have in front of us!',
      '',
      '### Step 2: Comparing Numbers',
      'Five is bigger than two because it has more dots.',
      '',
      '```json',
      '{"steps":[{"step":1,"title":"Counting Dots","explanation":"Count the dots!","elements":[{"id":"d1","type":"circle","color":"#00f0ff","strokeWidth":2,"start":{"x":200,"y":250},"radius":20}]},',
      '{"step":2,"title":"Comparing', // truncated mid-step!
    ].join('\n');

    const parsed = orchestrator.parseAgentPlan(truncatedResponse, spatial);
    expect(parsed.steps.length).toBe(1);
    expect(parsed.steps[0].title).toBe('Counting Dots');
    expect(parsed.steps[0].explanation).toBe('Count the dots!');

    const markdownOnlyResponse = [
      '### Step 1: Meet the Circle',
      'A circle is round like a wheel with no corners!',
      '',
      '### Step 2: Meet the Square',
      'A square has four equal sides and four corners!',
    ].join('\n');

    const mdParsed = orchestrator.parseAgentPlan(markdownOnlyResponse, spatial);
    expect(mdParsed.steps.length).toBe(2);
    expect(mdParsed.steps[0].title).toBe('Meet the Circle');
    expect(mdParsed.steps[0].explanation).toContain('round like a wheel');
  });

  it('parses Flick/Latted videoQuery, visualPrompt, and captionHighlight scenes', () => {
    const orchestrator = AgentOrchestrator.getInstance() as any;
    const pedagogy = orchestrator.deconstructPedagogy('explain fractions with pizza');
    const spatial = orchestrator.architectSpatialBlueprint(pedagogy);

    const videoScriptResponse = [
      '### Step 1: Cutting a Pizza in Half',
      'Imagine you have one whole pizza and cut it right down the middle into 2 equal slices.',
      '```json',
      JSON.stringify({
        steps: [
          {
            step: 1,
            title: 'Cutting a Pizza in Half',
            explanation: 'Imagine cutting a pizza into 2 equal slices.',
            videoQuery: 'pizza slices',
            visualPrompt: 'Fresh pizza on wooden table cut into two equal halves',
            captionHighlight: '1/2 + 1/2 = 1 Whole',
          },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = orchestrator.parseAgentPlan(videoScriptResponse, spatial);
    expect(parsed.steps.length).toBe(1);
    expect(parsed.steps[0].videoQuery).toBe('pizza slices');
    expect(parsed.steps[0].visualPrompt).toContain('pizza');
    expect(parsed.steps[0].captionHighlight).toBe('1/2 + 1/2 = 1 Whole');
  });
});
