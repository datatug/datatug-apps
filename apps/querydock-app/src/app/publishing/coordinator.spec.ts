import { describe, expect, it, vi } from 'vitest';
import { exportSnapshot, snapshotDigest } from '@datatug/querydock';
import { SAMPLE_SNAPSHOT } from '../sample';
import { QueryDockPublicationCoordinator } from './coordinator';
import type {
  PublicationContext,
  PublicationMetadata,
  PublicationSession,
} from './contracts';
const id = 'published_abcdefghijklmnop';
const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((yes) => (resolve = yes));
  return { promise, resolve };
};
async function setup() {
  let context: PublicationContext = {
    localId: 'local',
    snapshot: structuredClone(SAMPLE_SNAPSHOT),
    valid: true,
  };
  let session: PublicationSession | null = null,
    uid: string | null = 'owner',
    epoch = 1;
  const token = vi.fn(async () => 'request-local-token');
  const account: PublicationSession = {
    uid: 'owner',
    currentUid: () => uid,
    epoch: () => epoch,
    token,
  };
  const stored: Record<string, PublicationMetadata> = {};
  const repository = {
    load: vi.fn(async () => stored),
    put: vi.fn(async (key: string, value: PublicationMetadata) => {
      stored[key] = structuredClone(value);
    }),
    close: vi.fn(),
  };
  const login = vi.fn(async () => {
    session = account;
    return account;
  });
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    const data = JSON.parse(init?.body as string);
    return Response.json({
      id,
      revision: data.expectedRevision ? data.expectedRevision + 1 : 1,
      digest: data.digest,
      canonicalUrl: `https://querydock.run/sql/${id}/${data.expectedRevision ? data.expectedRevision + 1 : 1}`,
    });
  });
  let key = 0;
  const hash = vi.fn(snapshotDigest);
  const coordinator = new QueryDockPublicationCoordinator(repository, {
    context: () => context,
    session: () => session,
    login,
    fetch: fetcher,
    digest: hash,
    key: () => `key_${++key}`,
  });
  await coordinator.initialize();
  coordinator.contextChanged();
  return {
    coordinator,
    repository,
    stored,
    login,
    fetcher,
    token,
    hash,
    account,
    context: () => context,
    change: (patch: Partial<PublicationContext>) => {
      context = { ...context, ...patch };
      coordinator.contextChanged();
    },
    signOut: () => {
      uid = null;
      epoch++;
    },
    signInOwner: () => {
      uid = 'owner';
      epoch++;
    },
    signInOther: () => {
      uid = 'other';
      epoch++;
    },
    session: () => {
      session = account;
    },
  };
}
describe('online publication coordinator', () => {
  it('calls the default browser transport with its global receiver', async () => {
    const f = await setup();
    const nativeFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(function (
        this: unknown,
        input: RequestInfo | URL,
        init?: RequestInit,
      ) {
        if (this !== globalThis) throw new TypeError('Illegal invocation');
        return f.fetcher(input, init);
      });
    try {
      const coordinator = new QueryDockPublicationCoordinator(f.repository, {
        context: f.context,
        session: () => f.account,
        login: async () => f.account,
        key: () => 'browser_native_transport',
      });
      await coordinator.initialize();
      coordinator.contextChanged();
      await coordinator.save(async () => true);
      expect(coordinator.shareReceipt()?.id).toBe(id);
      expect(nativeFetch).toHaveBeenCalledOnce();
      expect(f.fetcher.mock.calls[0][1]).toMatchObject({
        method: 'POST',
        credentials: 'omit',
        headers: { Authorization: 'Bearer request-local-token' },
      });
    } finally {
      nativeFetch.mockRestore();
    }
  });
  it('constructs/restores locally without auth/network and invalid buffers block before login', async () => {
    const f = await setup();
    expect(f.login).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled();
    f.change({ valid: false });
    await f.coordinator.save(async () => true);
    expect(f.login).not.toHaveBeenCalled();
    expect(f.repository.put).not.toHaveBeenCalled();
    expect(f.coordinator.message()).toMatch(/invalid/);
  });
  it('login and unlisted confirmation cancellation never send a request or change the snapshot', async () => {
    const f = await setup(),
      before = exportSnapshot(f.context().snapshot);
    await f.coordinator.save(async () => false);
    expect(f.login).toHaveBeenCalledOnce();
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(exportSnapshot(f.context().snapshot)).toBe(before);
  });
  it('persists exact captured retry bytes/key before send; credentials and token are request-local', async () => {
    const f = await setup();
    f.fetcher.mockRejectedValueOnce(new Error('network unavailable'));
    await f.coordinator.save(async () => true);
    const first = f.fetcher.mock.calls[0];
    expect(f.stored.local.attempts).toHaveLength(1);
    expect(JSON.stringify(f.stored)).not.toContain('request-local-token');
    await f.coordinator.retry('local', f.stored.local.attempts[0]);
    expect(f.fetcher.mock.calls[1][1]?.body).toBe(first[1]?.body);
    expect(f.fetcher.mock.calls[1][0]).toBe(first[0]);
    expect(first[1]).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { Authorization: 'Bearer request-local-token' },
    });
    expect(f.stored.local.attempts).toHaveLength(0);
    expect(f.coordinator.shareReceipt()?.revision).toBe(1);
  });
  it('parameter edits invalidate Share; next append uses fresh key and expected revision', async () => {
    const f = await setup();
    await f.coordinator.save(async () => true);
    const changed = { ...f.context().snapshot, title: 'Changed private title' };
    f.change({ snapshot: changed });
    expect(f.coordinator.shareReceipt()).toBeNull();
    await f.coordinator.save(async () => true);
    const a = JSON.parse(f.fetcher.mock.calls[0][1]?.body as string),
      b = JSON.parse(f.fetcher.mock.calls[1][1]?.body as string);
    expect(b.idempotencyKey).not.toBe(a.idempotencyKey);
    expect(b.expectedRevision).toBe(1);
    expect(b.digest).not.toBe(a.digest);
    expect(f.coordinator.shareReceipt()?.revision).toBe(2);
  });
  it('fences late login and token completions after fiddle/edit/account transitions', async () => {
    const f = await setup(),
      pending = deferred<string>();
    f.session();
    f.token.mockReturnValueOnce(pending.promise);
    const save = f.coordinator.save(async () => true);
    await vi.waitFor(() => expect(f.token).toHaveBeenCalled());
    f.change({ localId: 'another' });
    pending.resolve('old-token');
    await save;
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.coordinator.shareReceipt()).toBeNull();
    f.change({ localId: 'local' });
    const token = deferred<string>();
    f.token.mockReturnValueOnce(token.promise);
    const again = f.coordinator.save(async () => true);
    await vi.waitFor(() => expect(f.token).toHaveBeenCalledTimes(2));
    f.signOut();
    token.resolve('wrong-user-token');
    await again;
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it('late HTTP cannot acknowledge a different digest and retains captured recovery attempt', async () => {
    const f = await setup(),
      response = deferred<Response>();
    f.fetcher.mockReturnValueOnce(response.promise);
    const saving = f.coordinator.save(async () => true);
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalled());
    const body = JSON.parse(f.fetcher.mock.calls[0][1]?.body as string);
    f.change({
      snapshot: { ...f.context().snapshot, title: 'Never overwrite this edit' },
    });
    response.resolve(
      Response.json({
        id,
        revision: 1,
        digest: body.digest,
        canonicalUrl: `https://querydock.run/sql/${id}/1`,
      }),
    );
    await saving;
    expect(f.coordinator.shareReceipt()).toBeNull();
    expect(f.context().snapshot.title).toBe('Never overwrite this edit');
    expect(f.stored.local.attempts).toHaveLength(1);
  });
  it('recovery storage failure prevents HTTP rather than losing idempotency metadata', async () => {
    const f = await setup();
    f.repository.put.mockRejectedValueOnce(new Error('quota exhausted'));
    await f.coordinator.save(async () => true);
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.coordinator.message()).toContain('quota exhausted');
  });
  it('409 leaves the original immutable receipt and exact pending request available', async () => {
    const f = await setup();
    await f.coordinator.save(async () => true);
    f.change({ snapshot: { ...f.context().snapshot, title: 'Conflict' } });
    f.fetcher.mockResolvedValueOnce(
      Response.json(
        { error: { code: 'revision_conflict', action: 'reload_latest' } },
        { status: 409 },
      ),
    );
    await f.coordinator.save(async () => true);
    expect(f.stored.local.receipts.owner.revision).toBe(1);
    expect(f.stored.local.attempts).toHaveLength(1);
    expect(f.coordinator.message()).toContain('revision_conflict');
  });
  it('pending owner deletion survives errors/reload and only204 releases it; public404 is insufficient', async () => {
    const f = await setup();
    await f.coordinator.save(async () => true);
    f.fetcher.mockResolvedValueOnce(
      Response.json({ error: { code: 'cleanup_pending' } }, { status: 503 }),
    );
    await f.coordinator.delete('local', id, async () => true);
    expect(f.stored.local.deletions).toEqual([{ uid: 'owner', id }]);
    expect(f.coordinator.shareReceipt()).toBeNull();
    const next = new QueryDockPublicationCoordinator(f.repository, {
      context: f.context,
      session: () => f.account,
      login: async () => f.account,
      fetch: f.fetcher,
    });
    await next.initialize();
    next.contextChanged();
    f.fetcher.mockResolvedValueOnce(
      Response.json({ error: { code: 'not_found' } }, { status: 404 }),
    );
    await next.delete('local', id, async () => true);
    expect(f.stored.local.deletions).toHaveLength(1);
    await next.delete('local', id, async () => true);
    expect(f.stored.local.deletions).toHaveLength(0);
    expect(f.stored.local.receipts.owner).toBeUndefined();
  });
  it('refuses wrong digest/canonical URL receipts and preserves pending recovery', async () => {
    const f = await setup();
    f.fetcher.mockResolvedValueOnce(
      Response.json({
        id,
        revision: 1,
        digest: '0'.repeat(64),
        canonicalUrl: 'https://attacker.test/',
      }),
    );
    await f.coordinator.save(async () => true);
    expect(f.stored.local.attempts).toHaveLength(1);
    expect(f.coordinator.shareReceipt()).toBeNull();
  });
  it('dispose fences late storage/session and response completions', async () => {
    const f = await setup(),
      pending = deferred<string>();
    f.session();
    f.token.mockReturnValueOnce(pending.promise);
    const save = f.coordinator.save(async () => true);
    await vi.waitFor(() => expect(f.token).toHaveBeenCalled());
    f.coordinator.dispose();
    pending.resolve('token');
    await save;
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.repository.close).toHaveBeenCalledOnce();
  });
  it('hash covers all snapshot fields and not online metadata', async () => {
    const f = await setup();
    await f.coordinator.save(async () => true);
    expect(f.stored.local.receipts.owner.digest).toBe(
      await snapshotDigest(f.context().snapshot),
    );
    expect(exportSnapshot(f.context().snapshot)).not.toContain('receipts');
  });
});

