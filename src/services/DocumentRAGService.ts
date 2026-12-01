/**
 * DocumentRAGService — Client-Side File Extraction, Chunking & Hybrid BM25 RAG
 *
 * Extracts text & images from uploaded files (PDF via pdfjs-dist, DOCX via ZIP/XML,
 * images via Canvas downscale, and code/markdown/text/CSV/JSON), chunks large
 * documents with overlap, and retrieves the most relevant passages via BM25 + phrase boost.
 */

export interface ExtractedAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'document';
  text?: string;
  pageCount?: number;
  imageBase64?: string;
  imageDimensions?: { width: number; height: number };
}

export interface DocumentChunk {
  id: string;
  docId: string;
  fileName: string;
  chunkIndex: number;
  text: string;
  tokens: string[];
}

export interface IndexedDocument {
  docId: string;
  fileName: string;
  mimeType: string;
  fullText: string;
  pageCount?: number;
  chunks: DocumentChunk[];
  indexedAt: number;
}

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'he',
  'in', 'is', 'it', 'its', 'of', 'on', 'that', 'the', 'to', 'was', 'were',
  'will', 'with', 'this', 'these', 'those', 'what', 'which', 'who', 'whom',
  'why', 'how', 'can', 'could', 'would', 'should', 'do', 'does', 'did',
  'have', 'had', 'but', 'or', 'not', 'no', 'so', 'if', 'then', 'than',
  'about', 'into', 'over', 'after', 'before', 'between', 'explain', 'please',
]);

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'html', 'htm',
  'css', 'scss', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'py', 'rs', 'go', 'java',
  'c', 'cpp', 'h', 'hpp', 'cs', 'rb', 'php', 'sh', 'bash', 'ps1', 'sql', 'tex', 'log', 'env',
]);

export function tokenizeForRag(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export function chunkText(text: string, chunkSize = 900, overlap = 150): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= chunkSize) return [clean];

  const chunks: string[] = [];
  let start = 0;
  const safeOverlap = Math.min(overlap, Math.floor(chunkSize / 3));

  while (start < clean.length) {
    let end = Math.min(clean.length, start + chunkSize);
    if (end < clean.length) {
      // Prefer breaking on paragraph, newline, or sentence boundary
      const windowSlice = clean.slice(start, end);
      const paraBreak = windowSlice.lastIndexOf('\n\n');
      const lineBreak = windowSlice.lastIndexOf('\n');
      const sentBreak = Math.max(windowSlice.lastIndexOf('. '), windowSlice.lastIndexOf('? '), windowSlice.lastIndexOf('! '));
      const bestBreak = Math.max(paraBreak, lineBreak, sentBreak);
      if (bestBreak > chunkSize * 0.45) {
        end = start + bestBreak + 1;
      }
    }

    const slice = clean.slice(start, end).trim();
    if (slice) chunks.push(slice);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - safeOverlap);
  }

  return chunks;
}

export class DocumentRAGService {
  private static instance: DocumentRAGService;
  private docsByConversation = new Map<string, IndexedDocument[]>();

  public static getInstance(): DocumentRAGService {
    if (!DocumentRAGService.instance) {
      DocumentRAGService.instance = new DocumentRAGService();
    }
    return DocumentRAGService.instance;
  }

  public async extractFile(file: File): Promise<ExtractedAttachment> {
    const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const name = file.name || 'untitled';
    const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
    const mimeType = file.type || '';

    // 1. Images -> base64 (max 1280px JPEG for vision models)
    if (mimeType.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
      const img = await this.readImageAsBase64(file);
      return {
        id,
        name,
        mimeType: mimeType || `image/${ext || 'jpeg'}`,
        size: file.size,
        kind: 'image',
        imageBase64: img.base64,
        imageDimensions: img.dimensions,
      };
    }

    // 2. PDF -> pdfjs-dist page-by-page extraction
    if (mimeType === 'application/pdf' || ext === 'pdf') {
      const buffer = await this.readArrayBuffer(file);
      const { text, pageCount } = await this.extractPdfText(buffer);
      return {
        id,
        name,
        mimeType: 'application/pdf',
        size: file.size,
        kind: 'document',
        text,
        pageCount,
      };
    }

    // 3. DOCX -> ZIP/XML extraction
    if (
      mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      ext === 'docx'
    ) {
      const buffer = await this.readArrayBuffer(file);
      const text = await this.extractDocxText(buffer);
      return {
        id,
        name,
        mimeType: mimeType || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: file.size,
        kind: 'document',
        text,
      };
    }

    // 4. Plain text / code / markdown / JSON / CSV
    if (mimeType.startsWith('text/') || TEXT_EXTENSIONS.has(ext) || mimeType === 'application/json') {
      const text = await this.readText(file);
      return {
        id,
        name,
        mimeType: mimeType || 'text/plain',
        size: file.size,
        kind: 'document',
        text,
      };
    }

    // Fallback: attempt UTF-8 text decode if printable
    const fallbackText = await this.readText(file);
    return {
      id,
      name,
      mimeType: mimeType || 'application/octet-stream',
      size: file.size,
      kind: 'document',
      text: fallbackText,
    };
  }

