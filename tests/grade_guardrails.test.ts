import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  computeFleschKincaidGrade,
  detectBeyondGradeLevel,
  detectSubject,
  findDeterministicGradeViolations,
  formatGradeHardSystemPrompt,
  formatTeachingModeHardPrompt,
  isAffirmativeContinueReply,
} from '../src/services/GradeCurriculum';
import { verifyResponseWithSubagent } from '../src/services/GradeVerifierSubagent';
import { StreamClient } from '../src/services/StreamClient';

describe('Hard Grade & Subject System Prompts + Internal Verifier Subagent', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('generates distinct, strict hard system prompts per grade level and subject', () => {
    const math35 = formatGradeHardSystemPrompt(
      { gradeLevel: 'grades-3-5', teachingStyle: 'socratic' },
      'Explain a circle'
    );
    const math912 = formatGradeHardSystemPrompt(
      { gradeLevel: 'grades-9-12', teachingStyle: 'socratic' },
      'Explain a circle'
    );
    const csCollege = formatGradeHardSystemPrompt(
      { gradeLevel: 'college-adult', teachingStyle: 'direct' },
      'Explain recursion and big-o'
    );

    expect(detectSubject('Explain a circle')).toBe('mathematics');
    expect(detectSubject('Explain recursion and big-o')).toBe('computer-science');

    expect(math35).toContain('GRADES 3–5');
    expect(math35).toContain('STRICTLY FORBIDDEN');
    expect(math35).toContain('NO algebra variables');
    expect(math912).toContain('GRADES 9–12');
    expect(math912).toContain('(x-h)^2+(y-k)^2=r^2');
    expect(csCollege).toContain('COLLEGE / PRO');
    expect(csCollege).toContain('asymptotic bounds');
  });

  it('detects higher-grade questions asked to a lower grade and recognizes affirmative follow-ups', () => {
    const calcFor3rd = detectBeyondGradeLevel('Explain derivatives and calculus', 'grades-3-5');
    expect(calcFor3rd.isBeyond).toBe(true);
    expect(calcFor3rd.requiredGrade).toBe('grades-9-12');

    const calcFor10th = detectBeyondGradeLevel('Explain derivatives and calculus', 'grades-9-12');
    expect(calcFor10th.isBeyond).toBe(false);

    const pizzaFor3rd = detectBeyondGradeLevel('Explain fractions with pizza slices', 'grades-3-5');
    expect(pizzaFor3rd.isBeyond).toBe(false);

    expect(isAffirmativeContinueReply('yes')).toBe(true);
    expect(isAffirmativeContinueReply('Continue please!')).toBe(false);
    expect(isAffirmativeContinueReply('teach me anyway')).toBe(true);
  });

  it('Internal Verification Subagent rewrites non-compliant drafts before showing to user', async () => {
    const streamSpy = vi
      .spyOn(StreamClient.getInstance(), 'streamChat')
      .mockResolvedValueOnce(
        JSON.stringify({
          pass: false,
          violations: ['Used algebraic equation (x-h)^2+(y-k)^2=r^2 for Grades 3-5'],
          revisedResponse:
            'Picture a bicycle wheel! Every spoke goes from the center hub to the rubber rim at the exact same length.',
        })
      );

    const result = await verifyResponseWithSubagent({
      prompt: 'What is a circle?',
      draftResponse: 'A circle is the locus of points satisfying (x-h)^2 + (y-k)^2 = r^2.',
      profile: { gradeLevel: 'grades-3-5', teachingStyle: 'direct' },
    });

    expect(streamSpy).toHaveBeenCalledTimes(1);
    expect(result.passed).toBe(false);
    expect(result.verifiedBySubagent).toBe(true);
    expect(result.finalResponse).toContain('bicycle wheel');
    expect(result.finalResponse).not.toContain('(x-h)^2');
  });

  it('Internal Verification Subagent passes compliant drafts untouched', async () => {
    vi.spyOn(StreamClient.getInstance(), 'streamChat').mockResolvedValueOnce(
      JSON.stringify({ pass: true, violations: [] })
    );

    const draft = 'Think of a pizza! Every slice tip meets right at the center.';
    const result = await verifyResponseWithSubagent({
      prompt: 'What is a circle?',
      draftResponse: draft,
      profile: { gradeLevel: 'grades-3-5', teachingStyle: 'direct' },
    });

    expect(result.passed).toBe(true);
    expect(result.finalResponse).toBe(draft);
  });

  it('deterministic pre-filter catches high Flesch-Kincaid grade, forbidden notation, and missing Socratic question', () => {
    const denseText =
      'The instantaneous rate of change of a differentiable function f(x) with respect to the independent variable is computed via the derivative dy/dx using formal limit definitions and asymptotic approximations.';
    const fk = computeFleschKincaidGrade(denseText);
    expect(fk.grade).toBeGreaterThan(10);

    const violations = findDeterministicGradeViolations(denseText, {
      gradeLevel: 'grades-3-5',
      teachingStyle: 'socratic',
    });
    expect(violations.some((v) => v.includes('Flesch-Kincaid'))).toBe(true);
    expect(violations.some((v) => v.includes('forbidden in Grades 3–5'))).toBe(true);
    expect(violations.some((v) => v.includes('guiding question'))).toBe(true);
  });

  it('generates hard mode+subject contracts and catches Guide Me / Explain Clearly mode violations', () => {
    const guideMeMath = formatTeachingModeHardPrompt(
      { gradeLevel: 'grades-6-8', teachingStyle: 'socratic' },
      'Solve 2x + 3 = 7'
    );
    const explainClearlyCs = formatTeachingModeHardPrompt(
      { gradeLevel: 'grades-6-8', teachingStyle: 'direct' },
      'Explain a for loop in python'
    );

    expect(guideMeMath).toContain('GUIDE ME');
    expect(guideMeMath).toContain('NEVER SPOIL THE FINAL ANSWER');
    expect(guideMeMath).toContain('MATH GUIDE-ME');

    expect(explainClearlyCs).toContain('EXPLAIN CLEARLY');
    expect(explainClearlyCs).toContain('CS EXPLAIN-CLEARLY');

    const spoilerViolations = findDeterministicGradeViolations(
      'Great start! The final answer is 42. Try another one? Or maybe check step 2? What about step 3?',
      { gradeLevel: 'grades-6-8', teachingStyle: 'socratic' }
    );
    expect(spoilerViolations.some((v) => v.includes('must not spoil'))).toBe(true);
    expect(spoilerViolations.some((v) => v.includes('stacked questions'))).toBe(true);

    const terseDirectViolations = findDeterministicGradeViolations('Look at step 1.', {
      gradeLevel: 'grades-6-8',
      teachingStyle: 'direct',
    });
    expect(terseDirectViolations.some((v) => v.includes('Explain Clearly mode'))).toBe(true);
  });
});
