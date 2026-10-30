import { computed, signal } from '@angular/core';
import {
  exportSnapshot,
  snapshotDigest,
  SNAPSHOT_MAX_BYTES,
} from '@datatug/querydock';
import { boundedJson, checkResponse, receipt, readPublication } from './api';
import {
  emptyMetadata,
  type PublicationContext,
  type PublicationMetadata,
  type PublicationMetadataRepository,
  type PublicationSession,
  type SaveAttempt,
} from './contracts';
interface Frame {
  readonly localId: string;
  readonly json: string;
  readonly generation: number;
  readonly requireValid: boolean;
  readonly bufferKey: string;
}
interface Ports {
  context(): PublicationContext;
  session(): PublicationSession | null;
  login(): Promise<PublicationSession | null>;
  fetch?: typeof fetch;
  key?: () => string;
  digest?: typeof snapshotDigest;
}
/** No Firebase imports. All mutation authority comes from a request-local token. */
export class QueryDockPublicationCoordinator {
  readonly metadata = signal<Readonly<Record<string, PublicationMetadata>>>({});
  readonly ready = signal(false);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly digest = signal<string | null>(null);
  readonly unavailable = signal<readonly string[]>([]);
  readonly #contextVersion = signal(0);
  readonly currentMetadata = computed(() => {
    this.#contextVersion();
    return this.#data(this.ports.context().localId);
  });
  readonly shareReceipt = computed(() => {
    const data = this.currentMetadata(),
      digest = this.digest();
    const uid = this.ports.session()?.uid;
    const preferred =
      uid && Object.hasOwn(data.receipts, uid) ? data.receipts[uid] : undefined;
    const candidate = [
      ...(preferred ? [preferred] : []),
      ...Object.values(data.receipts),
      ...(data.publications ?? []).map((p) => p.receipt),
      ...(data.source ? [data.source] : []),
    ].find(
      (r) =>
        r.digest === digest &&
        !this.unavailable().includes(r.id) &&
        !data.deletions.some((d) => d.id === r.id),
    );
    return candidate ?? null;
  });
  #generation = 0;
  #operation = 0;
  #disposed = false;
  #controller: AbortController | undefined;
  #fingerprint = '';
  #initializing: Promise<void> | undefined;
  readonly #fetch: typeof fetch;
  readonly #hash: typeof snapshotDigest;
  constructor(
    private readonly repository: PublicationMetadataRepository,
    private readonly ports: Ports,
  ) {
    this.#fetch = (ports.fetch ?? globalThis.fetch).bind(globalThis);
    this.#hash = ports.digest ?? snapshotDigest;
  }
  initialize(): Promise<void> {
    return (this.#initializing ??= (async () => {
      try {
        const data = await this.repository.load();
        if (!this.#disposed) {
          this.metadata.set(data);
          this.ready.set(true);
        }
      } catch {
        this.message.set(
          'Could not restore online recovery metadata. Online actions are disabled; browser edits remain intact.',
        );
      }
    })());
  }
  contextChanged(): void {
    let fingerprint = 'invalid';
    try {
      const context = this.ports.context();
      fingerprint = `${context.localId}:${context.valid}:${JSON.stringify(context.snapshot)}:${context.bufferKey ?? ''}`;
    } catch {
      /* Invalid raw editor state is deliberately ineligible. */
    }
    if (fingerprint === this.#fingerprint) return;
    this.#fingerprint = fingerprint;
    this.#generation++;
    this.#operation++;
    this.#controller?.abort();
    this.#controller = undefined;
    this.busy.set(false);
    this.digest.set(null);
    this.#contextVersion.update((v) => v + 1);
    const generation = this.#generation,
      context = this.ports.context();
    if (!context.valid) return;
    void this.#hash(context.snapshot).then(
      (value) => {
        if (!this.#disposed && generation === this.#generation)
          this.digest.set(value);
      },
      () => undefined,
    );
  }
  #capture(requireValid = true) {
    if (this.#disposed || !this.ready())
      throw new Error('Online recovery storage is not ready.');
    const context = this.ports.context();
    if (requireValid && !context.valid)
      throw new Error(
        'Fix invalid editor, parameter and mapping values before publishing.',
      );
    return {
      localId: context.localId,
      json: requireValid
        ? exportSnapshot(context.snapshot)
        : JSON.stringify(context.snapshot),
      requireValid,
      bufferKey: context.bufferKey ?? '',
      generation: this.#generation,
    };
  }
  #check(frame: Frame, session?: PublicationSession, epoch?: number): void {
    const context = this.ports.context();
    if (
      this.#disposed ||
      frame.generation !== this.#generation ||
      (frame.requireValid && !context.valid) ||
      context.localId !== frame.localId ||
      (frame.requireValid
        ? exportSnapshot(context.snapshot)
        : JSON.stringify(context.snapshot)) !== frame.json ||
      (context.bufferKey ?? '') !== frame.bufferKey
    )
      throw new Error(
        'Draft changed. Your edits are preserved; review and try again.',
      );
    if (
      session &&
      (session.currentUid() !== session.uid ||
        session.epoch() !== epoch ||
        this.ports.session() !== session)
    )
      throw new Error(
        'Account changed. Sign in again before retrying this owner-bound request.',
      );
  }
  async #persist(localId: string, value: PublicationMetadata): Promise<void> {
    const data = this.metadata();
    await this.repository.put(
      localId,
      value,
      Object.hasOwn(data, localId) ? data[localId] : undefined,
    );
    if (!this.#disposed)
      this.metadata.update((data) => ({ ...data, [localId]: value }));
  }
  #data(localId: string) {
    const data = this.metadata();
    return Object.hasOwn(data, localId) ? data[localId] : emptyMetadata();
  }
  async #account(frame: Frame) {
    const session = this.ports.session() ?? (await this.ports.login());
    this.#check(frame);
    if (!session)
      throw new Error('Sign-in cancelled. Browser edits are unchanged.');
    const epoch = session.epoch();
    this.#check(frame, session, epoch);
    return { session, epoch };
  }
  async #run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    const operation = ++this.#operation;
    this.busy.set(true);
    this.message.set('');
    try {
      await action();
    } catch (error) {
      if (!this.#disposed && operation === this.#operation)
        this.message.set(
          error instanceof Error
            ? error.message
            : 'Online action failed; your edits remain local.',
        );
    } finally {
      if (!this.#disposed && operation === this.#operation)
        this.busy.set(false);
    }
  }
  save(confirm: () => Promise<boolean>): Promise<void> {
    return this.#run(async () => {
      const frame = this.#capture(),
        { session, epoch } = await this.#account(frame);
      if (!(await confirm())) return;
      this.#check(frame, session, epoch);
      const digest = await this.#hash(JSON.parse(frame.json));
      this.#check(frame, session, epoch);
      const data = this.#data(frame.localId),
        previous = Object.hasOwn(data.receipts, session.uid)
          ? data.receipts[session.uid]
          : undefined;
      if (previous && data.deletions.some((d) => d.id === previous.id))
        throw new Error(
          'Finish pending deletion before publishing this fiddle again.',
        );
      const target =
        '/api/querydock/fiddles' +
        (previous ? `/${previous.id}/revisions` : '');
      let attempt = data.attempts.find(
        (a) =>
          a.uid === session.uid &&
          a.digest === digest &&
          a.path === target &&
          JSON.parse(a.body).expectedRevision === previous?.revision,
      );
      if (!attempt) {
        if (data.attempts.length >= 128)
          throw new Error(
            'Resolve pending save retries before creating more requests.',
          );
        const key = (this.ports.key ?? (() => crypto.randomUUID()))();
        const path =
          '/api/querydock/fiddles' +
          (previous ? `/${previous.id}/revisions` : '');
        const body = JSON.stringify({
          snapshot: JSON.parse(frame.json),
          digest,
          idempotencyKey: key,
          ...(previous ? { expectedRevision: previous.revision } : {}),
        });
        if (new TextEncoder().encode(body).length > SNAPSHOT_MAX_BYTES)
          throw new Error(
            'Online request exceeds 512 KiB; reduce the draft before publishing.',
          );
        attempt = { uid: session.uid, key, path, body, digest };
        await this.#persist(frame.localId, {
          ...data,
          attempts: [...data.attempts, attempt],
        });
        this.#check(frame, session, epoch);
      }
      await this.#send(frame, attempt, session, epoch);
    });
  }
  retry(localId: string, attempt: SaveAttempt): Promise<void> {
    return this.#run(async () => {
      const frame = this.#capture();
      if (localId !== frame.localId)
        throw new Error('Select the local fiddle for this save retry.');
      if (
        !this.#data(localId).attempts.some(
          (a) => a.key === attempt.key && a.body === attempt.body,
        )
      )
        throw new Error('Save retry is no longer pending.');
      const { session, epoch } = await this.#account(frame);
      if (session.uid !== attempt.uid)
        throw new Error(
          'This retry belongs to another account. Sign in as its owner.',
        );
      await this.#send(frame, attempt, session, epoch);
    });
  }
  async #send(
    frame: Frame,
    attempt: SaveAttempt,
    session: PublicationSession,
    epoch: number,
  ) {
    const token = await session.token();
    this.#check(frame, session, epoch);
    if (!token)
      throw new Error('Sign in again to obtain a verified account token.');
    const controller = (this.#controller = new AbortController());
    const response = await this.#fetch(attempt.path, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: attempt.body,
    });
    this.#check(frame, session, epoch);
    await checkResponse(response);
    const saved = receipt(await boundedJson(response));
    this.#check(frame, session, epoch);
    const expected = JSON.parse(attempt.body).expectedRevision;
    if (
      saved.digest !== attempt.digest ||
      (expected !== undefined &&
        (saved.revision !== expected + 1 ||
          !attempt.path.includes(`/${saved.id}/`))) ||
      (expected === undefined && saved.revision !== 1)
    )
      throw new Error(
        'Server receipt does not match the captured save request.',
      );
    const data = this.#data(frame.localId),
      existing = Object.hasOwn(data.receipts, session.uid)
        ? data.receipts[session.uid]
        : undefined;
    const latest =
      existing &&
      (existing.id !== saved.id || existing.revision > saved.revision)
        ? existing
        : saved;
    await this.#persist(frame.localId, {
      ...data,
      receipts: { ...data.receipts, [session.uid]: latest },
      publications: [
        ...(data.publications ?? []).filter(
          (p) => !(p.uid === session.uid && p.receipt.id === saved.id),
        ),
        {
          uid: session.uid,
          receipt:
            (data.publications ?? []).find(
              (p) =>
                p.uid === session.uid &&
                p.receipt.id === saved.id &&
                p.receipt.revision > saved.revision,
            )?.receipt ?? saved,
        },
      ],
      attempts: data.attempts.filter((a) => a.key !== attempt.key),
    });
    this.#check(frame, session, epoch);
    this.message.set('Saved online as an unlisted immutable revision.');
  }
  delete(
    localId: string,
    id: string,
    confirm: () => Promise<boolean>,
  ): Promise<void> {
    return this.#run(async () => {
      const frame = this.#capture(false),
        { session, epoch } = await this.#account(frame),
        data = this.#data(localId);
      const pending = data.deletions.find(
        (d) => d.uid === session.uid && d.id === id,
      );
      if (
        !pending &&
        data.source?.id !== id &&
        !(data.publications ?? []).some(
          (p) => p.uid === session.uid && p.receipt.id === id,
        ) &&
        !Object.entries(data.receipts).some(
          ([uid, r]) => uid === session.uid && r.id === id,
        )
      )
        throw new Error('Only a recorded owner can delete this publication.');
      if (!pending && !(await confirm())) return;
      this.#check(frame, session, epoch);
      if (!pending) {
        await this.#persist(localId, {
          ...data,
          deletions: [...data.deletions, { uid: session.uid, id }],
        });
        this.#check(frame, session, epoch);
      }
      const token = await session.token();
      this.#check(frame, session, epoch);
      if (!token)
        throw new Error(
          'Account token unavailable. Retry deletion after sign-in.',
        );
      const controller = (this.#controller = new AbortController());
      const response = await this.#fetch(`/api/querydock/fiddles/${id}`, {
        method: 'DELETE',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${token}` },
      });
      this.#check(frame, session, epoch);
      if (response.status !== 204) {
        await checkResponse(response);
        throw new Error(
          'Deletion is incomplete. Retry authenticated cleanup; public 404 is not completion.',
        );
      }
      const current = this.#data(localId),
        receipts = { ...current.receipts };
      for (const [uid, r] of Object.entries(receipts))
        if (r.id === id) delete receipts[uid];
      await this.#persist(localId, {
        ...current,
        receipts,
        publications: (current.publications ?? []).filter(
          (p) => p.receipt.id !== id,
        ),
        deletions: current.deletions.filter((d) => d.id !== id),
        attempts: current.attempts.filter((a) => !a.path.includes(`/${id}/`)),
        ...(current.source?.id === id ? { source: undefined } : {}),
      });
      this.#check(frame, session, epoch);
      this.message.set(
        'Online deletion and cleanup completed. Browser draft retained.',
      );
    });
  }
  refreshBase(
    id: string,
    confirm: (revision: number) => Promise<boolean>,
  ): Promise<void> {
    return this.#run(async () => {
      const frame = this.#capture(),
        { session, epoch } = await this.#account(frame),
        data = this.#data(frame.localId);
      if (
        !Object.hasOwn(data.receipts, session.uid) ||
        data.receipts[session.uid]?.id !== id
      )
        throw new Error(
          'Sign in as the recorded owner to resolve this revision conflict.',
        );
      const latest = await readPublication(id, undefined, this.#fetch);
      this.#check(frame, session, epoch);
      if (!(await confirm(latest.receipt.revision))) return;
      this.#check(frame, session, epoch);
      await this.#persist(frame.localId, {
        ...data,
        receipts: { ...data.receipts, [session.uid]: latest.receipt },
      });
      this.#check(frame, session, epoch);
      this.message.set(
        'Latest revision is the append base. Local content is unchanged; review before saving a new revision.',
      );
    });
  }
  async setSource(
    localId: string,
    source: NonNullable<PublicationMetadata['source']>,
  ): Promise<void> {
    await this.initialize();
    if (!this.ready() || this.#disposed)
      throw new Error('Publication recovery storage is unavailable.');
    await this.#persist(localId, {
      ...emptyMetadata(),
      source,
      forkedFrom: { id: source.id, revision: source.revision },
    });
  }
  markUnavailable(id: string): void {
    this.unavailable.update((ids) => (ids.includes(id) ? ids : [...ids, id]));
  }
  markAvailable(id: string): void {
    this.unavailable.update((ids) => ids.filter((value) => value !== id));
  }
  accountChanged(): void {
    this.#generation++;
    this.#operation++;
    this.#controller?.abort();
    this.busy.set(false);
  }
  dispose(): void {
    this.#disposed = true;
    this.#generation++;
    this.#controller?.abort();
    this.repository.close();
  }
}
