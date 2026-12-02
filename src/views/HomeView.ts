import {
  GradeLevel,
  LearnerProfile,
  TeachingStyle,
  loadLearnerProfile,
  saveLearnerProfile,
} from '../services/LearnerProfile';

export interface HomeViewCallbacks {
  onStartScreenTeach: () => void;
  onStartBlackboard: () => void;
  onQuickPrompt?: (prompt: string) => void;
  onProfileChange?: (profile: LearnerProfile) => void;
}

export class HomeView {
  private emptyStateEl: HTMLElement;
  private screenTeachBtn: HTMLButtonElement;
  private blackboardBtn: HTMLButtonElement;
  private gradeSelect: HTMLSelectElement | null;
  private socraticBtn: HTMLButtonElement | null;
  private directBtn: HTMLButtonElement | null;
  private callbacks: HomeViewCallbacks;

  constructor(callbacks: HomeViewCallbacks) {
    this.callbacks = callbacks;
    this.emptyStateEl = document.getElementById('emptyState') as HTMLElement;
    this.screenTeachBtn = document.getElementById('screenTeachMode') as HTMLButtonElement;
    this.blackboardBtn = document.getElementById('blackboardMode') as HTMLButtonElement;
    this.gradeSelect = document.getElementById('homeGradeSelect') as HTMLSelectElement | null;
    this.socraticBtn = document.getElementById('homeStyleSocratic') as HTMLButtonElement | null;
    this.directBtn = document.getElementById('homeStyleDirect') as HTMLButtonElement | null;

    this.syncProfileUI(loadLearnerProfile());
    this.bindEvents();
  }

  private syncProfileUI(profile: LearnerProfile): void {
    if (this.gradeSelect) {
      this.gradeSelect.value = profile.gradeLevel;
    }
    this.socraticBtn?.classList.toggle('active', profile.teachingStyle === 'socratic');
    this.directBtn?.classList.toggle('active', profile.teachingStyle === 'direct');
  }

  private updateProfile(partial: Partial<LearnerProfile>): void {
    const next: LearnerProfile = { ...loadLearnerProfile(), ...partial };
    saveLearnerProfile(next);
    this.syncProfileUI(next);
    this.callbacks.onProfileChange?.(next);
  }

  private bindEvents(): void {
    this.screenTeachBtn?.addEventListener('click', () => {
      this.callbacks.onStartScreenTeach();
    });

    this.blackboardBtn?.addEventListener('click', () => {
      this.callbacks.onStartBlackboard();
    });

    this.gradeSelect?.addEventListener('change', () => {
      this.updateProfile({ gradeLevel: this.gradeSelect!.value as GradeLevel });
    });

    const bindStyleBtn = (btn: HTMLButtonElement | null, style: TeachingStyle) => {
      btn?.addEventListener('click', () => this.updateProfile({ teachingStyle: style }));
    };
    bindStyleBtn(this.socraticBtn, 'socratic');
    bindStyleBtn(this.directBtn, 'direct');

    document.querySelectorAll<HTMLButtonElement>('.quick-lesson-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const prompt = chip.dataset.prompt?.trim();
        if (prompt) {
          this.callbacks.onQuickPrompt?.(prompt);
        }
      });
    });
  }

  public show(): void {
    if (!this.emptyStateEl) return;
    this.emptyStateEl.classList.remove('hidden');
    this.emptyStateEl.style.display = 'flex';
  }

  public hide(): void {
    if (!this.emptyStateEl) return;
    this.emptyStateEl.classList.add('hidden');
    this.emptyStateEl.style.display = 'none';
  }

  public isVisible(): boolean {
    return this.emptyStateEl ? !this.emptyStateEl.classList.contains('hidden') : false;
  }
}
