import { describe, it, expect } from 'vitest';
import { buildConversationHistoryPayload, sanitizeHistoryMessage } from '../src/utils/chatContext';
import { Message } from '../src/types';

describe('Per-Chat Context Retention (chatContext)', () => {
  it('synthesizes step titles when an assistant message only had raw JSON', () => {
    const msg: Message = {
      role: 'assistant',
      content: '```json\n{"steps":[]}\n```',
      timestamp: 1000,
      blackboard_steps: [
        { step: 1, title: 'Draw Circle', explanation: 'Start with a circle', elements: [] },
        { step: 2, title: 'Add Tangent', explanation: 'Touch at one point', elements: [] },
      ],
    };
    const sanitized = sanitizeHistoryMessage(msg);
    expect(sanitized).not.toBeNull();
    expect(sanitized!.content).toContain('Draw Circle -> Add Tangent');
  });

  it('drops empty/streaming messages so upstream APIs never receive blank turns', () => {
    const messages: Message[] = [
      { role: 'user', content: 'Hi', timestamp: 1 },
      { role: 'assistant', content: '', timestamp: 2, streaming: true },
      { role: 'assistant', content: '   ', timestamp: 3 },
      { role: 'assistant', content: 'Hello!', timestamp: 4 },
    ];
    const payload = buildConversationHistoryPayload(messages, 12);
    expect(payload).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello!' },
    ]);
  });

  it('summarizes older turns beyond the recent window and merges same-role turns', () => {
    const messages: Message[] = [];
    for (let i = 1; i <= 16; i++) {
      messages.push({ role: 'user', content: `Question ${i}`, timestamp: i * 2 });
      messages.push({ role: 'assistant', content: `Answer ${i}`, timestamp: i * 2 + 1 });
    }
    const payload = buildConversationHistoryPayload(messages, 12);
    expect(payload[0].role).toBe('user');
    expect(payload[0].content).toContain('[Earlier in this chat, we discussed:');
    expect(payload[payload.length - 1]).toEqual({ role: 'assistant', content: 'Answer 16' });

    for (let i = 1; i < payload.length; i++) {
      expect(payload[i].role).not.toBe(payload[i - 1].role);
    }
  });
});
