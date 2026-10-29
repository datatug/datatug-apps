import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonLabel,
  IonSegment,
  IonSegmentButton,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import type { QueryDockSnapshot } from '@datatug/querydock';
import { encodeEmbedFragment, type EmbedFragmentResult } from './fragment';
import {
  embedSnippets,
  fullLinks,
  shortLinks,
  type EmbedSnippets,
} from './snippets';

const en = {
  heading: 'Embed this query',
  close: 'Close',
  intro:
    'Great for lessons, courses and blog posts: paste it into your own site and readers run the SQL right there.',
  full: 'Full link · no account',
  short: 'Short link · saved',
  form: 'Link form',
  format: 'Snippet format',
  html: 'HTML',
  markdown: 'Markdown',
  link: 'Link',
  copy: 'Copy',
  copied: 'Copied',
  copyFailed: 'Copy failed. Select the text and copy it manually.',
  fullNote:
    'The whole example lives in the link — nothing is uploaded. Anyone with the code can see the schema, data and query.',
  shortNote:
    'Links to saved revision {revision}. Anyone with the link can see its schema, data and query.',
  saveFirst: 'Save first to get a short link',
  saveFirstHint:
    'A short link points to a saved, unchangeable revision. You can still copy the full link below.',
  save: 'Save',
  saving: 'Saving…',
  signInQuiet: 'Sign in to save and get short links.',
  activeOnly: 'Only the active query is included.',
  invalid: 'Fix the highlighted edits before embedding this query.',
  preparing: 'Preparing the link…',
  tooLarge:
    'This example is too large for a link. Save it online for a short link, or make it smaller.',
};
const ru: typeof en = {
  heading: 'Встроить этот запрос',
  close: 'Закрыть',
  intro:
    'Удобно для уроков, курсов и блогов: вставьте код на свой сайт, и читатели запустят SQL прямо там.',
  full: 'Полная ссылка · без аккаунта',
  short: 'Короткая ссылка · сохранено',
  form: 'Вид ссылки',
  format: 'Формат кода',
  html: 'HTML',
  markdown: 'Markdown',
  link: 'Ссылка',
  copy: 'Копировать',
  copied: 'Скопировано',
  copyFailed: 'Не удалось скопировать. Выделите текст и скопируйте вручную.',
  fullNote:
    'Весь пример хранится в ссылке — ничего не загружается. Любой, у кого есть код, видит схему, данные и запрос.',
  shortNote:
    'Ссылка на сохранённую ревизию {revision}. Любой получивший ссылку видит её схему, данные и запрос.',
  saveFirst: 'Сохраните, чтобы получить короткую ссылку',
  saveFirstHint:
    'Короткая ссылка ведёт на сохранённую неизменяемую ревизию. Полную ссылку ниже можно скопировать уже сейчас.',
  save: 'Сохранить',
  saving: 'Сохранение…',
  signInQuiet: 'Войдите, чтобы сохранять и получать короткие ссылки.',
  activeOnly: 'Включён только активный запрос.',
  invalid: 'Исправьте отмеченные ошибки, прежде чем встраивать запрос.',
  preparing: 'Готовим ссылку…',
  tooLarge:
    'Пример слишком велик для ссылки. Сохраните его онлайн для короткой ссылки или уменьшите.',
};
export const EMBED_DIALOG_LABELS = { en, ru };
export type EmbedForm = 'short' | 'full';
export type EmbedTab = 'html' | 'markdown' | 'link';

/**
 * Copy-paste embed code. The full form needs no account; the short form is
 * offered only for an exact saved revision. Signed-out sharing is never
 * interrupted by sign-in.
 */
@Component({
  selector: 'querydock-embed-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonContent,
    IonSegment,
    IonSegmentButton,
    IonLabel,
  ],
  templateUrl: './embed-dialog.html',
  styleUrl: './embed-dialog.scss',
})
export class EmbedDialogComponent {
  readonly snapshot = input.required<QueryDockSnapshot>();
  /** Canonical pinned URL when the current draft equals a saved revision, else null. */
  readonly shortUrl = input<string | null>(null);
  readonly signedIn = input(false);
  readonly saving = input(false);
  readonly invalid = input(false);
  readonly message = input('');
  readonly locale = input<'en' | 'ru'>('en');
  readonly saveRequested = output<void>();
  readonly closed = output<void>();

  readonly labels = computed(() => EMBED_DIALOG_LABELS[this.locale()]);
  /** Short whenever it is available (also right after a successful save), else full. */
  readonly form = linkedSignal<EmbedForm>(() =>
    this.shortUrl() ? 'short' : 'full',
  );
  readonly tab = signal<EmbedTab>('html');
  readonly full = signal<EmbedFragmentResult | null>(null);
  readonly copied = signal<EmbedTab | null>(null);
  readonly copyError = signal(false);
  readonly suggestSave = computed(
    () => !this.shortUrl() && this.signedIn() && !this.invalid(),
  );
  /** The full form left out the draft's other queries (the short form keeps them all). */
  readonly activeOnlyNote = computed(() => {
    const full = this.full();
    return (
      this.form() === 'full' &&
      full?.kind === 'fragment' &&
      full.activeOnly &&
      !this.invalid()
    );
  });
  readonly quietSignIn = computed(() => !this.shortUrl() && !this.signedIn());
  readonly revision = computed(() => this.shortUrl()?.split('/').at(-1) ?? '');
  readonly note = computed(() =>
    this.form() === 'short'
      ? this.labels().shortNote.replace('{revision}', this.revision())
      : this.labels().fullNote,
  );
  readonly snippets = computed<EmbedSnippets | null>(() => {
    if (this.invalid()) return null;
    const snapshot = this.snapshot(),
      query =
        snapshot.queries.find((q) => q.id === snapshot.activeQueryId)?.sql ??
        '';
    const short = this.shortUrl();
    if (this.form() === 'short' && short)
      return embedSnippets(shortLinks(short), snapshot.title, query);
    const full = this.full();
    return full?.kind === 'fragment'
      ? embedSnippets(fullLinks(full.fragment), snapshot.title, query)
      : null;
  });
  readonly text = computed(() => this.snippets()?.[this.tab()] ?? '');
  #generation = 0;
  #controller: AbortController | undefined;

  constructor() {
    effect(() => {
      const snapshot = this.snapshot();
      untracked(() => void this.prepare(snapshot));
    });
    effect(() => {
      this.text();
      untracked(() => {
        this.copied.set(null);
        this.copyError.set(false);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.#generation++;
      this.#controller?.abort();
    });
  }
  private async prepare(snapshot: QueryDockSnapshot): Promise<void> {
    const generation = ++this.#generation;
    this.#controller?.abort();
    const controller = (this.#controller = new AbortController());
    this.full.set(null);
    try {
      const result = await encodeEmbedFragment(snapshot, controller.signal);
      if (generation === this.#generation) this.full.set(result);
    } catch {
      if (generation === this.#generation) this.full.set({ kind: 'too-large' });
    }
  }
  selectForm(value: unknown): void {
    if (value === 'full' || (value === 'short' && this.shortUrl()))
      this.form.set(value);
  }
  selectTab(value: unknown): void {
    if (value === 'html' || value === 'markdown' || value === 'link')
      this.tab.set(value);
  }
  async copy(): Promise<void> {
    const text = this.text(),
      tab = this.tab();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (text === this.text()) this.copied.set(tab);
    } catch {
      this.copyError.set(true);
    }
  }
}
