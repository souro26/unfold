import { DocumentRAGService, ExtractedAttachment } from '../services/DocumentRAGService';

export interface ComposerCallbacks {
  onSendMessage: (text: string, attachments?: ExtractedAttachment[]) => void;
  onExitOverlay?: () => void;
  onCancelRequest?: () => void;
  onPttStart?: () => void;
  onPttEnd?: () => void;
}

export class ComposerComponent {
  private containerEl: HTMLElement | null;
  private wrapperEl: HTMLElement;
  private inputEl: HTMLTextAreaElement;
  private sendBtn: HTMLButtonElement;
  private cancelBtn: HTMLButtonElement | null;
  private pttBtn: HTMLButtonElement | null;
  private attachBtn: HTMLButtonElement | null;
  private fileInputEl: HTMLInputElement | null;
  private attachmentsEl: HTMLElement | null;
  private overlayCloseBtn: HTMLButtonElement | null;
  private callbacks: ComposerCallbacks;
  private pttHolding: boolean = false;
  private pendingAttachments: ExtractedAttachment[] = [];

  constructor(callbacks: ComposerCallbacks) {
    this.callbacks = callbacks;
    this.wrapperEl = document.getElementById('composerWrapper') as HTMLElement;
    this.containerEl = (document.getElementById('composerContainer') || this.wrapperEl?.closest('.composer')) as HTMLElement | null;
    this.inputEl = document.getElementById('composerInput') as HTMLTextAreaElement;
    this.sendBtn = document.getElementById('sendBtn') as HTMLButtonElement;
    this.cancelBtn = document.getElementById('cancelBtn') as HTMLButtonElement | null;
    this.pttBtn = document.getElementById('pttBtn') as HTMLButtonElement | null;
    this.attachBtn = document.getElementById('attachBtn') as HTMLButtonElement | null;
    this.fileInputEl = document.getElementById('fileAttachInput') as HTMLInputElement | null;
    this.attachmentsEl = document.getElementById('composerAttachments');
    this.overlayCloseBtn = document.getElementById('overlayCloseTrigger') as HTMLButtonElement | null;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.inputEl?.addEventListener('input', () => this.autoResize());
    this.inputEl?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.submit();
      }
    });

    this.sendBtn?.addEventListener('click', () => this.submit());
    this.cancelBtn?.addEventListener('click', () => {
      this.callbacks.onCancelRequest?.();
    });
    this.pttBtn?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.pttHolding) return;
      this.pttHolding = true;
      this.callbacks.onPttStart?.();
    });
    const endPtt = () => {
      if (!this.pttHolding) return;
      this.pttHolding = false;
      this.callbacks.onPttEnd?.();
    };
    this.pttBtn?.addEventListener('pointerup', endPtt);
    this.pttBtn?.addEventListener('pointercancel', endPtt);
    this.pttBtn?.addEventListener('pointerleave', endPtt);
    this.overlayCloseBtn?.addEventListener('click', () => {
      if (this.callbacks.onExitOverlay) {
        this.callbacks.onExitOverlay();
      }
    });

    this.attachBtn?.addEventListener('click', () => {
      this.fileInputEl?.click();
    });

    this.fileInputEl?.addEventListener('change', () => {
      if (this.fileInputEl?.files && this.fileInputEl.files.length > 0) {
        void this.addFiles(this.fileInputEl.files);
        this.fileInputEl.value = '';
      }
    });

    this.wrapperEl?.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.wrapperEl.classList.add('drag-over');
    });
    this.wrapperEl?.addEventListener('dragleave', () => {
      this.wrapperEl.classList.remove('drag-over');
    });
    this.wrapperEl?.addEventListener('drop', (e) => {
      e.preventDefault();
      this.wrapperEl.classList.remove('drag-over');
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        void this.addFiles(e.dataTransfer.files);
      }
    });

    this.inputEl?.addEventListener('paste', (e) => {
      const files = e.clipboardData?.files;
      if (files && files.length > 0) {
        void this.addFiles(files);
      }
    });
  }

  public async addFiles(files: FileList | File[]): Promise<void> {
    const rag = DocumentRAGService.getInstance();
    for (const file of Array.from(files)) {
      try {
        const extracted = await rag.extractFile(file);
        this.pendingAttachments.push(extracted);
      } catch (err) {
        console.warn('Failed to extract attached file:', file.name, err);
      }
    }
    this.renderAttachments();
  }

  public getAttachments(): ExtractedAttachment[] {
    return [...this.pendingAttachments];
  }

  public clearAttachments(): void {
    this.pendingAttachments = [];
    this.renderAttachments();
  }

  private renderAttachments(): void {
    if (!this.attachmentsEl) return;
    this.attachmentsEl.innerHTML = '';
    if (this.pendingAttachments.length === 0) {
      this.attachmentsEl.classList.add('hidden');
      return;
    }

    this.attachmentsEl.classList.remove('hidden');
    for (const att of this.pendingAttachments) {
      const chip = document.createElement('span');
      chip.className = 'attachment-chip';
      const icon = att.kind === 'image' ? '🖼️' : '📄';
      const meta = att.pageCount ? ` (${att.pageCount}p)` : '';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'attachment-chip-name';
      nameSpan.textContent = `${icon} ${att.name}${meta}`;
      nameSpan.title = att.name;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'attachment-chip-remove';
      removeBtn.setAttribute('aria-label', `Remove ${att.name}`);
      removeBtn.textContent = '✕';
      removeBtn.addEventListener('click', () => {
        this.pendingAttachments = this.pendingAttachments.filter((a) => a.id !== att.id);
        this.renderAttachments();
      });

      chip.appendChild(nameSpan);
      chip.appendChild(removeBtn);
      this.attachmentsEl.appendChild(chip);
    }
  }

  public autoResize(): void {
    if (!this.inputEl) return;
    this.inputEl.style.height = 'auto';
    this.inputEl.style.height = `${Math.min(this.inputEl.scrollHeight, 200)}px`;
  }

  public submit(): void {
    const text = this.inputEl.value.trim();
    const attachments = this.getAttachments();
    if (!text && attachments.length === 0) return;
    const finalText = text || `Analyze and explain the attached file${attachments.length > 1 ? 's' : ''}: ${attachments.map((a) => a.name).join(', ')}`;
    this.inputEl.value = '';
    this.clearAttachments();
    this.autoResize();
    this.callbacks.onSendMessage(finalText, attachments.length > 0 ? attachments : undefined);
  }

  public getValue(): string {
    return this.inputEl?.value.trim() || '';
  }

  public setValue(val: string): void {
    if (!this.inputEl) return;
    this.inputEl.value = val;
    this.autoResize();
  }

  public setPlaceholder(text: string): void {
    if (this.inputEl) this.inputEl.placeholder = text;
  }

  public focus(): void {
    this.inputEl?.focus();
  }

  public setDisabled(disabled: boolean): void {
    if (this.inputEl) this.inputEl.disabled = disabled;
    if (this.sendBtn) {
      this.sendBtn.disabled = disabled;
      this.sendBtn.style.display = disabled ? 'none' : '';
    }
    if (this.cancelBtn) {
      this.cancelBtn.style.display = disabled ? 'inline-flex' : 'none';
    }
    this.wrapperEl?.classList.toggle('streaming', disabled);
  }

  public setPttActive(active: boolean): void {
    this.pttBtn?.classList.toggle('listening', active);
    if (this.pttBtn) {
      this.pttBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) {
        if (!this.pttBtn.querySelector('.ptt-waveform')) {
          this.pttBtn.dataset.micSvg = this.pttBtn.innerHTML;
          this.pttBtn.innerHTML = `<span class="ptt-waveform" aria-hidden="true">${'<span class="ptt-wave-bar"></span>'.repeat(5)}</span>`;
        }
      } else if (this.pttBtn.dataset.micSvg) {
        this.pttBtn.innerHTML = this.pttBtn.dataset.micSvg;
        delete this.pttBtn.dataset.micSvg;
      }
    }
  }

  /**
   * Drives the 5-bar waveform inside #pttBtn using Clicky's [0.4, 0.7, 1.0, 0.7, 0.4] profile.
   */
  public setPttAudioLevel(level: number): void {
    if (!this.pttBtn) return;
    const bars = this.pttBtn.querySelectorAll<HTMLElement>('.ptt-wave-bar');
    if (bars.length !== 5) return;
    const profile = [0.4, 0.7, 1.0, 0.7, 0.4];
    const eased = Math.pow(Math.min(1, Math.max(0, level)), 0.76);
    bars.forEach((bar, idx) => {
      const h = Math.round(4 + eased * 12 * profile[idx]);
      bar.style.height = `${h}px`;
    });
  }

  public show(): void {
    if (this.containerEl) {
      this.containerEl.style.display = 'block';
      this.containerEl.classList.remove('hidden');
    }
  }

  public hide(): void {
    if (this.containerEl) {
      this.containerEl.style.display = 'none';
      this.containerEl.classList.add('hidden');
    }
  }

  public isVisible(): boolean {
    if (!this.containerEl) return false;
    return this.containerEl.style.display !== 'none' && !this.containerEl.classList.contains('hidden');
  }
}
