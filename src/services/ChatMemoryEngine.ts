import { Message } from '../types';
import { sanitizeHistoryMessage } from '../utils/chatContext';

export interface ChatLongTermFact {
  id: string;
  text: string;
  keywords: string[];
  createdAt: number;
}

export interface ChatMemoryRecord {
  conversationId: string;
  compactedSummary: string;
  compactedUpToCount: number;
  longTermFacts: ChatLongTermFact[];
  topicsCovered: string[];
  updatedAt: number;
}

export interface ChatPromptMemoryBundle {
  memorySystemBlock: string;
  shortTermMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  stats: {
    totalMessages: number;
    shortTermCount: number;
    compactedCount: number;
    longTermFactCount: number;
  };
}

const STORAGE_PREFIX = 'unfold_chat_memory_v1:';
const SHORT_TERM_MAX_MESSAGES = 8;
const SHORT_TERM_CHAR_BUDGET = 6000;
const MAX_COMPACTED_SUMMARY_CHARS = 1600;
const MAX_LONG_TERM_FACTS = 32;

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'for', 'to', 'of',
  'in', 'with', 'that', 'this', 'it', 'as', 'by', 'from', 'be', 'are', 'was',
  'were', 'can', 'could', 'would', 'should', 'what', 'how', 'why', 'when',
  'where', 'who', 'explain', 'teach', 'me', 'about', 'you', 'your', 'my', 'i',
]);

function extractKeywords(text: string): string[] {
  const words = (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return Array.from(new Set(words)).slice(0, 14);
}

function extractAtomicFactsFromTurn(msg: { role: 'user' | 'assistant'; content: string }, idx: number): ChatLongTermFact[] {
  const clean = msg.content.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 18);

  const picked: string[] = [];
  if (msg.role === 'user') {
    picked.push(`Student asked: ${clean.slice(0, 180)}`);
  } else {
    // Prefer sentences with definitions, takeaways, or core explanations
    const salient = sentences.filter((s) =>
      /\b(means|defined as|because|remember|key|takeaway|formula|rule|always|never|touches|equals)\b/i.test(s)
    );
    const chosen = (salient.length > 0 ? salient : sentences).slice(0, 2);
    for (const s of chosen) {
      picked.push(`Covered: ${s.slice(0, 200)}`);
    }
  }

  return picked.map((text, subIdx) => ({
    id: `fact_${idx}_${subIdx}`,
    text,
    keywords: extractKeywords(text),
    createdAt: Date.now(),
  }));
}

/**
 * Per-chat isolated memory engine implementing:
 * 1. Short-Term Memory: recent working window within a strict char/turn budget
 * 2. Context Compaction / Squeezing: rolling compression of evicted older turns
 * 3. Long-Term Memory: atomic fact & concept extraction with per-chat retrieval
 *
 * Strictly scoped to a single `conversationId` — zero overlap across chats.
 */
export class ChatMemoryEngine {
  private static instance: ChatMemoryEngine;
  private cache = new Map<string, ChatMemoryRecord>();

  public static getInstance(): ChatMemoryEngine {
    if (!ChatMemoryEngine.instance) {
      ChatMemoryEngine.instance = new ChatMemoryEngine();
    }
    return ChatMemoryEngine.instance;
  }

  private getEmptyRecord(conversationId: string): ChatMemoryRecord {
    return {
      conversationId,
      compactedSummary: '',
      compactedUpToCount: 0,
      longTermFacts: [],
      topicsCovered: [],
      updatedAt: Date.now(),
    };
  }

