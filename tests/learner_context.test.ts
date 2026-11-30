import { describe, it, expect, beforeEach } from 'vitest';
import { LearnerContextStore } from '../src/services/LearnerContextStore';
import { createNewConversation, addMessageToConversation, loadConversations } from '../src/services/storage';

describe('LearnerContextStore & Screenshot Quota Offloading', () => {
  beforeEach(() => {
    localStorage.clear();
    LearnerContextStore.getInstance().clearMemory();
  });

  it('offloads image_base64 from localStorage into LearnerContextStore', async () => {
    const conv = createNewConversation('Screen Test');
    const fakeBase64 = 'A'.repeat(2048);

    addMessageToConversation(conv.id, {
      role: 'user',
      content: 'Why is this failing?',
      timestamp: Date.now(),
      image_base64: fakeBase64,
    });

    const saved = loadConversations().find((c) => c.id === conv.id)!;
    const msg = saved.messages[0];
    expect(msg.image_base64).toBeUndefined();
    expect(msg.image_ref).toBeTruthy();

    const rawLs = localStorage.getItem('unfold_conversations') || '';
    expect(rawLs).not.toContain(fakeBase64);

    const retrieved = await LearnerContextStore.getInstance().getImage(msg.image_ref!);
    expect(retrieved).toBe(fakeBase64);
  });

  it('records topic interactions and formats learner context summary', async () => {
    const store = LearnerContextStore.getInstance();
    await store.recordTopicInteraction('Tangent to a Circle', 'mathematics');
    await store.recordTopicInteraction('Tangent to a Circle', 'mathematics');
    await store.recordTopicInteraction('Binary Search', 'algorithms');

    const summary = store.formatContextSummary(5);
    expect(summary).toContain('Tangent to a Circle (mathematics, sessions: 2)');
    expect(summary).toContain('Binary Search (algorithms, sessions: 1)');
  });
});
