import { describe, it, expect } from 'vitest';
import { buildConversationHistoryPayload, sanitizeHistoryMessage } from '../src/utils/chatContext';
import { ChatMemoryEngine } from '../src/services/ChatMemoryEngine';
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

  it('ChatMemoryEngine maintains isolated short-term, compacted, and long-term memory per chat with zero overlap', () => {
    const engine = ChatMemoryEngine.getInstance();
    engine.clearChat('chat_a');
    engine.clearChat('chat_b');

    const chatAMessages: Message[] = [];
    for (let i = 1; i <= 12; i++) {
      chatAMessages.push({
        role: 'user',
        content: `Explain photosynthesis stage ${i} and chlorophyll light absorption`,
        timestamp: i * 2,
      });
      chatAMessages.push({
        role: 'assistant',
        content: `Photosynthesis stage ${i} means plants convert sunlight into chemical energy because chlorophyll absorbs light.`,
        timestamp: i * 2 + 1,
      });
    }

    const bundleA = engine.syncAndBuildPromptMemory('chat_a', chatAMessages, 'How does chlorophyll work?');
    expect(bundleA.stats.shortTermCount).toBeLessThanOrEqual(8);
    expect(bundleA.stats.compactedCount).toBeGreaterThan(0);
    expect(bundleA.stats.longTermFactCount).toBeGreaterThan(0);
    expect(bundleA.memorySystemBlock).toContain('COMPACTED EARLIER CONTEXT');
    expect(bundleA.memorySystemBlock).toContain('LONG-TERM CHAT MEMORY FACTS');
    expect(bundleA.memorySystemBlock.toLowerCase()).toContain('chlorophyll');

    // Chat B must have ZERO overlap from Chat A
    const bundleB = engine.syncAndBuildPromptMemory(
      'chat_b',
      [{ role: 'user', content: 'What is a prime number?', timestamp: 100 }],
      'What is a prime number?'
    );
    expect(bundleB.memorySystemBlock).not.toContain('chlorophyll');
    expect(bundleB.memorySystemBlock).not.toContain('photosynthesis');
    expect(bundleB.stats.compactedCount).toBe(0);
    expect(bundleB.shortTermMessages).toEqual([{ role: 'user', content: 'What is a prime number?' }]);
  });
});
