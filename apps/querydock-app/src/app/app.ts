import { LocalWorkspaceController } from '@datatug/querydock-ui/controller';
import { LocalWorkspaceComponent } from '@datatug/querydock-ui/workspace';
import { assertSafeAuthLocation } from './publishing/auth-location';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  EnvironmentInjector,
  InjectionToken,
  computed,
  inject,
  signal,
  effect,
  untracked,
} from '@angular/core';
import { AlertController, IonButton } from '@ionic/angular';
import {
  IndexedDbQueryDockDraftRepository,
  QueryDockWorkspaceController,
  exportSnapshot,
  snapshotDigest,
} from '@datatug/querydock';
import { iframeMarkup } from './embed/route';
import { SAMPLE_SNAPSHOT } from './sample';
import { QueryDockPublicationCoordinator } from './publishing/coordinator';
import { IndexedDbPublicationMetadata } from './publishing/metadata';
import {
  PUBLIC_ID,
  readPublication,
  PublicationApiError,
} from './publishing/api';
import type {
  PublicationMetadataRepository,
  PublicationSession,
  PublicationReceipt,
  PendingDeletion,
} from './publishing/contracts';
import { PUBLICATION_LABELS, type PublicationLabel } from './publishing/labels';
export const QUERYDOCK_PUBLICATION_REPOSITORY =
  new InjectionToken<PublicationMetadataRepository>(
    'QUERYDOCK_PUBLICATION_REPOSITORY',
    { providedIn: 'root', factory: () => new IndexedDbPublicationMetadata() },
  );
export const QUERYDOCK_LOGIN = new InjectionToken<
  (language: string) => Promise<PublicationSession | null>
>('QUERYDOCK_LOGIN', {
  providedIn: 'root',
  factory: () => {
    const injector = inject(EnvironmentInjector);
    return async (language: string) => {
      assertSafeAuthLocation(language);
      const { openQueryDockLogin } = await import('./publishing/login-modal');
      return openQueryDockLogin(injector, language);
    };
  },
});
export const QUERYDOCK_WORKSPACE =
  new InjectionToken<QueryDockWorkspaceController>('QUERYDOCK_WORKSPACE', {
    providedIn: 'root',
    factory: () =>
      new QueryDockWorkspaceController(
        new IndexedDbQueryDockDraftRepository(),
        SAMPLE_SNAPSHOT,
      ),
  });
