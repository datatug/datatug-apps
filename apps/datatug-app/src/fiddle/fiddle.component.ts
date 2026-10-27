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
} from '@datatug/querydock';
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
            @if (reservedReference) {
              <p role="status">
                This pinned QueryDock reference needs the saved-reference
                resolver. Download the fiddle from QueryDock and import its JSON
                file here.
              </p>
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
  readonly reservedReference = /^\/fiddle\/querydock\/[^/]+\/[^/]+\/?$/.test(
    location.pathname,
  );
  readonly #alerts = inject(AlertController);
  #generation = 0;
  #runtime: QueryDockWorkspaceController | undefined;
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#generation++;
      this.#runtime?.dispose();
    });
  }
  async importFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    if (!file || this.busy()) return;
    const generation = ++this.#generation;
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
      if (generation !== this.#generation) return;
      // Stable, dedicated namespace; every import adds a new draft without replacing one.
      let restored = false;
      const repository = new IndexedDbQueryDockDraftRepository(
        () => globalThis.indexedDB,
        'datatug-local-fiddles',
      );
      const originalLoad = repository.load.bind(repository);
      repository.load = async () => {
        const value = await originalLoad();
        restored = !!value;
        return value;
      };
      const runtime = new QueryDockWorkspaceController(repository, snapshot);
      this.#runtime = runtime;
      await runtime.initialize();
      if (generation !== this.#generation) {
        runtime.dispose();
        return;
      }
      if (restored) runtime.importSnapshot(bytes);
      this.imported.set(true);
      this.controller.set(new LocalWorkspaceController(runtime, this.#alerts));
    } catch (error) {
      this.#runtime?.dispose();
      if (generation === this.#generation)
        this.error.set(
          error instanceof Error ? error.message : 'Unable to import fiddle.',
        );
    } finally {
      if (generation === this.#generation) this.busy.set(false);
      input.value = '';
    }
  }
  async openSaved(): Promise<void> {
    if (this.busy()) return;
    const generation = ++this.#generation;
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
      if (generation !== this.#generation) {
        repository.close();
        return;
      }
      const runtime = new QueryDockWorkspaceController(repository, snapshot);
      this.#runtime = runtime;
      await runtime.initialize();
      if (generation !== this.#generation) {
        runtime.dispose();
        return;
      }
      this.imported.set(false);
      this.controller.set(new LocalWorkspaceController(runtime, this.#alerts));
    } catch (error) {
      this.#runtime?.dispose();
      repository.close();
      if (generation === this.#generation)
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Unable to restore local fiddles.',
        );
    } finally {
      if (generation === this.#generation) this.busy.set(false);
    }
  }
}
