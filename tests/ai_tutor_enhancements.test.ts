import { describe, it, expect, vi } from 'vitest';
import { latexToReadable, latexToSpoken } from '../src/utils/mathFormat';
import { SpeechService } from '../src/services/speech';
import {
  UNFOLD_SYSTEM_PROMPT,
  UNFOLD_VISION_SYSTEM_PROMPT,
  UNFOLD_CALL_SYSTEM_PROMPT,
  buildScreenTeachInstruction,
} from '../src/services/prompts';
import { ScreenChangeDetector, RepetitionFilter } from '../src/services/ScreenChangeDetector';
import { SessionMemory } from '../src/services/SessionMemory';
import { CallManager, isEndCallCommand } from '../src/services/CallManager';

describe('AI-Tutor adaptations', () => {
  it('converts LaTeX math into readable Unicode and natural spoken English', () => {
    expect(latexToReadable('$A \\cap A^\\prime = \\emptyset$')).toContain('∩');
    expect(latexToReadable('$\\frac{a}{b} + \\sqrt{x^2}$')).toBe('(a/b) + √(x²)');
    expect(latexToReadable('$x_1 \\leq y_2 \\neq 0$')).toBe('x₁ ≤ y₂ ≠ 0');

    const spoken = latexToSpoken('Consider $\\frac{a}{b} = \\sqrt{x^2}$ and $A \\cap B = \\emptyset$');
    expect(spoken).toContain('a over b');
    expect(spoken).toContain('square root of x squared');
    expect(spoken).toContain('intersect');
    expect(spoken).toContain('empty set');
    expect(spoken).not.toContain('$');
    expect(spoken).not.toContain('\\');

    const ttsReady = SpeechService.parseSSML('Notice $\\pi r^2$ and $\\alpha \\leq \\beta$!');
    expect(ttsReady).toContain('pi r squared');
    expect(ttsReady).toContain('alpha less than or equal to beta');
  });

  it('enforces zero-filler, zero-narration prompts and builds change-level instructions', () => {
    expect(UNFOLD_SYSTEM_PROMPT).toContain('ZERO FILLER / ZERO SCREEN NARRATION');
    expect(UNFOLD_VISION_SYSTEM_PROMPT).toContain('NEVER narrate what is visually on screen');
    expect(UNFOLD_CALL_SYSTEM_PROMPT).toContain('live voice call');

    expect(
      buildScreenTeachInstruction({ changeLevel: 'major', appSwitched: true, activeApp: 'Code.exe' })
    ).toContain('ACTIVE APPLICATION: Code.exe');
    expect(
      buildScreenTeachInstruction({ changeLevel: 'minor', userQuestion: 'Why does this loop?' })
    ).toContain('The student asked: "Why does this loop?"');
  });

  it('detects screen frame changes and prevents repetition filter stalls on minor updates', () => {
    const detector = new ScreenChangeDetector();
    const width = 32;
    const height = 18;
    const black = new Uint8ClampedArray(width * height * 4);
    const bright = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const val = y < height / 2 ? 240 : 20;
        bright[idx] = val;
        bright[idx + 1] = val;
        bright[idx + 2] = val;
        bright[idx + 3] = 255;
        black[idx + 3] = 255;
      }
    }

    expect(detector.evaluateRgba(black, width, height).level).toBe('major');
    expect(detector.evaluateRgba(black, width, height).level).toBe('none');
    expect(detector.evaluateRgba(bright, width, height).level).toBe('major');

    detector.forceReset();
    expect(detector.evaluateRgba(bright, width, height).level).toBe('major');

    const filter = new RepetitionFilter();
    expect(filter.shouldExplain({ contentText: 'Slide 1', changeLevel: 'major' })).toEqual({
      shouldExplain: true,
      isIncremental: false,
    });
    expect(filter.shouldExplain({ contentText: 'Slide 1', changeLevel: 'moderate' })).toEqual({
      shouldExplain: false,
      isIncremental: false,
    });
    expect(
      filter.shouldExplain({ contentText: 'Slide 1', changeLevel: 'minor', skipDedup: true })
    ).toEqual({
      shouldExplain: true,
      isIncremental: true,
    });
  });

  it('maintains bounded rolling session memory for lecture continuity', () => {
    const memory = new SessionMemory(2);
    memory.addTurn({
      changeLevel: 'major',
      screenText: 'Circle definition',
      explanation: 'A circle is all points equidistant from center O.',
      triggerType: 'auto',
      topicHint: 'Circles',
    });
    memory.addTurn({
      changeLevel: 'moderate',
      screenText: 'Tangent line',
      explanation: 'A tangent touches the circle at exactly one point.',
      triggerType: 'auto',
      topicHint: 'Tangents',
    });
    memory.addTurn({
      changeLevel: 'major',
      screenText: 'Secant line',
      explanation: 'A secant cuts through two points.',
      triggerType: 'auto',
      topicHint: 'Secants',
    });

    expect(memory.getSlideCount()).toBe(3);
    expect(memory.getLastExplanation()).toBe('A secant cuts through two points.');
    const ctx = memory.formatPromptContext();
    expect(ctx).toContain('Subject area: Circles');
    expect(ctx).toContain('Last topic: Secants');
    expect(ctx).not.toContain('equidistant from center O');
  });

  it('supports hands-free Voice Call state transitions, voice hang-up, and barge-in', async () => {
    expect(isEndCallCommand('goodbye')).toBe(true);
    expect(isEndCallCommand('End the call!')).toBe(true);
    expect(isEndCallCommand('explain derivatives')).toBe(false);

    const states: string[] = [];
    let endedByVoice = false;
    const mockVoiceInput = {
      isActive: vi.fn(() => true),
      start: vi.fn(async () => {}),
      stopAndGetTranscript: vi.fn(async () => 'What is a tangent?'),
    } as any;

    vi.spyOn(SpeechService, 'speak').mockImplementation(async (_text, opts) => {
      opts?.onEnd?.();
    });
    vi.spyOn(SpeechService, 'stop').mockImplementation(() => {});

    const call = new CallManager(
      {
        onStateChange: (s) => states.push(s),
        onCallEndedByVoice: () => {
          endedByVoice = true;
        },
        onAskQuestion: async (q) => `A tangent touches at one point (${q}).`,
      },
      mockVoiceInput
    );

    await call.startCall();
    expect(call.isActive()).toBe(true);
    expect(call.getState()).toBe('listening');

    await call.flushUserSpeech();
    expect(states).toContain('thinking');
    expect(states).toContain('speaking');
    expect(call.getState()).toBe('listening');

    await call.sendText('goodbye');
    expect(endedByVoice).toBe(true);
    expect(call.isActive()).toBe(false);
    expect(call.getState()).toBe('idle');
  });
});
