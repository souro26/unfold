/**
 * Rolling Session Memory
 *
 * Adapted from Jasondaou1/AI-Tutor (`core/session_memory.py`).
 * Maintains a bounded sliding window of recent teaching turns, slide/scene counts,
 * and subject hints so multi-turn explanations stay coherent without bloating prompts.
 */

import type { ChangeLevel } from './ScreenChangeDetector';

export interface SessionTurn {
  timestamp: string;
  changeLevel: ChangeLevel;
  screenText: string;
  explanation: string;
  triggerType: 'auto' | 'user_question' | 'repeat_request';
  topicHint: string;
}

export class SessionMemory {
  private readonly windowSize: number;
  private turns: SessionTurn[] = [];
  private slideCount = 0;
  private subjectHint = '';

  constructor(windowSize = 8) {
    this.windowSize = Math.max(1, windowSize);
  }

  public addTurn(params: {
    changeLevel: ChangeLevel;
    screenText: string;
    explanation: string;
    triggerType: 'auto' | 'user_question' | 'repeat_request';
    topicHint?: string;
  }): void {
    const topicHint = (params.topicHint || '').trim();
    if (params.changeLevel === 'major' || params.changeLevel === 'moderate') {
      this.slideCount += 1;
    }

    this.turns.push({
      timestamp: new Date().toISOString(),
      changeLevel: params.changeLevel,
      screenText: params.screenText,
      explanation: params.explanation,
      triggerType: params.triggerType,
      topicHint,
    });

    if (this.turns.length > this.windowSize) {
      this.turns.shift();
    }

    if (topicHint && !this.subjectHint) {
      this.subjectHint = topicHint;
    }
  }

  public getRecentSummaries(n = 3): string {
    const recent = this.turns.slice(-n);
    if (recent.length === 0) return '';
    return recent
      .map(
        (t, idx) =>
          `[Slide/screen ${idx + 1} ago — ${t.topicHint || 'unknown topic'}]:\n${t.explanation.slice(0, 400)}`
      )
      .join('\n\n');
  }

  public formatPromptContext(): string {
    const parts: string[] = [];
    if (this.subjectHint) {
      parts.push(`Subject area: ${this.subjectHint}`);
    }
    parts.push(`Slides/screens covered so far: ${this.slideCount}`);
    if (this.turns.length > 0) {
      const last = this.turns[this.turns.length - 1];
      parts.push(`Last topic: ${last.topicHint || 'not identified'}`);
    }
    const summaries = this.getRecentSummaries(3);
    if (summaries) {
      parts.push(`Recent explanations:\n${summaries}`);
    }
    return parts.join('\n');
  }

  public setSubject(subject: string): void {
    this.subjectHint = subject.trim();
  }

  public getSlideCount(): number {
    return this.slideCount;
  }

  public getTurns(): SessionTurn[] {
    return [...this.turns];
  }

  public getLastExplanation(): string {
    if (this.turns.length === 0) return '';
    return this.turns[this.turns.length - 1].explanation;
  }

  public reset(): void {
    this.turns = [];
    this.slideCount = 0;
    this.subjectHint = '';
  }
}