@Component({
  selector: 'querydock-root',
  imports: [LocalWorkspaceComponent, IonButton],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App extends LocalWorkspaceController {
  readonly #login = inject(QUERYDOCK_LOGIN);
  readonly #publicationRepository = inject(QUERYDOCK_PUBLICATION_REPOSITORY);
  #session: PublicationSession | null = null;
  #publicRead = 0;
  #publicReadController: AbortController | undefined;
  readonly signedIn = signal(false);
  readonly publication = new QueryDockPublicationCoordinator(
    this.#publicationRepository,
    {
      context: () => ({
        localId: this.workspace.drafts.workspace().activeFiddleId,
        snapshot: this.snapshot(),
        bufferKey: JSON.stringify([
          this.parameterBuffers(),
          this.parameterErrors(),
          this.mappingBuffer(),
          this.mappingError(),
        ]),
        valid:
          this.workspace.ready() &&
          !this.workspace.validationError() &&
          !this.hasParameterError(),
      }),
      session: () => this.#session,
      login: async () => {
        this.#session = await this.#login(this.locale());
        this.signedIn.set(!!this.#session);
        return this.#session;
      },
    },
  );
  readonly recoveredPublications = computed(() => {
    const data = this.publication.currentMetadata();
    return (data.publications ?? []).filter(
      (p) => !Object.values(data.receipts).some((r) => r.id === p.receipt.id),
    );
  });
  readonly publicNotice = signal('');
  readonly copiedLink = signal('');
  readonly pendingDeletions = computed(() =>
    Object.entries(this.publication.metadata()).flatMap(([localId, data]) =>
      data.deletions.map((value) => ({ ...value, localId })),
    ),
  );
  constructor() {
    super(inject(QUERYDOCK_WORKSPACE), inject(AlertController));
    void this.workspace.initialize().then(() => this.openRoute());
    void this.publication.initialize();
    effect(() => {
      this.workspace.ready();
      this.snapshot();
      this.workspace.drafts.workspace();
      this.workspace.validationError();
      this.hasParameterError();
      untracked(() => {
        this.publication.contextChanged();
        this.copiedLink.set('');
      });
    });
    effect(() => {
      const url = this.publication.shareReceipt()?.canonicalUrl;
      untracked(() => {
        if (this.copiedLink() !== url) this.copiedLink.set('');
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.#publicRead++;
      this.#publicReadController?.abort();
      this.workspace.dispose();
      this.publication.dispose();
    });
  }
  p(key: PublicationLabel): string {
    return PUBLICATION_LABELS[this.locale()][key];
  }
  async signOutOnline(): Promise<void> {
    this.publication.accountChanged();
    this.#session = null;
    this.signedIn.set(false);
    try {
      const { signOutPublication } =
        await import('./publishing/firebase-session');
      await signOutPublication();
    } catch {
      this.publicNotice.set('Sign-out failed. Browser edits are unchanged.');
    }
  }
  saveOnline(): void {
    void this.publication.save(() => this.confirm(this.p('unlisted')));
  }
  async shareOnline(embed = false): Promise<void> {
    this.publicNotice.set('');
    try {
      const frame = this.snapshot(),
        localId = this.workspace.drafts.workspace().activeFiddleId;
      if (this.workspace.validationError() || this.hasParameterError())
        throw new Error(this.p('needsSave'));
      const saved = this.publication.shareReceipt();
      if (!saved) throw new Error(this.p('needsSave'));
      if (
        (await snapshotDigest(frame)) !== saved.digest ||
        exportSnapshot(frame) !== exportSnapshot(this.snapshot()) ||
        localId !== this.workspace.drafts.workspace().activeFiddleId ||
        this.hasParameterError() ||
        this.workspace.validationError()
      )
        throw new Error(this.p('needsSave'));
      await navigator.clipboard.writeText(
        embed
          ? iframeMarkup(saved.canonicalUrl, frame.title)
          : saved.canonicalUrl,
      );
      this.copiedLink.set(saved.canonicalUrl);
      this.publicNotice.set(this.p(embed ? 'embedCopied' : 'copied'));
    } catch (error) {
      this.publicNotice.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
    }
  }
  forkLocally(): void {
    const source = this.publication.shareReceipt() ?? this.latestReceipt();
    if (!source) return;
    let id: string | undefined;
    this.mutate((drafts) => {
      id = drafts.createFiddle(this.snapshot());
    });
    if (id) {
      void this.publication.setSource(id, source).then(
        () => this.publicNotice.set(this.p('forked')),
        (error) => this.publicNotice.set(String(error)),
      );
    }
  }
  readonly deleteConfirmation = () => this.confirm(this.p('deleteConfirm'));
  deleteOnline(): void {
    const saved = this.latestReceipt();
    if (saved)
      void this.publication.delete(
        this.workspace.drafts.workspace().activeFiddleId,
        saved.id,
        () => this.confirm(this.p('deleteConfirm')),
      );
    else this.publicNotice.set(this.p('signIn'));
  }
  retryDeletion(pending: PendingDeletion & { localId: string }): void {
    void this.publication.delete(pending.localId, pending.id, () =>
      this.confirm(this.p('deleteConfirm')),
    );
  }
  resolveRevision(): void {
    const saved = this.latestReceipt();
    if (saved)
      void this.publication.refreshBase(saved.id, (revision) =>
        this.confirm(
          this.locale() === 'ru'
            ? `Использовать ревизию ${revision} как основу следующего сохранения? Локальные правки останутся.`
            : `Use revision ${revision} as the next append base? Your local edits remain unchanged.`,
        ),
      );
  }
  async openRoute(): Promise<void> {
    const route =
      /^\/sql\/([A-Za-z0-9_-]{16,128})(?:\/([1-9][0-9]*))?\/?$/.exec(
        location.pathname,
      );
    if (route)
      await this.openPublic(route[1], route[2] ? Number(route[2]) : undefined);
  }
  async openPublic(id: string, revision?: number): Promise<void> {
    if (!PUBLIC_ID.test(id)) return;
    if (
      !this.workspace.ready() ||
      this.workspace.validationError() ||
      this.hasParameterError()
    ) {
      this.publicNotice.set(this.t('editInvalid'));
      return;
    }
    const generation = ++this.#publicRead;
    this.#publicReadController?.abort();
    const controller = (this.#publicReadController = new AbortController());
    const localId = this.workspace.drafts.workspace().activeFiddleId,
      before = exportSnapshot(this.snapshot());
    try {
      await this.publication.initialize();
      const saved = await readPublication(
        id,
        revision,
        fetch,
        controller.signal,
      );
      if (
        generation !== this.#publicRead ||
        !this.workspace.ready() ||
        this.workspace.validationError() ||
        this.hasParameterError() ||
        localId !== this.workspace.drafts.workspace().activeFiddleId ||
        before !== exportSnapshot(this.snapshot())
      )
        throw new Error(
          'Draft changed while loading. Your edits are preserved.',
        );
      this.publication.markAvailable(saved.receipt.id);
      const savedJson = exportSnapshot(saved.snapshot);
      const existing = this.workspace.drafts
        .workspace()
        .drafts.find((draft) => {
          const data = this.publication.metadata()[draft.id];
          const known = [
            ...(data?.source ? [data.source] : []),
            ...Object.values(data?.receipts ?? {}),
          ];
          return (
            known.some(
              (r) =>
                r.id === saved.receipt.id &&
                r.revision === saved.receipt.revision &&
                r.digest === saved.receipt.digest,
            ) && exportSnapshot(draft.snapshot) === savedJson
          );
        });
      let created = '';
      this.workspace.mutate((drafts) => {
        if (existing) {
          created = existing.id;
          drafts.selectFiddle(existing.id);
        } else created = drafts.createFiddle(saved.snapshot);
      });
      this.resetTransitionBuffers();
      if (!existing) await this.publication.setSource(created, saved.receipt);
      this.publicNotice.set(
        `${this.p('source')}: ${saved.receipt.id}/${saved.receipt.revision}`,
      );
    } catch (error) {
      if (generation !== this.#publicRead) return;
      if (error instanceof PublicationApiError && error.status === 404)
        this.publication.markUnavailable(id);
      let unchanged = false;
      try {
        unchanged =
          localId === this.workspace.drafts.workspace().activeFiddleId &&
          before === exportSnapshot(this.snapshot());
      } catch {
        /* Invalid late edits are retained without an unrelated read error. */
      }
      if (unchanged) this.publicNotice.set(this.p('unavailable'));
    }
  }
  latestReceipt(): PublicationReceipt | undefined {
    const data = this.publication.currentMetadata(),
      uid = this.#session?.uid;
    if (uid)
      return (
        (Object.hasOwn(data.receipts, uid) ? data.receipts[uid] : undefined) ??
        data.source
      );
    return data.source ?? Object.values(data.receipts)[0];
  }
}
