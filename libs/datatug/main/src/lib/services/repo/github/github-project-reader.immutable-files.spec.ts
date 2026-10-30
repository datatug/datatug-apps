import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeGithub, fakeSha } from './github-fake-backend.test';
import { NO_GITHUB_FILE_STORE } from './github-file-store-api';
import { GITHUB_API_HOST, GITHUB_RAW_HOST, type GithubFetch } from './github-http';
import { GITHUB_FETCH, GITHUB_FILE_STORE, GithubProjectReaderService } from './github-project-reader.service';
import { GITHUB_AUTHORITY_CHANGED_EVENT, GITHUB_SIGNED_OUT_EVENT, GITHUB_USER_TOKEN, resetGithubTokenRejection } from './github-user-token';

const REPO = 'datatug/datatug-demo-project';
const ID = 'datatug-demo-project@datatug@demo-project-1';
const SHA = fakeSha(0xa11), OTHER_SHA = fakeSha(0xb22);
const PINNED = `${ID}@${SHA}`;
const files = { 'demo-project-1/one.json': '{"value":1}', 'demo-project-1/two.json': '{"value":2}', 'demo-project-1/empty.txt': '' };
const read = (reader: GithubProjectReaderService, id = ID, path = 'one.json') => firstValueFrom(reader.getRawText(id, path));

function setup(options: { gh?: FakeGithub; fetch?: GithubFetch; token?: string } = {}) {
  const gh = options.gh ?? new FakeGithub();
  if (!options.gh) gh.addRepo(REPO, SHA, files);
  const authority: { token?: string } = { token: options.token };
  const store = { ...NO_GITHUB_FILE_STORE, getFile: vi.fn(NO_GITHUB_FILE_STORE.getFile), putFile: vi.fn(NO_GITHUB_FILE_STORE.putFile) };
  TestBed.configureTestingModule({ providers: [
    { provide: GITHUB_FETCH, useValue: options.fetch ?? gh.fetch },
    { provide: GITHUB_FILE_STORE, useValue: store },
    { provide: GITHUB_USER_TOKEN, useValue: () => authority.token },
  ] });
  return { gh, authority, store, reader: TestBed.inject(GithubProjectReaderService) };
}

beforeEach(() => resetGithubTokenRejection());
afterEach(() => TestBed.resetTestingModule());