  public loadRecord(conversationId: string): ChatMemoryRecord {
    const cached = this.cache.get(conversationId);
    if (cached) return cached;

    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${STORAGE_PREFIX}${conversationId}`);
        if (raw) {
          const parsed = JSON.parse(raw) as ChatMemoryRecord;
          if (parsed && parsed.conversationId === conversationId) {
            this.cache.set(conversationId, parsed);
            return parsed;
          }
        }
      }
    } catch {}

    const fresh = this.getEmptyRecord(conversationId);
    this.cache.set(conversationId, fresh);
    return fresh;
  }

  private saveRecord(record: ChatMemoryRecord): void {
    record.updatedAt = Date.now();
    this.cache.set(record.conversationId, record);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${STORAGE_PREFIX}${record.conversationId}`, JSON.stringify(record));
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
   * Synchronizes short-term eviction, context squeezing/compaction, and long-term
   * atomic fact extraction for this specific chat.
   */
  public syncAndBuildPromptMemory(
    conversationId: string,
    messages: Message[],
    currentQuery: string = ''
  ): ChatPromptMemoryBundle {
    const sanitized = messages
      .map(sanitizeHistoryMessage)
      .filter((m): m is { role: 'user' | 'assistant'; content: string } => m !== null);

    const record = this.loadRecord(conversationId);

    // 1. Short-Term Memory: keep newest turns within both message count and char budget
    const shortTerm: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    let usedChars = 0;
    for (let i = sanitized.length - 1; i >= 0; i--) {
      const turn = sanitized[i];
      if (shortTerm.length >= SHORT_TERM_MAX_MESSAGES) break;
      if (shortTerm.length >= 2 && usedChars + turn.content.length > SHORT_TERM_CHAR_BUDGET) break;
      shortTerm.unshift({ ...turn });
      usedChars += turn.content.length;
    }

    const evictedCount = Math.max(0, sanitized.length - shortTerm.length);

    // 2. Context Compaction / Squeezing for any newly evicted older turns
    if (evictedCount > record.compactedUpToCount) {
      const newlyEvicted = sanitized.slice(record.compactedUpToCount, evictedCount);
      const squeezedSegments: string[] = record.compactedSummary ? [record.compactedSummary] : [];

      for (let i = 0; i < newlyEvicted.length; i++) {
        const turn = newlyEvicted[i];
        const globalIdx = record.compactedUpToCount + i;
        const snippet = turn.content.replace(/\s+/g, ' ').trim().slice(0, 140);
        squeezedSegments.push(`${turn.role === 'user' ? 'Student' : 'Tutor'}: ${snippet}`);

        // Extract long-term atomic facts from evicted turns
        const newFacts = extractAtomicFactsFromTurn(turn, globalIdx);
        for (const fact of newFacts) {
          if (!record.longTermFacts.some((f) => f.text === fact.text)) {
            record.longTermFacts.push(fact);
          }
        }
        if (turn.role === 'user') {
          const topicTag = snippet.slice(0, 48);
          if (topicTag && !record.topicsCovered.includes(topicTag)) {
            record.topicsCovered.push(topicTag);
          }
        }
      }

      // Trim long-term facts & compacted summary to bounded sizes
      if (record.longTermFacts.length > MAX_LONG_TERM_FACTS) {
        record.longTermFacts = record.longTermFacts.slice(-MAX_LONG_TERM_FACTS);
      }
      if (record.topicsCovered.length > 12) {
        record.topicsCovered = record.topicsCovered.slice(-12);
      }

      let combinedSummary = squeezedSegments.join(' | ');
      if (combinedSummary.length > MAX_COMPACTED_SUMMARY_CHARS) {
        combinedSummary = `...${combinedSummary.slice(-MAX_COMPACTED_SUMMARY_CHARS + 3)}`;
      }
      record.compactedSummary = combinedSummary;
      record.compactedUpToCount = evictedCount;
      this.saveRecord(record);
    } else if (sanitized.length > 0) {
      // Also index recent salient facts into long-term memory without evicting short-term
      const latestTurn = sanitized[sanitized.length - 1];
      const latestFacts = extractAtomicFactsFromTurn(latestTurn, sanitized.length - 1);
      let changed = false;
      for (const fact of latestFacts) {
        if (!record.longTermFacts.some((f) => f.text === fact.text)) {
          record.longTermFacts.push(fact);
          changed = true;
        }
      }
      if (record.longTermFacts.length > MAX_LONG_TERM_FACTS) {
        record.longTermFacts = record.longTermFacts.slice(-MAX_LONG_TERM_FACTS);
        changed = true;
      }
      if (changed) this.saveRecord(record);
    }

    // 3. Long-Term Memory Retrieval (relevance-scored for currentQuery within THIS chat)
    const queryKeywords = extractKeywords(currentQuery);
    const scoredFacts = record.longTermFacts
      .map((fact) => {
        const overlap = queryKeywords.filter((kw) => fact.keywords.includes(kw)).length;
        return { fact, score: overlap };
      })
      .sort((a, b) => b.score - a.score || b.fact.createdAt - a.fact.createdAt)
      .slice(0, 5)
      .map((item) => item.fact.text);

    // 4. Role-alternating Short-Term Message Array
    const normalizedShortTerm: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const turn of shortTerm) {
      const prev = normalizedShortTerm[normalizedShortTerm.length - 1];
      if (prev && prev.role === turn.role) {
        prev.content = `${prev.content}\n\n${turn.content}`;
      } else {
        normalizedShortTerm.push({ ...turn });
      }
    }
    if (normalizedShortTerm.length > 0 && normalizedShortTerm[0].role === 'assistant') {
      normalizedShortTerm.unshift({ role: 'user', content: '[Continuing this chat]' });
    }

    // 5. Build System Memory Block (strictly for this chat only)
    const blockParts: string[] = [];
    if (record.compactedSummary) {
      blockParts.push(`COMPACTED EARLIER CONTEXT (THIS CHAT ONLY): ${record.compactedSummary}`);
    }
    if (scoredFacts.length > 0) {
      blockParts.push(`LONG-TERM CHAT MEMORY FACTS:\n- ${scoredFacts.join('\n- ')}`);
    }

    return {
      memorySystemBlock: blockParts.join('\n\n'),
      shortTermMessages: normalizedShortTerm,
      stats: {
        totalMessages: sanitized.length,
        shortTermCount: normalizedShortTerm.length,
        compactedCount: record.compactedUpToCount,
        longTermFactCount: record.longTermFacts.length,
      },
    };
  }
}
