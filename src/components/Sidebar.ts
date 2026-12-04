import { Conversation } from '../types';
import { escapeHtml } from '../utils/helpers';

export interface SidebarCallbacks {
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onOpenSettings: () => void;
  onToggleClickThrough: () => void;
  onDeleteConversation?: (id: string) => void;
}

export class SidebarComponent {
  private sidebarEl: HTMLElement;
  private listEl: HTMLElement;
  private toggleBtn: HTMLButtonElement;
  private newChatBtn: HTMLButtonElement;
  private searchBtn: HTMLButtonElement | null;
  private settingsBtn: HTMLButtonElement;
  private clickThroughBtn: HTMLButtonElement;
  private ctStatusSpan: HTMLElement;
  private collapsed: boolean = false;
  private conversations: Conversation[] = [];
  private callbacks: SidebarCallbacks;

  constructor(callbacks: SidebarCallbacks) {
    this.callbacks = callbacks;
    this.sidebarEl = document.getElementById('sidebar') as HTMLElement;
    this.listEl = document.getElementById('conversationList') as HTMLElement;
    this.toggleBtn = document.getElementById('sidebarToggle') as HTMLButtonElement;
    this.newChatBtn = document.getElementById('newChatBtn') as HTMLButtonElement;
    this.searchBtn = document.getElementById('searchBtn') as HTMLButtonElement | null;
    this.settingsBtn = document.getElementById('settingsBtn') as HTMLButtonElement;
    this.clickThroughBtn = document.getElementById('clickThroughToggle') as HTMLButtonElement;
    this.ctStatusSpan = document.getElementById('ctStatus') as HTMLElement;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.toggleBtn?.addEventListener('click', () => this.toggleCollapse());
    this.newChatBtn?.addEventListener('click', () => this.callbacks.onNewChat());
    this.searchBtn?.addEventListener('click', () => this.openSearchModal());
    this.settingsBtn?.addEventListener('click', () => this.callbacks.onOpenSettings());
    this.clickThroughBtn?.addEventListener('click', () => this.callbacks.onToggleClickThrough());
  }

  public renderConversations(conversations: Conversation[], activeId: string | null): void {
    this.conversations = conversations;
    if (!this.listEl) return;
    this.listEl.innerHTML = '';

    conversations.forEach((conv) => {
      const item = document.createElement('div');
      item.className = `conversation-item ${conv.id === activeId ? 'active' : ''}`;
      item.dataset.id = conv.id;
      item.innerHTML = `
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
        </svg>
        <span class="title-text">${escapeHtml(conv.title || 'Conversation')}</span>
        <button type="button" class="delete-conv-btn" aria-label="Delete conversation" title="Delete conversation">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
      `;

      item.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('.delete-conv-btn')) return;
        this.callbacks.onSelectConversation(conv.id);
      });

