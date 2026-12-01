import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { DocumentRAGService, chunkText, tokenizeForRag } from '../src/services/DocumentRAGService';
import { ComposerComponent } from '../src/components/Composer';

describe('DocumentRAGService & File Upload', () => {
  it('tokenizes and chunks long documents with overlap', () => {
    expect(tokenizeForRag('The Fourier Transform decomposes a signal!')).toEqual([
      'fourier',
      'transform',
      'decomposes',
      'signal',
    ]);

    const longText = Array.from({ length: 25 }, (_, i) => `Paragraph ${i + 1}: ${'calculus '.repeat(12)}`).join('\n\n');
    const chunks = chunkText(longText, 500, 100);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[0].length).toBeLessThanOrEqual(520);
  });

  it('extracts text files, indexes them, and retrieves top-K BM25 chunks for large docs', async () => {
    const rag = DocumentRAGService.getInstance();
    rag.clearConversation('conv_rag_test');

    const fillerSection = Array.from(
      { length: 22 },
      (_, i) => `Section ${i + 1}: Linear algebra deals with vector spaces, matrices, and eigenvalues.`
    ).join('\n\n');
    const targetSection =
      'Section 99: Kirchhoff Voltage Law states that the directed sum of potential differences around any closed loop equals zero.';
    const bigDoc = `${fillerSection}\n\n${targetSection}\n\n${fillerSection}`;

    const file = new File([bigDoc], 'circuits_notes.md', { type: 'text/markdown' });
    const extracted = await rag.extractFile(file);
    expect(extracted.kind).toBe('document');
    expect(extracted.text).toContain('Kirchhoff Voltage Law');

    rag.indexDocument('conv_rag_test', extracted);
    const context = rag.buildRagContext('conv_rag_test', 'Explain Kirchhoff Voltage Law in a closed loop', 2);
    expect(context).toContain('circuits_notes.md');
    expect(context).toContain('Kirchhoff Voltage Law');
  });

  it('wires attachBtn, file input, attachment chips, and submit in ComposerComponent', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body>
      <div class="composer" id="composerContainer">
        <div class="composer-wrapper" id="composerWrapper">
          <div class="composer-attachments hidden" id="composerAttachments"></div>
          <textarea id="composerInput"></textarea>
          <input type="file" id="fileAttachInput" hidden />
          <button id="attachBtn"></button>
          <button id="pttBtn"></button>
          <button id="sendBtn"></button>
          <button id="cancelBtn"></button>
          <button id="overlayCloseTrigger"></button>
        </div>
      </div>
    </body>`);

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = dom.window.document;
    globalThis.window = dom.window as any;

    try {
      const onSend = vi.fn();
      const composer = new ComposerComponent({ onSendMessage: onSend });
      const file = new File(['Hello Unfold RAG'], 'notes.txt', { type: 'text/plain' });

      await composer.addFiles([file]);
      expect(composer.getAttachments().length).toBe(1);
      expect(dom.window.document.getElementById('composerAttachments')?.classList.contains('hidden')).toBe(false);
      expect(dom.window.document.querySelector('.attachment-chip-name')?.textContent).toContain('notes.txt');

      composer.submit();
      expect(onSend).toHaveBeenCalledTimes(1);
      expect(onSend.mock.calls[0][1]?.length).toBe(1);
      expect(composer.getAttachments().length).toBe(0);
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
    }
  });
});
