export interface SocraticFeedbackEntry {
  turn: number;
  kind: 'strength' | 'misconception' | 'hint_needed' | 'teach_back';
  note: string;
  timestamp: number;
}

export interface SocraticChatState {
  conversationId: string;
  checkpointIndex: number;
  turnsSinceDigest: number;
  sessionStartedAt: number;
  awaitingTeachBack: boolean;
  feedbackLog: SocraticFeedbackEntry[];
}

const STORAGE_PREFIX = 'unfold_socratic_v1:';
const DIGEST_TURN_THRESHOLD = 5; // 5-10 feedbacks -> digest + teach-back moment
const DIGEST_TIME_MS = 15 * 60 * 1000; // 15-minute milestone

export function detectStudentMisconceptionSignal(studentText: string): {
  kind: SocraticFeedbackEntry['kind'];
  guidance: string;
  feedbackNote: string;
} {
  const lower = (studentText || '').toLowerCase().trim();

  if (/\b(just tell me|give me the answer|what is the answer|solve it|do it for me)\b/.test(lower)) {
    return {
      kind: 'hint_needed',
      guidance:
        'Student asked for the direct answer. Politely refuse to spoil it, give ONE tiny concrete hint, and ask a simpler 1-step question.',
      feedbackNote: 'Requested direct answer — guided back with a micro-hint.',
    };
  }

  if (/\b(i don't know|idk|no idea|confused|lost|stuck|makes no sense|huh)\b/.test(lower)) {
    return {
      kind: 'hint_needed',
      guidance:
        'Student is stuck. Drop down one difficulty notch: validate their effort, give a 1-sentence everyday analogy, and ask an easy yes/no or A-vs-B micro-checkpoint.',
      feedbackNote: 'Hit a roadblock — scaffolded down to a simpler analogy.',
    };
  }

  if (/\b(wrong|mistake|wait|not sure|maybe|i think|because|so it's|equals|add the bottom|divide by zero)\b/.test(lower)) {
    return {
      kind: 'misconception',
      guidance:
        'Student offered a hypothesis or partial reasoning. Check for any hidden misconception: affirm what is right in their reasoning first, pinpoint the exact snag in 1 line, and ask a targeted question to test it.',
      feedbackNote: `Tested hypothesis: "${studentText.slice(0, 80)}"`,
    };
  }

  return {
    kind: 'strength',
    guidance:
      'Acknowledge the student’s input briefly, nudge one micro-step forward (2–3 lines max), and end with ONE short guiding question.',
    feedbackNote: `Progressed on checkpoint: "${studentText.slice(0, 80)}"`,
  };
}

/**
 * Per-chat Socratic Coach state machine:
 * - Micro checkpoints (one tiny step per turn)
 * - Misconception-driven feedback collection (5–10 items)
 * - Periodic Feedback Digest (every 5 turns or 15 mins) + Teach-Back requirement
 */
export class SocraticCoachEngine {
  private static instance: SocraticCoachEngine;
  private cache = new Map<string, SocraticChatState>();

  public static getInstance(): SocraticCoachEngine {
    if (!SocraticCoachEngine.instance) {
      SocraticCoachEngine.instance = new SocraticCoachEngine();
    }
    return SocraticCoachEngine.instance;
  }

  public getState(conversationId: string): SocraticChatState {
    const cached = this.cache.get(conversationId);
    if (cached) return cached;

    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${STORAGE_PREFIX}${conversationId}`);
        if (raw) {
          const parsed = JSON.parse(raw) as SocraticChatState;
          if (parsed && parsed.conversationId === conversationId) {
            this.cache.set(conversationId, parsed);
            return parsed;
          }
        }
      }
    } catch {}

    const fresh: SocraticChatState = {
      conversationId,
      checkpointIndex: 0,
      turnsSinceDigest: 0,
      sessionStartedAt: Date.now(),
      awaitingTeachBack: false,
      feedbackLog: [],
    };
    this.cache.set(conversationId, fresh);
    return fresh;
  }

  private saveState(state: SocraticChatState): void {
    this.cache.set(state.conversationId, state);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${STORAGE_PREFIX}${state.conversationId}`, JSON.stringify(state));
      }
    } catch {}
  }

  public clearChat(conversationId: string): void {
    this.cache.delete(conversationId);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${STORAGE_PREFIX}${conversationId}`);
      }
    } catch {}
  }

  /**
   * Advances the Socratic micro-checkpoint for a student turn and returns
   * strict prompt instructions (micro-checkpoint, misconception feedback, or teach-back digest).
   */
  public recordTurnAndBuildDirective(
    conversationId: string,
    studentText: string,
    now: number = Date.now()
  ): {
    directive: string;
    isDigestAndTeachBack: boolean;
    checkpointNumber: number;
    collectedFeedback: SocraticFeedbackEntry[];
  } {
    const state = this.getState(conversationId);

    // If student just completed a Teach-Back moment, celebrate & transition to next concept
    if (state.awaitingTeachBack) {
      state.feedbackLog.push({
        turn: state.checkpointIndex + 1,
        kind: 'teach_back',
        note: `Teach-back completed: "${studentText.slice(0, 90)}"`,
        timestamp: now,
      });
      if (state.feedbackLog.length > 10) {
        state.feedbackLog = state.feedbackLog.slice(-10);
      }
      state.awaitingTeachBack = false;
      state.turnsSinceDigest = 0;
      state.sessionStartedAt = now;
      state.checkpointIndex += 1;
      this.saveState(state);

      return {
        directive: `[TEACH-BACK EVALUATION — CHECKPOINT #${state.checkpointIndex}]
1. Evaluate the student's teach-back explanation in 1–2 short lines: praise what they nailed and gently fix any tiny gap.
2. Transition cleanly to the next concept/step with ONE short guiding question (max 3 lines total).`,
        isDigestAndTeachBack: false,
        checkpointNumber: state.checkpointIndex,
        collectedFeedback: [...state.feedbackLog],
      };
    }

    state.checkpointIndex += 1;
    state.turnsSinceDigest += 1;

    const signal = detectStudentMisconceptionSignal(studentText);
    state.feedbackLog.push({
      turn: state.checkpointIndex,
      kind: signal.kind,
      note: signal.feedbackNote,
      timestamp: now,
    });
    if (state.feedbackLog.length > 10) {
      state.feedbackLog = state.feedbackLog.slice(-10);
    }

    const elapsedMs = now - state.sessionStartedAt;
    const shouldTriggerDigest =
      state.turnsSinceDigest >= DIGEST_TURN_THRESHOLD || elapsedMs >= DIGEST_TIME_MS;

    if (shouldTriggerDigest) {
      state.awaitingTeachBack = true;
      this.saveState(state);

      const recentFeedback = state.feedbackLog.slice(-8);
      const feedbackBullets = recentFeedback.map((f, i) => `${i + 1}. ${f.note}`).join('\n');

      return {
        directive: `[FEEDBACK DIGEST & REQUIRED TEACH-BACK MOMENT — CHECKPOINT #${state.checkpointIndex}]
You have collected ${recentFeedback.length} feedback observations across this explanation block:
${feedbackBullets}

INSTRUCTIONS:
1. Give a crisp 2–3 line feedback summary highlighting what the student did well and any misconception they cleared up.
2. Require a TEACH-BACK MOMENT before moving to the next topic: ask the student to explain the core idea back to you in their own 1–2 sentences as if teaching a friend.`,
        isDigestAndTeachBack: true,
        checkpointNumber: state.checkpointIndex,
        collectedFeedback: recentFeedback,
      };
    }

    this.saveState(state);

    return {
      directive: `[SOCRATIC MICRO-CHECKPOINT #${state.checkpointIndex}]
- MISCONCEPTION / SIGNAL CHECK: ${signal.guidance}
- HARD FORMAT LIMIT: Write 2–3 short lines MAX, then end with ONE short guiding question (?). NO walls of text. NO final answers.`,
      isDigestAndTeachBack: false,
      checkpointNumber: state.checkpointIndex,
      collectedFeedback: [...state.feedbackLog],
    };
  }
}
