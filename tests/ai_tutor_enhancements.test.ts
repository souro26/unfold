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
import { MotionVectorRenderer, safeEvalMathExpr } from '../src/renderer-motion';
import { ScreenTeachView } from '../src/views/ScreenTeachView';
import { BlackboardView } from '../src/views/BlackboardView';
import { renderMarkdown, extractUserFacingAnswer } from '../src/utils/markdown';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';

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

  it('animates elements continuously over time and removes Restart/Scene UI elements', () => {
    const renderer = new MotionVectorRenderer();
    const orbiting = renderer.applyTimeAnimation(
      {
        id: 'p1',
        type: 'circle',
        color: '#00f0ff',
        strokeWidth: 2,
        start: { x: 550, y: 280 },
        radius: 6,
        animate: { motion: 'orbit', orbitCenter: { x: 450, y: 280 }, orbitRadius: 100, speed: 1 },
      },
      1.5
    );
    expect(orbiting.start?.x).not.toBe(550);
    expect(orbiting.start?.y).not.toBe(280);

    const sliding = renderer.applyTimeAnimation(
      {
        id: 'v1',
        type: 'arrow',
        color: '#50fa7b',
        strokeWidth: 2,
        start: { x: 100, y: 200 },
        end: { x: 200, y: 200 },
        animate: { motion: 'slide', dx: 80, dy: 0, speed: 1 },
      },
      1.5
    );
    expect(sliding.start?.x).toBeGreaterThan(100);

    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../src/index.html'), 'utf-8');
    const overlayHtml = fs.readFileSync(path.resolve(__dirname, '../src/overlay.html'), 'utf-8');
    for (const html of [indexHtml, overlayHtml]) {
      expect(html).not.toContain('videoReplayBtn');
      expect(html).not.toContain('videoSceneIndicator');
      expect(html).not.toContain('vizInspectBtn');
      expect(html).not.toContain('vizRenderModeBtn');
      expect(html).not.toContain('vizPresentation');
      expect(html).not.toContain('presentationHud');
      expect(html).not.toContain('exportMermaid');
      expect(html).not.toContain('exportExcalidraw');
      expect(html).not.toContain('exportPlantUML');
      expect(html).toContain('exportVideo');
      expect(html).toContain('exportPng');
      expect(html).toContain('exportManim');
      expect(html).toContain('videoDownloadBtn');
    }

    expect(safeEvalMathExpr('x^2 + 2*x + 1', 3)).toBe(16);
    expect(safeEvalMathExpr('sin(pi / 2)', 0)).toBeCloseTo(1, 5);
    expect(safeEvalMathExpr('sqrt(16) - abs(-3)', 0)).toBe(1);
  });

  it('toggles ScreenTeachView between Manual (wait for prompt) and Auto (teach on screen change)', () => {
    const dom = new JSDOM(`<!DOCTYPE html><body>
      <div id="screenTeachContainer">
        <video id="screenTeachVideo"></video>
        <div id="screenTeachStatusPill">
          <span id="screenTeachStatusDot"></span>
          <span id="screenTeachStatusText">Observing Screen</span>
          <button id="screenTeachAutoBtn">🤫 Manual</button>
          <button id="screenTeachExplainBtn">✦ Explain</button>
          <button id="screenTeachCallBtn">📞 Call</button>
          <button id="screenTeachCallDoneBtn" class="hidden"></button>
          <button id="screenTeachChangeBtn"></button>
          <button id="screenTeachBannerCollapseBtn" class="hidden"></button>
          <div id="screenTeachBannerBody" class="hidden"></div>
          <input id="screenTeachAskInput" />
        </div>
      </div>
    </body>`);

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window as any;

    try {
      const view = new ScreenTeachView({ onExit: () => {} });
      expect(view.isAutoMode()).toBe(false);

      const autoBtn = dom.window.document.getElementById('screenTeachAutoBtn') as HTMLButtonElement;
      autoBtn.click();
      expect(view.isAutoMode()).toBe(true);
      expect(autoBtn.textContent).toBe('⚡ Auto');
      expect(dom.window.document.getElementById('screenTeachStatusText')?.textContent).toBe('Auto-Watching (Live)');

      autoBtn.click();
      expect(view.isAutoMode()).toBe(false);
      expect(autoBtn.textContent).toBe('🤫 Manual');
      expect(dom.window.document.getElementById('screenTeachStatusText')?.textContent).toBe('Manual (Wait for Prompt)');
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  });

  it('persists blackboard_steps on Message and restores latest video JSON from chat history', () => {
    const mainTs = fs.readFileSync(path.resolve(__dirname, '../src/main.ts'), 'utf-8');
    expect(mainTs).toContain('extractLatestVideoSteps');
    expect(mainTs).toContain('recoverPartialSteps');
    expect(mainTs).toContain('assistantMsg.blackboard_steps = result.plan.steps');
  });

  it('seeks narration to later sentences when scrubbing to different parts of a video', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body>
      <div id="vizOverlay"><canvas id="vizCanvas"></canvas>
        <div id="videoStreamBar"><div id="videoSubtitles"><span id="videoSubtitlesText"></span></div>
          <span id="videoCurrentTime"></span><span id="videoTotalTime"></span>
          <input id="videoScrubber" type="range" /><div id="videoProgressFill"></div>
          <button id="videoPlayPauseBtn"><span id="videoPlayLabel"></span><svg id="videoPlayIcon"></svg></button>
          <button id="videoSpeedBtn"></button><button id="videoMuteBtn"></button>
          <input id="videoVolumeSlider" type="range" value="100" />
        </div>
        <div id="vizTitle"></div><div id="vizDescription"></div>
      </div>
    </body>`);

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window as any;

    try {
      const bb = new BlackboardView();
      await bb.open([
        {
          step: 1,
          title: 'Core Concepts in Action',
          explanation: 'Tangent touches a circle at one point P.',
          narration:
            'Core Concepts in Action begins here. Second we mark point P on the curve. Third we rotate the tangent line.',
          elements: [],
        },
      ]);

      const total = bb.getVideoTotalDuration();
      bb.seekToTime(0);
      expect(bb.getSpeakableSliceForCurrentTime()).toContain('Core Concepts in Action');

      bb.seekToTime(total * 0.5);
      const midSlice = bb.getSpeakableSliceForCurrentTime();
      expect(midSlice).not.toContain('Core Concepts in Action');
      expect(midSlice).toContain('Second we mark point P');

      bb.seekToTime(total * 0.85);
      const endSlice = bb.getSpeakableSliceForCurrentTime();
      expect(endSlice).not.toContain('Core Concepts in Action');
      expect(endSlice).toContain('Third we rotate the tangent line');
      bb.close();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }

    const unclosed = renderMarkdown('Lesson:\n```json\n{"steps":[{"step":1,"title":"A"}]}');
    expect(unclosed).toContain('code-block-wrapper');
    expect(unclosed).toContain('json');

    expect(typeof SpeechService.getMediaAudioStream).toBe('function');

    const rawAgentOutput = `<reasoning>Internal spatial plan here</reasoning>\n### Step 1: Circle Basics\nA circle is every point at distance r from center O.\n\n\`\`\`json\n{"steps":[{"step":1,"title":"Circle","elements":[]}]}\n\`\`\`\n[POINT:100,200:center]`;
    const clean = extractUserFacingAnswer(rawAgentOutput);
    expect(clean).toContain('A circle is every point at distance r from center O.');
    expect(clean).not.toContain('Internal spatial plan');
    expect(clean).not.toContain('"steps"');
    expect(clean).not.toContain('[POINT:');

    // Also hides unclosed streaming <reasoning>
    expect(extractUserFacingAnswer('<reasoning>Still thinking...')).toBe('');
  });
});
