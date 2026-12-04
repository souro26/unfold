import { Message } from '../types';

const MAX_MESSAGE_CHARS = 1600;
const DEFAULT_RECENT_WINDOW = 12;

/**
 * Sanitizes a stored conversation message for LLM multi-turn context,
 * preserving blackboard lesson titles when raw JSON is stripped and
 * dropping empty/streaming placeholders so upstream APIs never reject turns.
 */
export function sanitizeHistoryMessage(
  msg: Message
): { role: 'user' | 'assistant'; content: string } | null {
  if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) return null;
  if (msg.streaming) return null;

  let clean = (msg.content || '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
    .replace(/```(?:json)?[\s\S]*?```/gi, '')
    .replace(/\[(?:POINT|FOCUS):[^\]]+\]/gi, '')
    .trim();

  if (!clean && msg.blackboard_steps && msg.blackboard_steps.length > 0) {
    const titles = msg.blackboard_steps
      .map((s) => s.title)
      .filter(Boolean)
      .slice(0, 6);
    if (titles.length > 0) {
      clean = `Visual lesson covered: ${titles.join(' -> ')}`;
    }
  }

  if (!clean) return null;

  return {
    role: msg.role,
    content: clean.length > MAX_MESSAGE_CHARS ? `${clean.slice(0, MAX_MESSAGE_CHARS)}...` : clean,
  };
}

/**
 * Builds a clean, non-empty, role-alternating history array for a single chat,
 * retaining up to `maxRecent` recent messages plus a compact summary of earlier turns.
 */
export function buildConversationHistoryPayload(
  messages: Message[],
  maxRecent: number = DEFAULT_RECENT_WINDOW
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const sanitized = messages
    .map(sanitizeHistoryMessage)
    .filter((m): m is { role: 'user' | 'assistant'; content: string } => m !== null);

  if (sanitized.length === 0) return [];

  const splitIdx = Math.max(0, sanitized.length - maxRecent);
  const older = sanitized.slice(0, splitIdx);
  const recent = sanitized.slice(splitIdx);

  const combined: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  if (older.length > 0) {
    const olderTopics = older
      .filter((m) => m.role === 'user')
      .map((m) => m.content.replace(/\s+/g, ' ').slice(0, 120))
      .slice(-5);
    if (olderTopics.length > 0) {
      combined.push({
        role: 'user',
        content: `[Earlier in this chat, we discussed: ${olderTopics.join(' | ')}]`,
      });
    }
  }

  for (const turn of recent) {
    const prev = combined[combined.length - 1];
    if (prev && prev.role === turn.role) {
      prev.content = `${prev.content}\n\n${turn.content}`.slice(0, MAX_MESSAGE_CHARS * 2);
    } else {
      combined.push({ ...turn });
    }
  }

  if (combined.length > 0 && combined[0].role === 'assistant') {
    combined.unshift({ role: 'user', content: '[Continuing this chat session]' });
  }

  return combined;
}
