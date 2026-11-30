/**
 * LearnerContextStore — IndexedDB-backed Media & Persistent Learner Memory
 *
 * Moves heavy screen-capture payloads out of localStorage (preventing 5MB
 * QuotaExceededError crashes) and persists a compact cross-session learner
 * mastery profile for AgentOrchestrator.
 */

export interface LearnerTopicRecord {
  topic: string;
  domain: string;
  interactions: number;
  lastSeen: number;
}

const DB_NAME = 'unfold_db';
const DB_VERSION = 1;
const STORE_IMAGES = 'images';
const STORE_PROFILE = 'learner_profile';
const PROFILE_KEY = 'default';

export class LearnerContextStore {
  private static instance: LearnerContextStore;
  private memoryImages = new Map<string, string>();
  private memoryTopics = new Map<string, LearnerTopicRecord>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  public static getInstance(): LearnerContextStore {
    if (!LearnerContextStore.instance) {
      LearnerContextStore.instance = new LearnerContextStore();
    }
    return LearnerContextStore.instance;
  }

  private openDB(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_IMAGES)) {
            db.createObjectStore(STORE_IMAGES);
          }
          if (!db.objectStoreNames.contains(STORE_PROFILE)) {
            db.createObjectStore(STORE_PROFILE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  public async saveImage(id: string, base64Data: string): Promise<void> {
    this.memoryImages.set(id, base64Data);
    const db = await this.openDB();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_IMAGES, 'readwrite');
        tx.objectStore(STORE_IMAGES).put(base64Data, id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  public async getImage(id: string): Promise<string | null> {
    const mem = this.memoryImages.get(id);
    if (mem) return mem;

    const db = await this.openDB();
    if (!db) return null;

    return await new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_IMAGES, 'readonly');
        const req = tx.objectStore(STORE_IMAGES).get(id);
        req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  public async recordTopicInteraction(topic: string, domain: string): Promise<void> {
    const cleanTopic = topic.trim().slice(0, 80);
    if (!cleanTopic) return;
    const key = cleanTopic.toLowerCase();

    const existing = this.memoryTopics.get(key);
    const updated: LearnerTopicRecord = {
      topic: cleanTopic,
      domain,
      interactions: (existing?.interactions ?? 0) + 1,
      lastSeen: Date.now(),
    };
    this.memoryTopics.set(key, updated);

    const db = await this.openDB();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_PROFILE, 'readwrite');
        const store = tx.objectStore(STORE_PROFILE);
        const getReq = store.get(PROFILE_KEY);
        getReq.onsuccess = () => {
          const map: Record<string, LearnerTopicRecord> =
            (getReq.result && typeof getReq.result === 'object') ? getReq.result : {};
          const prev = map[key];
          map[key] = {
            topic: cleanTopic,
            domain,
            interactions: (prev?.interactions ?? 0) + 1,
            lastSeen: Date.now(),
          };
          store.put(map, PROFILE_KEY);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  public getRecentTopicsSync(limit: number = 5): LearnerTopicRecord[] {
    return Array.from(this.memoryTopics.values())
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .slice(0, limit);
  }

  public formatContextSummary(limit: number = 5): string {
    const recent = this.getRecentTopicsSync(limit);
    if (recent.length === 0) return '';
    return recent
      .map((t) => `- ${t.topic} (${t.domain}, sessions: ${t.interactions})`)
      .join('\n');
  }

  public clearMemory(): void {
    this.memoryImages.clear();
    this.memoryTopics.clear();
  }
}
