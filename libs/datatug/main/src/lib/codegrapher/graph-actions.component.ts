import { GraphNavigationService } from './graph-navigation.service';
import { combineLatest, distinctUntilChanged, map } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  InjectionToken,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { IonButton, IonInput, IonTextarea } from '@ionic/angular';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { IProjectRef } from '../core/project-context';
import { useDetectivePageContext } from '../detective/detective-page-context';
import { ProjectGraphService } from './project-graph.service';
import {
  DataGraph,
  graphSnapshotText,
  publicGraphHref,
  snapshotDigest,
} from './data-graph';
import { StorageGraphInput, storageGraph } from './graph-projection';
import { sendDataGraph } from './graph-handoff';
export const CODEGRAPHER_ORIGIN = new InjectionToken<string>(
  'CodeGrapher application origin',
  { providedIn: 'root', factory: () => 'https://codegrapher.dev' },
);
@Component({
  selector: 'sneat-datatug-graph-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonInput, IonTextarea],
  template: ` <section class="ion-padding" aria-label="CodeGrapher graph">
    @if (launcher()) {
      <ion-button
        size="small"
        fill="outline"
        [disabled]="busy() || !projectRef()"
        (click)="open()"
        >{{
          busy()
            ? 'Preparing graph…'
            : storage()
              ? 'Open database graph in CodeGrapher'
              : 'Open project graph in CodeGrapher'
        }}</ion-button
      >
    } @else if (busy()) {
      <p role="status">Preparing graph…</p>
    }
    @if (graph()) {
      <ion-button size="small" fill="clear" (click)="download()"
        >Download graph snapshot</ion-button
      >
      @if (canPublish()) {
        <ion-button
          size="small"
          fill="clear"
          [disabled]="busy()"
          (click)="preparePublication()"
          >Save snapshot to repository…</ion-button
        >
      }
    }
    @if (message()) {
      <p role="status">{{ message() }}</p>
    }
    @if (error()) {
      <p role="alert">
        {{ error() }}
        @if (graph()) {
          Download this snapshot, then import it at
        } @else {
          Reopen the graph with current access, or import a previously
          downloaded snapshot at
        }
        <a
          href="https://codegrapher.dev/datatug"
          target="_blank"
          rel="noopener noreferrer"
          >CodeGrapher</a
        >.
      </p>
    }
    @if (publication(); as publication) {
      <p>
        This saves asset names, declared relationships, and schema metadata to
        the public repository {{ publication.repository }}. Query bodies,
        credentials, endpoints, and rows are omitted. Review the downloaded file
        before uploading it.
      </p>
      <ion-button size="small" (click)="download()"
        >Save snapshot file</ion-button
      >
      <a
        [href]="publication.uploadHref"
        target="_blank"
        rel="noopener noreferrer"
        >Upload the saved file in GitHub</a
      >
      <p>
        GitHub applies your normal repository access and commit/PR workflow.
        Upload as <code>{{ publication.file }}</code
        >, then paste its raw URL pinned to the resulting commit.
      </p>
      <ion-input
        label="Immutable snapshot URL"
        labelPlacement="stacked"
        type="url"
        [value]="snapshotUrl()"
        (ionInput)="snapshotUrl.set($event.detail.value || '')"
      />
      <ion-button size="small" [disabled]="busy()" (click)="verifyPublication()"
        >Verify and create README link</ion-button
      >
      @if (markdown()) {
        <ion-textarea
          label="README link"
          labelPlacement="stacked"
          readonly
          [value]="markdown()"
          [autoGrow]="true"
        /><ion-button size="small" (click)="copyMarkdown()"
          >Copy Markdown</ion-button
        >
      }
    }
  </section>`,
  styles: [
    `
      :host {
        display: block;
      }
      p {
        margin: 0.35rem 0;
      }
      input,
      textarea {
        display: block;
        width: min(100%, 48rem);
        font: inherit;
      }
      textarea {
        min-height: 5rem;
      }
      a {
        margin-inline: 0.4rem;
      }
    `,
  ],
})
export class GraphActionsComponent {
  readonly projectRef = input<IProjectRef | undefined>();
  readonly storage = input<StorageGraphInput | undefined>();
  /** False when the page starts `open()` from elsewhere (a menu): only what follows opening the graph shows here. */
  readonly launcher = input(true);
  readonly graph = signal<DataGraph | undefined>(undefined);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly publication = signal<
    | {
        repository: string;
        uploadHref: string;
        file: string;
        path: string;
        digest: string;
      }
    | undefined
  >(undefined);
  readonly snapshotUrl = signal('');
  readonly markdown = signal('');
  private readonly service = inject(ProjectGraphService);
  private readonly receiver = inject(CODEGRAPHER_ORIGIN);
  private readonly navigation = inject(GraphNavigationService);
  private readonly scope = useDetectivePageContext();
  private abort = new AbortController();
  private generation = 0;
  private pendingPopup: Window | null = null;
  private lastStorageMetadata: object | undefined;
  private metadataScopeIdentity: string | undefined;
  private readonly storageInvalidated = signal(false);
  private readonly viewerKey = signal<string | undefined>(undefined);
  private readonly publicRepository = signal<string | undefined>(undefined);
  readonly canPublish = computed(() => {
    const ref = this.projectRef();
    return (
      !!ref &&
      !ref.projectApi &&
      ['github', 'github.com'].includes(ref.storeId) &&
      this.publicRepository() === JSON.stringify(ref)
    );
  });
  constructor() {
    effect(() => {
      this.projectRef();
      const storage = this.storage(),
        metadata = storage?.metadataToken ?? storage,
        identity = this.scope.identity();
      if (metadata !== this.lastStorageMetadata) {
        this.lastStorageMetadata = metadata;
        this.metadataScopeIdentity = identity;
        this.storageInvalidated.set(false);
      } else if (metadata && identity !== this.metadataScopeIdentity) {
        this.storageInvalidated.set(true);
      }
      this.scope.identity();
      this.reset();
    });
    combineLatest([
      inject(SneatAuthStateService).authState,
      inject(DatatugNavContextService).currentProject,
    ])
      .pipe(
        map(([auth, project]) =>
          JSON.stringify([auth.status, auth.user?.uid, project?.ref]),
        ),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe((key) => {
        if (
          this.viewerKey() !== undefined &&
          this.viewerKey() !== key &&
          this.storage()
        )
          this.storageInvalidated.set(true);
        this.viewerKey.set(key);
        this.reset();
      });
    inject(DestroyRef).onDestroy(() => {
      this.reset();
      this.abort.abort();
    });
  }
  private reset(): void {
    const interrupted = untracked(() => this.busy() || !!this.graph()),
      cancellation =
        'Project or access context changed. Reopen the graph from this DataTug page.',
      priorCancellation = untracked(() => this.error() === cancellation);
    this.pendingPopup?.close();
    this.pendingPopup = null;
    this.generation++;
    this.abort.abort();
    this.abort = new AbortController();
    this.graph.set(undefined);
    this.error.set(interrupted || priorCancellation ? cancellation : '');
    this.message.set('');
    this.publicRepository.set(undefined);
    this.publication.set(undefined);
    this.snapshotUrl.set('');
    this.markdown.set('');
    this.busy.set(false);
  }
  async open(): Promise<void> {
    const ref = this.projectRef();
    if (!ref || this.busy()) return;
    if (
      this.storage() &&
      (this.storageInvalidated() ||
        this.metadataScopeIdentity !== this.scope.identity())
    ) {
      this.error.set(
        'Database access changed. Reload this database page before exporting its schema.',
      );
      return;
    }
    this.abort.abort();
    this.abort = new AbortController();
    const controller = this.abort,
      signal = controller.signal,
      generation = ++this.generation,
      scopeIdentity = this.scope.identity();
    let handoffStarted = false;
    const popup = window.open('about:blank', '_blank');
    this.pendingPopup = popup;
    if (popup)
      popup.document.body.textContent = 'Preparing your DataTug graph…';
    this.publicRepository.set(undefined);
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const input = this.storage();
      if (input) await this.service.requireReadable(ref, signal);
      const storage = input
        ? await this.service.enrichStorage(ref, input, signal)
        : undefined;
      const projected = storage
        ? storageGraph(
            await this.service.context(ref, storage.name, signal),
            storage,
          )
        : await this.service.project(
            ref,
            signal,
            this.scope.detectiveRoutesOpen() ? this.scope.context() : undefined,
          );
      if (storage) await this.service.requireReadable(ref, signal);
      const graph = await this.navigation.seal(projected, ref);
      if (
        signal.aborted ||
        generation !== this.generation ||
        scopeIdentity !== this.scope.identity() ||
        (storage && this.metadataScopeIdentity !== this.scope.identity())
      )
        return;
      this.graph.set(graph);
      void this.checkPublicRepository(ref, generation, signal);
      if (!popup || popup.closed)
        throw new Error('The graph window was blocked or closed.');
      handoffStarted = true;
      await sendDataGraph(
        graph,
        popup,
        this.receiver,
        signal,
        window,
        () =>
          generation === this.generation &&
          scopeIdentity === this.scope.identity(),
      );
      this.pendingPopup = null;
      if (generation === this.generation)
        this.message.set(
          'Graph opened in CodeGrapher. This temporary view is kept in that tab only.',
        );
    } catch {
      if (generation === this.generation)
        this.error.set(
          signal.aborted
            ? 'Graph collection was cancelled or exceeded its time limit. Retry with current project access.'
            : 'Could not open the graph. Check metadata access, then retry.',
        );
      if (popup && !popup.closed && !handoffStarted) popup.close();
    } finally {
      clearTimeout(timer);
      if (generation === this.generation) this.busy.set(false);
    }
  }
  download(): void {
    const graph = this.graph();
    if (!graph) return;
    const url = URL.createObjectURL(
      new Blob([graphSnapshotText(graph)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download =
      this.publication()?.file ?? 'datatug-' + graph.kind + '-graph.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  private async checkPublicRepository(
    ref: IProjectRef,
    generation: number,
    signal: AbortSignal,
  ): Promise<void> {
    if (ref.projectApi || !['github', 'github.com'].includes(ref.storeId))
      return;
    const address = this.service.address(ref);
    if (!address) return;
    try {
      const response = await fetch(
        'https://api.github.com/repos/' +
          encodeURIComponent(address.org) +
          '/' +
          encodeURIComponent(address.repo),
        {
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        },
      );
      if (!response.ok) return;
      const repository = (await response.json()) as { private?: boolean };
      if (
        repository.private === false &&
        !signal.aborted &&
        generation === this.generation &&
        JSON.stringify(ref) === JSON.stringify(this.projectRef())
      )
        this.publicRepository.set(JSON.stringify(ref));
    } catch {
      /* Unknown or private repositories have no publication action. */
    }
  }
  async preparePublication(): Promise<void> {
    const ref = this.projectRef(),
      graph = this.graph();
    if (!ref || !graph || !this.canPublish()) return;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      const address = this.service.address(ref);
      if (!address) throw new Error();
      const response = await fetch(
        'https://api.github.com/repos/' +
          encodeURIComponent(address.org) +
          '/' +
          encodeURIComponent(address.repo),
        {
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: this.abort.signal,
        },
      );
      if (!response.ok) throw new Error();
      const repo = (await response.json()) as {
        private?: boolean;
        default_branch?: string;
      };
      if (repo.private !== false || !repo.default_branch) throw new Error();
      const digest = await snapshotDigest(graphSnapshotText(graph));
      if (generation !== this.generation) return;
      const file =
          'datatug-' + graph.kind + '-graph-' + digest.slice(0, 16) + '.json',
        path = [address.folder, 'graphs', file].filter(Boolean).join('/');
      this.publication.set({
        repository: address.org + '/' + address.repo,
        file,
        path,
        digest,
        uploadHref:
          'https://github.com/' +
          encodeURIComponent(address.org) +
          '/' +
          encodeURIComponent(address.repo) +
          '/upload/' +
          encodeURIComponent(repo.default_branch) +
          '/' +
          [address.folder, 'graphs']
            .filter(Boolean)
            .map((s) => s.split('/').map(encodeURIComponent).join('/'))
            .join('/'),
      });
    } catch {
      if (generation === this.generation) this.publicRepository.set(undefined);
      if (generation === this.generation)
        this.error.set(
          'A public repository could not be verified. Download a private snapshot instead, or retry when repository access is available.',
        );
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
  async verifyPublication(): Promise<void> {
    const publication = this.publication();
    if (!publication) return;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      const source = new URL(this.snapshotUrl());
      const parts = source.pathname.slice(1).split('/').map(decodeURIComponent);
      if (
        source.origin !== 'https://raw.githubusercontent.com' ||
        source.search ||
        source.hash ||
        parts.slice(0, 2).join('/') !== publication.repository ||
        !/^[a-f0-9]{40}$/.test(parts[2] ?? '') ||
        parts.slice(3).join('/') !== publication.path
      )
        throw new Error();
      const response = await fetch(source, {
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: this.abort.signal,
      });
      if (!response.ok) throw new Error();
      const reader = response.body?.getReader();
      if (!reader) throw new Error();
      let size = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 4 * 1024 * 1024) {
          await reader.cancel();
          throw new Error();
        }
        chunks.push(next.value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      if (
        (await snapshotDigest(new TextDecoder().decode(bytes))) !==
        publication.digest
      )
        throw new Error();
      if (generation !== this.generation) return;
      this.markdown.set(
        '[Open ' +
          this.graph()?.kind +
          ' graph in CodeGrapher](' +
          publicGraphHref(source.href, publication.digest) +
          ')',
      );
    } catch {
      if (generation === this.generation)
        this.error.set(
          'Use the raw URL of this exact uploaded file at a full commit SHA. Its bytes must match the downloaded snapshot.',
        );
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
  async copyMarkdown(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.markdown());
      this.message.set('README link copied.');
    } catch {
      this.message.set('Select and copy the README link above.');
    }
  }
}