      const delBtn = item.querySelector('.delete-conv-btn');
      delBtn?.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      });
      delBtn?.addEventListener('mousedown', (e) => {
        e.stopPropagation();
      });
      delBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.promptDeleteConfirmation(conv.id, conv.title || 'Conversation');
      });

      this.listEl.appendChild(item);
    });
  }

  public promptDeleteConfirmation(convId: string, convTitle: string): void {
    document.getElementById('deleteChatConfirmModal')?.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'deleteChatConfirmModal';
    backdrop.className = 'delete-chat-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'deleteChatModalTitle');
    backdrop.innerHTML = `
      <div class="delete-chat-modal">
        <div class="delete-chat-modal-title" id="deleteChatModalTitle">Delete chat?</div>
        <div class="delete-chat-modal-desc">Are you sure you want to delete <strong>${escapeHtml(convTitle)}</strong>?</div>
        <div class="delete-chat-modal-actions">
          <button type="button" id="deleteChatNoBtn" class="delete-chat-btn cancel">No</button>
          <button type="button" id="deleteChatYesBtn" class="delete-chat-btn confirm">Yes</button>
        </div>
      </div>
    `;

    const cleanup = () => {
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        cleanup();
      }
    };

    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) cleanup();
    });

    backdrop.querySelector('#deleteChatNoBtn')?.addEventListener('click', () => {
      cleanup();
    });

    backdrop.querySelector('#deleteChatYesBtn')?.addEventListener('click', () => {
      cleanup();
      this.callbacks.onDeleteConversation?.(convId);
    });

    document.addEventListener('keydown', onKeyDown);
    document.body.appendChild(backdrop);
    (backdrop.querySelector('#deleteChatNoBtn') as HTMLButtonElement | null)?.focus();
  }

  public toggleCollapse(): void {
    this.collapsed = !this.collapsed;
    this.sidebarEl.classList.toggle('collapsed', this.collapsed);
  }

  public openSearchModal(): void {
    document.getElementById('searchConversationsModal')?.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'searchConversationsModal';
    backdrop.className = 'search-modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'Search conversations');
    backdrop.innerHTML = `
      <div class="search-modal">
        <div class="search-modal-header">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input type="text" id="searchConversationsInput" class="search-modal-input" placeholder="Search chats by title or message..." autocomplete="off" />
          <button type="button" id="searchModalCloseBtn" class="search-modal-close" aria-label="Close search">✕</button>
        </div>
        <div id="searchConversationsResults" class="search-modal-results"></div>
      </div>
    `;

    const input = backdrop.querySelector('#searchConversationsInput') as HTMLInputElement;
    const resultsEl = backdrop.querySelector('#searchConversationsResults') as HTMLElement;
    const closeBtn = backdrop.querySelector('#searchModalCloseBtn') as HTMLButtonElement;

    const cleanup = () => {
      document.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        cleanup();
      }
    };

    const renderResults = (query: string) => {
      const q = query.trim().toLowerCase();
      const matches = this.conversations
        .map((conv) => {
          const title = conv.title || 'Conversation';
          const titleMatch = !q || title.toLowerCase().includes(q);
          const matchingMsg = q
            ? (conv.messages || []).find((m) => (m.content || '').toLowerCase().includes(q))
            : (conv.messages || []).slice(-1)[0];

          if (!titleMatch && !matchingMsg) return null;

          const snippet = matchingMsg?.content
            ? matchingMsg.content.replace(/\s+/g, ' ').trim().slice(0, 90)
            : 'No messages yet';

          return { conv, title, snippet };
        })
        .filter((r): r is { conv: Conversation; title: string; snippet: string } => r !== null);

      if (matches.length === 0) {
        resultsEl.innerHTML = `<div class="search-modal-empty">No matching chats found.</div>`;
        return;
      }

      resultsEl.innerHTML = '';
      matches.forEach((m) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-result-item';
        btn.dataset.id = m.conv.id;
        btn.innerHTML = `
          <div class="search-result-title">${escapeHtml(m.title)}</div>
          <div class="search-result-snippet">${escapeHtml(m.snippet)}</div>
        `;
        btn.addEventListener('click', () => {
          cleanup();
          this.callbacks.onSelectConversation(m.conv.id);
        });
        resultsEl.appendChild(btn);
      });
    };

    input.addEventListener('input', () => renderResults(input.value));
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        const first = resultsEl.querySelector('.search-result-item') as HTMLButtonElement | null;
        if (first) {
          ev.preventDefault();
          first.click();
        }
      }
    });

    closeBtn.addEventListener('click', cleanup);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) cleanup();
    });

    document.addEventListener('keydown', onKeyDown);
    document.body.appendChild(backdrop);
    renderResults('');
    input.focus();
  }

  public updateClickThrough(active: boolean): void {
    if (!this.clickThroughBtn || !this.ctStatusSpan) return;
    this.clickThroughBtn.classList.toggle('active', active);
    this.ctStatusSpan.textContent = active ? 'ON' : 'OFF';
  }
}