describe('publishing asynchronous authority boundaries', () => {
  it('late hash and login completions cannot start writes for a changed draft', async () => {
    const f = await setup();
    await vi.waitFor(() => expect(f.coordinator.digest()).not.toBeNull());
    const hash = deferred<string>();
    f.hash.mockReturnValueOnce(hash.promise);
    const saving = f.coordinator.save(async () => true);
    await vi.waitFor(() => expect(f.hash).toHaveBeenCalledTimes(2));
    f.change({
      snapshot: { ...f.context().snapshot, title: 'edited during hashing' },
    });
    hash.resolve('a'.repeat(64));
    await saving;
    expect(f.fetcher).not.toHaveBeenCalled();
    const login = deferred<PublicationSession | null>();
    f.login.mockReturnValueOnce(login.promise);
    // A fresh coordinator has no signed-in account reference, so exercise its suspended login directly.
    const next = new QueryDockPublicationCoordinator(f.repository, {
      context: f.context,
      session: () => null,
      login: () => login.promise,
      fetch: f.fetcher,
    });
    await next.initialize();
    next.contextChanged();
    const again = next.save(async () => true);
    f.change({ localId: 'another' });
    next.contextChanged();
    login.resolve(f.account);
    await again;
    expect(f.fetcher).not.toHaveBeenCalled();
  });
  it('explicit conflict-base refresh preserves edits and issues a fresh key at the new expected revision', async () => {
    const f = await setup();
    await f.coordinator.save(async () => true);
    f.change({
      snapshot: { ...f.context().snapshot, title: 'My conflict edits' },
    });
    f.fetcher.mockResolvedValueOnce(
      Response.json({ error: { code: 'conflict' } }, { status: 409 }),
    );
    await f.coordinator.save(async () => true);
    const failed = JSON.parse(f.fetcher.mock.calls[1][1]?.body as string);
    f.fetcher.mockResolvedValueOnce(
      Response.json({
        id,
        revision: 2,
        digest: await snapshotDigest(SAMPLE_SNAPSHOT),
        snapshot: SAMPLE_SNAPSHOT,
      }),
    );
    await f.coordinator.refreshBase(id, async () => true);
    expect(f.context().snapshot.title).toBe('My conflict edits');
    await f.coordinator.save(async () => true);
    const appended = JSON.parse(f.fetcher.mock.calls[3][1]?.body as string);
    expect(appended.expectedRevision).toBe(2);
    expect(appended.idempotencyKey).not.toBe(failed.idempotencyKey);
    expect(appended.snapshot.title).toBe('My conflict edits');
  });
  it('new content gets a new key without losing an earlier uncertain request', async () => {
    const f = await setup();
    f.fetcher.mockRejectedValueOnce(new Error('uncertain network result'));
    await f.coordinator.save(async () => true);
    const original = f.stored.local.attempts[0];
    f.change({ snapshot: { ...f.context().snapshot, title: 'New content' } });
    await f.coordinator.save(async () => true);
    expect(
      JSON.parse(f.fetcher.mock.calls[1][1]?.body as string).idempotencyKey,
    ).not.toBe(original.key);
    expect(f.stored.local.attempts).toContainEqual(original);
  });
  it('sign-out/account epoch changes fence an HTTP response before receipt adoption', async () => {
    const f = await setup(),
      pending = deferred<Response>();
    f.fetcher.mockReturnValueOnce(pending.promise);
    const saving = f.coordinator.save(async () => true);
    await vi.waitFor(() => expect(f.fetcher).toHaveBeenCalled());
    f.signOut();
    const body = JSON.parse(f.fetcher.mock.calls[0][1]?.body as string);
    pending.resolve(
      Response.json({
        id,
        revision: 1,
        digest: body.digest,
        canonicalUrl: `https://querydock.run/sql/${id}/1`,
      }),
    );
    await saving;
    expect(f.stored.local.receipts.owner).toBeUndefined();
    expect(f.stored.local.attempts).toHaveLength(1);
  });
});

