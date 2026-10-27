import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  untracked,
  inject,
  signal,
} from '@angular/core';
import { AlertController } from '@ionic/angular/alert-controller';
import { IonApp } from '@ionic/angular/ion-app';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonContent } from '@ionic/angular/ion-content';
import { IonButton } from '@ionic/angular/ion-button';
import {
  IndexedDbQueryDockDraftRepository,
  QueryDockWorkspaceController,
  QUERYDOCK_ENGINE_VERSIONS,
  exportSnapshot,
  type QueryDockSnapshot,
} from '@datatug/querydock';
import {
  decodeSnapshotFragment,
  importTransferSnapshot,
} from '@datatug/querydock/snapshot-transfer';
import { pinnedReference } from './pinned-reference';
import {
  readPinnedPublication,
  pinnedPublicationSource,
  PinnedPublicationError,
  type PinnedPublicationReference,
} from '@datatug/querydock/public-reader';
import { LocalWorkspaceComponent } from '@datatug/querydock-ui/workspace';
import { LocalWorkspaceController } from '@datatug/querydock-ui/controller';

interface OpenedSnapshot {
  readonly runtime: QueryDockWorkspaceController;
  readonly draftId: string;
  readonly canonical: string;
  readonly entry: { url: string };
}
/** Auth-free file entry; SQL is validated before any runtime or engine exists. */
@Component({
  selector: 'datatug-fiddle-root',
  imports: [
    IonApp,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonButton,
    LocalWorkspaceComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: ` @if (controller(); as local) {
      <datatug-local-workspace
        [controller]="local"
        brand="DataTug"
        suffix=".app"
        privacyNotice="Schema, seeds, queries and parameters stay in this browser. Download JSON to keep a backup."
      >
        <p role="status">
          Ready to run ·
          {{
            imported()
              ? 'New local disposable workspace.'
              : 'Saved local workspace restored.'
          }}
          Run executes only in this browser.
        </p>
        @if (fragmentRetained() && recoverySnapshot()) {
          <p role="status">
            The import link is retained until the exact unchanged fiddle is
            confirmed saved locally. Download imported fiddle JSON to keep a
            backup.
          </p>
        }
        @if (recoverySnapshot()) {
          <ion-button fill="outline" (click)="downloadImported()"
            >Download imported fiddle JSON</ion-button
          >
        }
        @if (referenceSource()) {
          <p>
            <a
              [href]="referenceSource()"
              target="_blank"
              rel="noopener noreferrer"
              >Open pinned QueryDock source</a
            >
          </p>
        }
        <p>
          <a href="/fiddle/import">Import another fiddle</a> ·
          <a href="/">Open DataTug</a>
        </p>
      </datatug-local-workspace>
    } @else {
      <ion-app
        ><ion-header
          ><ion-toolbar color="light"
            ><ion-title>DataTug.app · Import fiddle</ion-title></ion-toolbar
          ></ion-header
        >
        <ion-content
          ><main style="padding: 24px; max-width: 720px; margin: auto">
            <h1>Open a local fiddle</h1>
            <p>
              Import a complete QueryDock JSON snapshot. Schema, seeds, queries
              and typed parameters stay in this browser. Nothing runs until you
              press Run.
            </p>
            @if (reference()) {
              <p role="status">
                Pinned QueryDock revision {{ reference()!.revision }}.
                {{
                  busy()
                    ? 'Loading and verifying complete fiddle…'
                    : 'Use Retry or import a downloaded JSON file for recovery.'
                }}
              </p>
              <p>
                <a
                  [href]="referenceSource()"
                  target="_blank"
                  rel="noopener noreferrer"
                  >Open pinned QueryDock source</a
                >
              </p>
            }
            @if (reference() && error()) {
              <ion-button [disabled]="busy()" (click)="resolveReference()"
                >Retry pinned revision</ion-button
              >
            }
            @if (recoverySnapshot()) {
              <ion-button fill="outline" (click)="downloadImported()"
                >Download imported fiddle JSON</ion-button
              >
            }
            <input
              #file
              type="file"
              accept=".json,application/json"
              [disabled]="busy()"
              aria-label="Fiddle JSON file"
              (change)="importFile($event)"
            />
            <ion-button fill="outline" [disabled]="busy()" (click)="openSaved()"
              >Open saved local fiddles</ion-button
            >
            @if (busy()) {
              <p role="status">Validating and opening local workspace…</p>
            }
            @if (error()) {
              <p role="alert">
                {{ error() }} Choose a valid JSON fiddle to retry. Your existing
                drafts are unchanged.
              </p>
            }
            <p>
              <a href="https://querydock.run/sql" rel="noreferrer"
                >Open QueryDock</a
              >
              · <a href="/">Cancel and open DataTug</a>
            </p>
          </main></ion-content
        ></ion-app
      >
    }`,
})
export class FiddleComponent {
  readonly controller = signal<LocalWorkspaceController | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly imported = signal(false);
  readonly reference = signal<PinnedPublicationReference | null>(null);
  readonly referenceSource = signal('');
  readonly recoverySnapshot = signal<QueryDockSnapshot | null>(null);
  readonly fragmentRetained = signal(false);
  readonly #alerts = inject(AlertController);
  #generation = 0;
  #disposed = false;
  #entryUrl = location.href;
  #request: AbortController | undefined;
  #runtime: QueryDockWorkspaceController | undefined;
  readonly #pendingFragment = signal<{
    opened: OpenedSnapshot;
    generation: number;
  } | null>(null);
  constructor() {
    const navigation = (window as Window & { navigation?: EventTarget })
      .navigation;
    const changed = () => {
      if (location.href === this.#entryUrl || this.#disposed) return;
      this.#entryUrl = location.href;
      this.#cancelPending();
      this.controller.set(null);
      this.busy.set(false);
      this.error.set('');
      this.reference.set(null);
      this.referenceSource.set('');
      this.recoverySnapshot.set(null);
      this.fragmentRetained.set(false);
      void this.resolveReference();
    };
    const leave = () => {
      this.#disposed = true;
      this.#cancelPending();
    };
    const resume = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      this.#disposed = false;
      this.#entryUrl = '';
      changed();
    };
    window.addEventListener('pageshow', resume);
    window.addEventListener('popstate', changed);
    window.addEventListener('hashchange', changed);
    window.addEventListener('pagehide', leave);
    navigation?.addEventListener('currententrychange', changed);
    inject(DestroyRef).onDestroy(() => {
      leave();
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('popstate', changed);
      window.removeEventListener('hashchange', changed);
      window.removeEventListener('pagehide', leave);
      navigation?.removeEventListener('currententrychange', changed);
    });
    effect(() => {
      const pending = this.#pendingFragment();
      if (!pending) return;
      pending.opened.runtime.drafts.lastSavedWorkspace();
      pending.opened.runtime.drafts.workspace();
      pending.opened.runtime.snapshot();
      pending.opened.runtime.validationError();
      this.controller()?.hasParameterError();
      untracked(() =>
        this.#clearConfirmedFragment(pending.opened, pending.generation),
      );
    });
    void this.resolveReference();
  }
  #cancelPending(): void {
    this.#generation++;
    this.#pendingFragment.set(null);
    this.#request?.abort();
    this.#request = undefined;
    this.#runtime?.dispose();
    this.#runtime = undefined;
  }
  #current(generation: number, url: string): boolean {
    return (
      !this.#disposed &&
      generation === this.#generation &&
      location.href === url
    );
  }
  /** Every repository write is fenced; disposing a stale runtime aborts open IDB transactions. */
  async #openSnapshot(
    snapshot: QueryDockSnapshot,
    generation: number,
    url: string,
  ): Promise<OpenedSnapshot | undefined> {
    if (!this.#current(generation, url)) return;
    const entry = { url },
      canonical = exportSnapshot(snapshot);
    let restored = false;
    const repository = new IndexedDbQueryDockDraftRepository(
      () => globalThis.indexedDB,
      'datatug-local-fiddles',
    );
    const current = () => {
      if (!this.#current(generation, entry.url))
        throw new DOMException('Entry changed.', 'AbortError');
    };
    const runtime = new QueryDockWorkspaceController(
      {
        load: async () => {
          const value = await repository.load();
          current();
          restored = !!value;
          return value;
        },
        save: async (value) => {
          current();
          await repository.save(value);
        },
        close: () => repository.close(),
      },
      snapshot,
    );
    this.#runtime = runtime;
    await runtime.initialize();
    if (!this.#current(generation, url)) {
      runtime.dispose();
      return;
    }
    if (restored) runtime.importSnapshot(canonical);
    const draftId = runtime.drafts.activeDraft().id;
    this.imported.set(true);
    this.controller.set(new LocalWorkspaceController(runtime, this.#alerts));
    return { runtime, draftId, canonical, entry };
  }
  async #confirmFragment(
    opened: OpenedSnapshot,
    generation: number,
  ): Promise<void> {
    this.#pendingFragment.set({ opened, generation });
    // flush resolves after failed writes too. The effect also observes later Retry save receipts.
    await opened.runtime.drafts.flush();
    this.#clearConfirmedFragment(opened, generation);
  }
  #clearConfirmedFragment(opened: OpenedSnapshot, generation: number): void {
    const { runtime, draftId, canonical, entry } = opened;
    if (
      this.#pendingFragment()?.opened !== opened ||
      !this.fragmentRetained() ||
      !this.#current(generation, entry.url) ||
      runtime !== this.#runtime
    )
      return;
    const saved = runtime.drafts.lastSavedWorkspace();
    const draft = saved?.drafts.find((value) => value.id === draftId);
    if (
      !draft ||
      saved?.activeFiddleId !== draftId ||
      exportSnapshot(draft.snapshot) !== canonical ||
      runtime.drafts.workspace().activeFiddleId !== draftId ||
      runtime.validationError() ||
      this.controller()?.hasParameterError()
    )
      return;
    try {
      if (exportSnapshot(runtime.snapshot()) !== canonical) return;
    } catch {
      return;
    }
    const previous = entry.url,
      clean = new URL(previous);
    clean.hash = '';
    // This intentional URL change keeps the runtime's future autosaves authorized.
    entry.url = clean.href;
    this.#entryUrl = clean.href;
    try {
      history.replaceState(history.state, '', clean.pathname + clean.search);
    } catch {
      entry.url = previous;
      this.#entryUrl = previous;
      return;
    }
    this.fragmentRetained.set(false);
    this.#pendingFragment.set(null);
  }
  async #resolveFragment(generation: number, url: string): Promise<void> {
    const request = (this.#request = new AbortController());
    let opened: OpenedSnapshot | undefined;
    this.busy.set(true);
    this.fragmentRetained.set(true);
    try {
      if (location.search)
        throw new Error(
          'Invalid snapshot transfer URL. Use /fiddle/import#s= with no query fields.',
        );
      const snapshot = await decodeSnapshotFragment(
        location.hash,
        request.signal,
      );
      if (!this.#current(generation, url)) return;
      this.recoverySnapshot.set(snapshot);
      opened = await this.#openSnapshot(snapshot, generation, url);
      if (opened) await this.#confirmFragment(opened, generation);
    } catch (error) {
      if (this.#current(generation, opened?.entry.url ?? url)) {
        if (!this.controller()) {
          this.#runtime?.dispose();
          this.#runtime = undefined;
        }
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Unable to import this snapshot link.',
        );
      }
    } finally {
      if (this.#current(generation, opened?.entry.url ?? url)) {
        this.busy.set(false);
        this.#request = undefined;
      }
    }
  }
  downloadImported(): void {
    const snapshot = this.recoverySnapshot();
    if (!snapshot) return;
    const href = URL.createObjectURL(
      new Blob([exportSnapshot(snapshot)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = href;
    link.download = 'datatug-fiddle.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 0);
  }
  async resolveReference(): Promise<void> {
    const generation = ++this.#generation,
      url = location.href;
    this.#request?.abort();
    this.error.set('');
    if (
      location.pathname.replace(/\/$/, '') === '/fiddle/import' &&
      location.hash
    ) {
      await this.#resolveFragment(generation, url);
      return;
    }
    let reference: PinnedPublicationReference | null;
    try {
      reference = pinnedReference(location);
    } catch {
      this.reference.set(null);
      this.referenceSource.set('');
      this.error.set(new PinnedPublicationError('invalid').message);
      return;
    }
    this.reference.set(reference);
    if (!reference) return;
    this.referenceSource.set(pinnedPublicationSource(reference));
    const request = (this.#request = new AbortController());
    this.busy.set(true);
    try {
      const saved = await readPinnedPublication(
        reference,
        fetch,
        request.signal,
      );
      if (!this.#current(generation, url)) return;
      await this.#openSnapshot(saved.snapshot, generation, url);
    } catch (error) {
      if (this.#current(generation, url)) {
        this.#runtime?.dispose();
        this.#runtime = undefined;
        this.error.set(
          error instanceof PinnedPublicationError
            ? error.message
            : 'The local workspace could not be opened. Existing drafts are unchanged.',
        );
      }
    } finally {
      if (this.#current(generation, url)) {
        this.busy.set(false);
        this.#request = undefined;
      }
    }
  }
  async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    if (!file || this.busy()) return;
    const generation = ++this.#generation,
      url = location.href;
    this.busy.set(true);
    this.error.set('');
    try {
      if (file.size > 512 * 1024)
        throw new Error('Fiddle exceeds the 512 KiB UTF-8 limit.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const snapshot = importTransferSnapshot(bytes);
      if (!this.#current(generation, url)) return;
      this.recoverySnapshot.set(snapshot);
      await this.#openSnapshot(snapshot, generation, url);
    } catch (error) {
      if (this.#current(generation, url)) {
        this.#runtime?.dispose();
        this.#runtime = undefined;
        this.error.set(
          error instanceof Error ? error.message : 'Unable to import fiddle.',
        );
      }
    } finally {
      if (this.#current(generation, url)) this.busy.set(false);
      input.value = '';
    }
  }
  async openSaved(): Promise<void> {
    if (this.busy()) return;
    const generation = ++this.#generation,
      url = location.href;
    this.busy.set(true);
    this.error.set('');
    const repository = new IndexedDbQueryDockDraftRepository(
      () => globalThis.indexedDB,
      'datatug-local-fiddles',
    );
    try {
      const saved = await repository.load();
      const snapshot = saved?.drafts.find(
        (draft) => draft.id === saved.activeFiddleId,
      )?.snapshot;
      if (!snapshot)
        throw new Error('No local fiddles are saved in this browser.');
      if (snapshot.engineVersion !== QUERYDOCK_ENGINE_VERSIONS[snapshot.engine])
        throw new Error(
          'Saved fiddle engine version is unsupported. Download it from its original source and import a compatible snapshot.',
        );
      if (!this.#current(generation, url)) {
        repository.close();
        return;
      }
      const runtime = new QueryDockWorkspaceController(repository, snapshot);
      this.#runtime = runtime;
      await runtime.initialize();
      if (!this.#current(generation, url)) {
        runtime.dispose();
        return;
      }
      this.imported.set(false);
      this.controller.set(new LocalWorkspaceController(runtime, this.#alerts));
    } catch (error) {
      repository.close();
      if (this.#current(generation, url)) {
        this.#runtime?.dispose();
        this.#runtime = undefined;
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Unable to restore local fiddles.',
        );
      }
    } finally {
      if (this.#current(generation, url)) this.busy.set(false);
    }
  }
}
