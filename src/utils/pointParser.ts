/**
 * pointParser.ts — [POINT:x,y:label:screenN] & [FOCUS:element_id:label] Tag Parser
 *
 * `[POINT:...]` parsing adapted from Clicky's CompanionManager.swift
 * `parsePointingCoordinates` (MIT License, Copyright (c) 2026 Farza).
 */

export interface ScreenPointTarget {
  x: number;
  y: number;
  label?: string;
  screenNumber?: number;
}

export interface BlackboardFocusTarget {
  elementId: string;
  label?: string;
}

export interface PointingParseResult {
  /** Response text with all [POINT:...] and [FOCUS:...] tags stripped. */
  cleanText: string;
  /** Parsed screen pixel target, or null if [POINT:none] or absent. */
  point: ScreenPointTarget | null;
  /** Parsed blackboard element target, or null if absent. */
  focus: BlackboardFocusTarget | null;
  /** True if [POINT:none] was explicitly emitted. */
  hasNoneTag: boolean;
}

const POINT_TAG_REGEX =
  /\[POINT:(?:(none)|(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?::([^\]:\n][^\]:\n]*?))?(?::screen(\d+))?)\]/gi;

const FOCUS_TAG_REGEX =
  /\[FOCUS:([a-zA-Z0-9_-]+)(?::([^\]:\n][^\]:\n]*?))?\]/gi;

/**
 * Parses [POINT:x,y:label:screenN], [POINT:none], and [FOCUS:element_id:label] tags
 * from an AI response, returning the cleaned text and the latest parsed targets.
 */
export function parsePointingTags(responseText: string): PointingParseResult {
  let point: ScreenPointTarget | null = null;
  let focus: BlackboardFocusTarget | null = null;
  let hasNoneTag = false;

  const withoutPoint = responseText.replace(
    POINT_TAG_REGEX,
    (_full, noneMarker, xStr, yStr, labelStr, screenStr) => {
      if (noneMarker) {
        hasNoneTag = true;
        point = null;
        return '';
      }
      const x = Number(xStr);
      const y = Number(yStr);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        point = {
          x,
          y,
          label: labelStr ? String(labelStr).trim() : undefined,
          screenNumber: screenStr ? Number(screenStr) : undefined,
        };
        hasNoneTag = false;
      }
      return '';
    }
  );

  const cleanText = withoutPoint
    .replace(FOCUS_TAG_REGEX, (_full, elementId, labelStr) => {
      if (elementId) {
        focus = {
          elementId: String(elementId).trim(),
          label: labelStr ? String(labelStr).trim() : undefined,
        };
      }
      return '';
    })
    .replace(/[ \t]+\n/g, '\n')
    .trim();

  return {
    cleanText,
    point,
    focus,
    hasNoneTag,
  };
}

/**
 * Strips any complete or trailing incomplete [POINT:...] / [FOCUS:...] tags
 * before sending text to TTS or live subtitles.
 */
export function stripPointingTagsForSpeech(text: string): string {
  return text
    .replace(POINT_TAG_REGEX, '')
    .replace(FOCUS_TAG_REGEX, '')
    .replace(/\[(?:POINT|FOCUS):[^\]]*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts newly completed speakable sentences from an accumulating LLM stream,
 * ignoring <reasoning> blocks, ```json code fences, and [POINT]/[FOCUS] tags.
 */
export function extractSpeakableSentences(
  accumulatedRaw: string,
  spokenCharOffset: number
): { sentences: string[]; nextOffset: number } {
  // Remove complete and in-progress <reasoning> and ```...``` blocks
  const withoutReasoning = accumulatedRaw
    .replace(/<(?:reasoning|thought)>[\s\S]*?<\/(?:reasoning|thought)>/gi, ' ')
    .replace(/<(?:reasoning|thought)>[\s\S]*$/gi, ' ');
  const withoutCode = withoutReasoning
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/```[\s\S]*$/g, ' ');
  const clean = stripPointingTagsForSpeech(withoutCode);

  if (clean.length <= spokenCharOffset) {
    return { sentences: [], nextOffset: spokenCharOffset };
  }

  const slice = clean.slice(spokenCharOffset);
  const sentences: string[] = [];
  let consumed = 0;

  const sentenceRegex = /[^.!?]+[.!?]+(?:\s+|$)/g;
  let match: RegExpExecArray | null;
  while ((match = sentenceRegex.exec(slice)) !== null) {
    const s = match[0].trim();
    if (s.length >= 3) {
      sentences.push(s);
    }
    consumed = match.index + match[0].length;
  }

  return {
    sentences,
    nextOffset: spokenCharOffset + consumed,
  };
}
