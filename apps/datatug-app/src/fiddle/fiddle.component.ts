import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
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
  importSnapshot,
  QUERYDOCK_ENGINE_VERSIONS,
  exportSnapshot,
  type QueryDockSnapshot,
} from '@datatug/querydock';
import { pinnedReference } from './pinned-reference';
import {
  readPinnedPublication,
  pinnedPublicationSource,
  PinnedPublicationError,
  type PinnedPublicationReference,
} from '@datatug/querydock/public-reader';
import { LocalWorkspaceComponent } from '@datatug/querydock-ui/workspace';
import { LocalWorkspaceController } from '@datatug/querydock-ui/controller';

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
  readonly #alerts = inject(AlertController);
  #generation = 0;
  #disposed = false;
  #entryUrl = location.href;
  #request: AbortController | undefined;
  #runtime: QueryDockWorkspaceController | undefined;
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
    void this.resolveReference();
  }
  #cancelPending(): void {
    this.#generation++;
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
  ): Promise<void> {
    if (!this.#current(generation, url)) return;
    let restored = false;
    const repository = new IndexedDbQueryDockDraftRepository(
      () => globalThis.indexedDB,
      'datatug-local-fiddles',
    );
    const current = () => {
      if (!this.#current(generation, url))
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
    if (restored) runtime.importSnapshot(exportSnapshot(snapshot));
    this.imported.set(true);
    this.controller.set(new LocalWorkspaceController(runtime, this.#alerts));
  }
  async resolveReference(): Promise<void> {
    const generation = ++this.#generation,
      url = location.href;
    this.#request?.abort();
    this.error.set('');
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
      const snapshot = importSnapshot(bytes);
      if (snapshot.engineVersion !== QUERYDOCK_ENGINE_VERSIONS[snapshot.engine])
        throw new Error(
          `Unsupported ${snapshot.engine} engine version. Import a snapshot using the bundled pinned version.`,
        );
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