  public indexDocument(conversationId: string, attachment: ExtractedAttachment): IndexedDocument | null {
    if (attachment.kind !== 'document' || !attachment.text?.trim()) return null;

    const rawChunks = chunkText(attachment.text);
    const chunks: DocumentChunk[] = rawChunks.map((text, idx) => ({
      id: `${attachment.id}_c${idx}`,
      docId: attachment.id,
      fileName: attachment.name,
      chunkIndex: idx,
      text,
      tokens: tokenizeForRag(text),
    }));

    const indexed: IndexedDocument = {
      docId: attachment.id,
      fileName: attachment.name,
      mimeType: attachment.mimeType,
      fullText: attachment.text,
      pageCount: attachment.pageCount,
      chunks,
      indexedAt: Date.now(),
    };

    const existing = this.docsByConversation.get(conversationId) || [];
    // Replace if same filename uploaded again, otherwise append
    const filtered = existing.filter((d) => d.fileName !== attachment.name);
    filtered.push(indexed);
    this.docsByConversation.set(conversationId, filtered);
    return indexed;
  }

  public getDocuments(conversationId: string): IndexedDocument[] {
    return this.docsByConversation.get(conversationId) || [];
  }

  public clearConversation(conversationId: string): void {
    this.docsByConversation.delete(conversationId);
  }

  /**
   * Retrieves either full text (for small docs <= 6000 chars) or top-K BM25-ranked
   * chunks for large documents, formatted with source citations for LLM injection.
   */
  public buildRagContext(conversationId: string, query: string, topK = 5): string {
    const docs = this.docsByConversation.get(conversationId) || [];
    if (docs.length === 0) return '';

    const totalChars = docs.reduce((sum, d) => sum + d.fullText.length, 0);
    if (totalChars <= 6000) {
      return docs
        .map((d) => {
          const meta = d.pageCount ? ` (${d.pageCount} pages)` : '';
          return `[ATTACHED FILE: ${d.fileName}${meta}]\n${d.fullText}`;
        })
        .join('\n\n---\n\n');
    }

    const allChunks = docs.flatMap((d) => d.chunks);
    const ranked = this.scoreChunksBm25(allChunks, query, topK);

    // Always include at least the first chunk of the most recently uploaded doc if query is generic
    if (ranked.length === 0 && allChunks.length > 0) {
      ranked.push(...allChunks.slice(0, topK));
    }

    return ranked
      .map(
        (c) =>
          `[Source: ${c.fileName} | Chunk ${c.chunkIndex + 1}]\n${c.text}`
      )
      .join('\n\n---\n\n');
  }

  private scoreChunksBm25(chunks: DocumentChunk[], query: string, topK: number): DocumentChunk[] {
    const queryTokens = tokenizeForRag(query);
    if (chunks.length === 0) return [];
    if (queryTokens.length === 0) {
      return chunks.slice(0, topK);
    }

    const N = chunks.length;
    const avgDl = chunks.reduce((s, c) => s + c.tokens.length, 0) / Math.max(1, N);
    const k1 = 1.5;
    const b = 0.75;

    // Document frequency per query token
    const df = new Map<string, number>();
    for (const qt of new Set(queryTokens)) {
      let count = 0;
      for (const c of chunks) {
        if (c.tokens.includes(qt)) count++;
      }
      df.set(qt, count);
    }

    const lowerQuery = query.toLowerCase().trim();
    const scored = chunks.map((chunk) => {
      const tfMap = new Map<string, number>();
      for (const tok of chunk.tokens) {
        tfMap.set(tok, (tfMap.get(tok) || 0) + 1);
      }

      let score = 0;
      const dl = Math.max(1, chunk.tokens.length);
      for (const qt of queryTokens) {
        const tf = tfMap.get(qt) || 0;
        if (tf === 0) continue;
        const nq = df.get(qt) || 0;
        const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
        const denom = tf + k1 * (1 - b + b * (dl / Math.max(1, avgDl)));
        score += idf * ((tf * (k1 + 1)) / denom);
      }

      // Exact phrase boost
      if (lowerQuery.length >= 4 && chunk.text.toLowerCase().includes(lowerQuery)) {
        score += 3.0;
      }

      return { chunk, score };
    });

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map((s) => s.chunk);
  }