describe('successful immutable GitHub bytes across logical ref sessions', () => {
  it('reuses verified HEAD text/JSON/empty bytes through a SHA alias with no persistent cache', async () => {
    const { gh, reader } = setup();
    expect(await read(reader)).toBe(files['demo-project-1/one.json']);
    expect(await firstValueFrom(reader.getRawJson(PINNED, 'one.json'))).toEqual({ value: 1 });
    expect(gh.count(GITHUB_RAW_HOST)).toBe(1);
    expect(gh.count(GITHUB_API_HOST)).toBe(1);
    expect(await read(reader, ID, 'empty.txt')).toBe('');
    expect(await read(reader, PINNED, 'empty.txt')).toBe('');
    expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
  });

  it('isolates different SHA, repository and exact path', async () => {
    const { gh, reader } = setup();
    expect(await read(reader)).toContain('1');
    gh.push(REPO, OTHER_SHA, { ...files, 'demo-project-1/one.json': '{"value":3}' });
    expect(await read(reader, `${ID}@${OTHER_SHA}`)).toContain('3');
    gh.addRepo('other/datatug-demo-project', SHA, { ...files, 'demo-project-1/one.json': '{"value":4}' });
    expect(await read(reader, `datatug-demo-project@other@demo-project-1@${SHA}`)).toContain('4');
    expect(await read(reader, PINNED, 'two.json')).toContain('2');
    expect(gh.count(GITHUB_RAW_HOST)).toBe(4);
  });

  it('does not share a floating-ref success whose commit was not verified', async () => {
    const { gh, reader } = setup();
    gh.fail.api = 503;
    expect(await read(reader)).toContain('1');
    gh.fail.api = undefined;
    expect(await read(reader, PINNED)).toContain('1');
    expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
  });

  it.each([403, 404, 'network'] as const)('does not share failure/missing result %s, and recovery fetches bytes', async (failure) => {
    const { gh, reader } = setup();
    gh.fail.raw = gh.fail.mirror = failure;
    if (failure === 404) expect(await read(reader)).toBeUndefined();
    else await expect(read(reader)).rejects.toThrow();
    gh.fail.raw = gh.fail.mirror = undefined;
    expect(await read(reader, PINNED)).toContain('1');
    expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
  });

  it('retries a rejected session read without keeping its failed promise', async () => {
    const { gh, reader } = setup();
    gh.fail.raw = gh.fail.mirror = 'network';
    await expect(read(reader)).rejects.toThrow();
    gh.fail.raw = gh.fail.mirror = undefined;
    expect(await read(reader)).toContain('1');
    expect(await read(reader, PINNED)).toContain('1');
    expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
  });

  it('keeps simultaneous cold-alias cancellation independent of a successful alias', async () => {
    const gh = new FakeGithub(); gh.addRepo(REPO, SHA, files);
    let release!: () => void, entered!: () => void, firstRaw = true;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const admitted = new Promise<void>((resolve) => { entered = resolve; });
    const fetch: GithubFetch = async (url, init) => {
      const response = await gh.fetch(url, init);
      if (new URL(url).host === GITHUB_RAW_HOST && firstRaw) {
        firstRaw = false; entered(); await gate;
        throw new DOMException('Controlled cancellation', 'AbortError');
      }
      return response;
    };
    gh.fail.mirror = 503;
    const { reader } = setup({ gh, fetch });
    const first = read(reader), rejection = expect(first).rejects.toThrow();
    try {
      await admitted;
      expect(await read(reader, PINNED)).toContain('1');
      release(); await rejection;
      expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
    } finally { release(); await first.catch(() => undefined); await rejection; }
  });

  it('isolates credentials/anonymous reads and never persists token-read bytes', async () => {
    const { reader, gh, authority, store } = setup({ token: 'gho_one' });
    await read(reader); await read(reader, PINNED);
    expect(gh.count(GITHUB_RAW_HOST)).toBe(1);
    expect(store.getFile).not.toHaveBeenCalled(); expect(store.putFile).not.toHaveBeenCalled();
    authority.token = 'gho_two'; globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    await read(reader, PINNED); expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
    authority.token = undefined; globalThis.dispatchEvent(new Event(GITHUB_SIGNED_OUT_EVENT));
    await read(reader, PINNED); expect(gh.count(GITHUB_RAW_HOST)).toBe(3);
  });

  it('rejects shared insertion from an old success after sign-out and the same token returning', async () => {
    const gh = new FakeGithub(); gh.addRepo(REPO, SHA, files);
    let release!: () => void, entered!: () => void, firstRaw = true;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const admitted = new Promise<void>((resolve) => { entered = resolve; });
    const fetch: GithubFetch = async (url, init) => {
      const response = await gh.fetch(url, init);
      if (new URL(url).host === GITHUB_RAW_HOST && firstRaw) { firstRaw = false; entered(); await gate; }
      return response;
    };
    const { reader, authority } = setup({ gh, fetch, token: 'gho_one' });
    const pending = read(reader);
    try {
      await admitted;
      authority.token = undefined; globalThis.dispatchEvent(new Event(GITHUB_SIGNED_OUT_EVENT));
      authority.token = 'gho_one'; globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
      release(); await pending;
      expect(await read(reader, PINNED)).toContain('1');
      expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
    } finally { release(); await pending.catch(() => undefined); }
  });

  it('invalidates shared bytes on an authority event with an unchanged fingerprint', async () => {
    const { reader, gh } = setup({ token: 'gho_one' });
    await read(reader);
    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    await read(reader, PINNED); expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
  });

  it('bounds entries and refreshes LRU on successful alias reuse', async () => {
    const gh = new FakeGithub();
    gh.addRepo(REPO, SHA, Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`demo-project-1/f${i}.txt`, String(i)])));
    const { reader } = setup({ gh });
    for (let i = 0; i < 128; i++) await read(reader, ID, `f${i}.txt`);
    await read(reader, PINNED, 'f0.txt');
    await read(reader, ID, 'f128.txt');
    expect(await read(reader, `${ID}@main`, 'f0.txt')).toBe('0');
    expect(gh.count(GITHUB_RAW_HOST)).toBe(129);
    expect(await read(reader, `${ID}@main`, 'f1.txt')).toBe('1');
    expect(gh.count(GITHUB_RAW_HOST)).toBe(130);
  });

  it('counts UTF8 bytes rather than JavaScript characters toward 2MiB', async () => {
    const gh = new FakeGithub(), text = 'é'.repeat(80_000);
    gh.addRepo(REPO, SHA, Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`demo-project-1/f${i}.txt`, text])));
    const { reader } = setup({ gh });
    for (let i = 0; i < 14; i++) await read(reader, ID, `f${i}.txt`);
    expect(await read(reader, PINNED, 'f0.txt')).toBe(text);
    expect(gh.count(GITHUB_RAW_HOST)).toBe(15);
  });

  it('does not carry memory into another reader instance', async () => {
    const { reader, gh } = setup(); await read(reader);
    TestBed.resetTestingModule();
    await read(setup({ gh }).reader, PINNED);
    expect(gh.count(GITHUB_RAW_HOST)).toBe(2);
  });
});