it('resumes pending owner cleanup from a removed local draft while current raw buffers are invalid', async () => {
  const f = await setup();
  await f.coordinator.save(async () => true);
  f.fetcher.mockResolvedValueOnce(
    Response.json({ error: { code: 'cleanup_pending' } }, { status: 503 }),
  );
  await f.coordinator.delete('local', id, async () => true);
  expect(f.stored.local.deletions).toHaveLength(1);
  f.change({
    localId: 'another-local-fiddle',
    valid: false,
    bufferKey: 'unfinished parameter and mapping',
    snapshot: { ...f.context().snapshot, title: '' },
  });
  await f.coordinator.delete('local', id, async () => true);
  expect(f.stored.local.deletions).toHaveLength(0);
  expect(f.context().bufferKey).toBe('unfinished parameter and mapping');
  expect(f.context().snapshot.title).toBe('');
});

it('recovering an older uncertain create preserves a newer active receipt and makes the old ID deletable', async () => {
  const f = await setup();
  f.fetcher.mockRejectedValueOnce(new Error('uncertain create A'));
  await f.coordinator.save(async () => true);
  const first = f.stored.local.attempts[0],
    newId = 'newer_abcdefghijklmnop';
  f.change({ snapshot: { ...f.context().snapshot, title: 'New create B' } });
  const digest = await snapshotDigest(f.context().snapshot);
  f.fetcher.mockResolvedValueOnce(
    Response.json({
      id: newId,
      revision: 1,
      digest,
      canonicalUrl: `https://querydock.run/sql/${newId}/1`,
    }),
  );
  await f.coordinator.save(async () => true);
  await f.coordinator.retry('local', first);
  expect(f.stored.local.receipts.owner.id).toBe(newId);
  expect(f.coordinator.shareReceipt()?.id).toBe(newId);
  expect(f.stored.local.publications?.map((p) => p.receipt.id)).toEqual(
    expect.arrayContaining([id, newId]),
  );
  await f.coordinator.delete('local', id, async () => true);
  expect(f.stored.local.publications?.map((p) => p.receipt.id)).toEqual([
    newId,
  ]);
});

it('public404 revokes Share eligibility without treating it as authenticated cleanup completion', async () => {
  const f = await setup();
  await f.coordinator.save(async () => true);
  expect(f.coordinator.shareReceipt()).not.toBeNull();
  f.coordinator.markUnavailable(id);
  expect(f.coordinator.shareReceipt()).toBeNull();
  expect(f.stored.local.receipts.owner.id).toBe(id);
  f.coordinator.markAvailable(id);
  expect(f.coordinator.shareReceipt()?.id).toBe(id);
});