  private async readArrayBuffer(file: File): Promise<ArrayBuffer> {
    if (typeof file.arrayBuffer === 'function') {
      return await file.arrayBuffer();
    }
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
  }

  private async readText(file: File): Promise<string> {
    if (typeof file.text === 'function') {
      return await file.text();
    }
    const buf = await this.readArrayBuffer(file);
    return new TextDecoder('utf-8', { fatal: false }).decode(buf);
  }

  private async readImageAsBase64(
    file: File
  ): Promise<{ base64: string; dimensions?: { width: number; height: number } }> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

    const rawBase64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      return { base64: rawBase64 };
    }

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = dataUrl;
      });
      const maxDim = 1280;
      let targetW = img.naturalWidth || img.width;
      let targetH = img.naturalHeight || img.height;
      if (targetW > maxDim || targetH > maxDim) {
        const ratio = targetW / targetH;
        if (targetW >= targetH) {
          targetW = maxDim;
          targetH = Math.max(1, Math.round(maxDim / ratio));
        } else {
          targetH = maxDim;
          targetW = Math.max(1, Math.round(maxDim * ratio));
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { base64: rawBase64, dimensions: { width: targetW, height: targetH } };
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const resizedUrl = canvas.toDataURL('image/jpeg', 0.85);
      return {
        base64: resizedUrl.split(',')[1] || rawBase64,
        dimensions: { width: targetW, height: targetH },
      };
    } catch {
      return { base64: rawBase64 };
    }
  }

  private async extractPdfText(buffer: ArrayBuffer): Promise<{ text: string; pageCount: number }> {
    const pdfjs = await import('pdfjs-dist');
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
    } as any);
    const pdf = await loadingTask.promise;
    const pageCount = pdf.numPages || 0;
    const pages: string[] = [];

    for (let i = 1; i <= pageCount; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const pageText = (content.items || [])
        .map((item: any) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageText) {
        pages.push(`[Page ${i}]\n${pageText}`);
      }
    }

    return {
      text: pages.join('\n\n') || '(No extractable text found in PDF — may be scanned images.)',
      pageCount,
    };
  }

  private async extractDocxText(buffer: ArrayBuffer): Promise<string> {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Scan local file headers (PK\x03\x04) for word/document.xml
    let offset = 0;
    while (offset + 30 <= bytes.length) {
      if (view.getUint32(offset, true) !== 0x04034b50) break;
      const compression = view.getUint16(offset + 8, true);
      const compressedSize = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const nameStart = offset + 30;
      const dataStart = nameStart + nameLen + extraLen;
      const fileName = new TextDecoder().decode(bytes.slice(nameStart, nameStart + nameLen));
      const dataEnd = dataStart + compressedSize;

      if (fileName === 'word/document.xml' && dataEnd <= bytes.length) {
        const rawSlice = bytes.slice(dataStart, dataEnd);
        let xmlText = '';
        if (compression === 0) {
          xmlText = new TextDecoder().decode(rawSlice);
        } else if (compression === 8 && typeof DecompressionStream !== 'undefined') {
          const ds = new DecompressionStream('deflate-raw');
          const stream = new Blob([rawSlice]).stream().pipeThrough(ds);
          xmlText = await new Response(stream).text();
        }
        return xmlText
          .replace(/<\/w:p>/g, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/[ \t]+/g, ' ')
          .replace(/\n\s+/g, '\n')
          .trim();
      }
      offset = dataEnd;
    }
    return '';
  }
}
