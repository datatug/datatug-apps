import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Window as BrowserWindow } from 'happy-dom';
import { DOCUMENT } from '@angular/common';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SNEAT_FIREBASE_AUTH } from '@sneat/app-auth';
import type { Auth, User } from 'firebase/auth';
import {
  FEEDBACK_HOST_AUTH,
  ImproveItFeedbackComponent,
  ImproveItFeedbackTrigger,
  PRODUCT_PROFILES,
} from '@datatug/product-profiles';
import { provideFeedbackHostAuth } from './feedback-host-auth.provider';

const source = readFileSync(
  resolve(
    process.cwd(),
    'libs/datatug/product-profiles/src/lib/feedback/improveit-widget.production.fixture.txt',
  ),
  'utf8',
);
const endpoint = 'https://improveit.now';
const challenge = 'synthetic_frame_challenge_1';
const syntheticWidgetAccount = { userID: 'synthetic-widget-B' };
let browser: BrowserWindow;
let doc: Document;
let roots: ShadowRoot[];
let observer: {
  next(user: User | null): void;
  error(error: Error): void;
  complete(): void;
};
let unsubscribe: ReturnType<typeof vi.fn>;
let currentUser: User | null;

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected the feedback fixture element');
  return value;
}

function user(name: string, anonymous = false) {
  return {
    uid: name,
    isAnonymous: anonymous,
    getIdToken: vi.fn(async () => `synthetic-id-token-${name}`),
  } as unknown as User;
}
function emit(selected: User | null) {
  currentUser = selected;
  observer.next(selected);
}

beforeEach(() => {
  currentUser = null;
  unsubscribe = vi.fn();
  browser = new BrowserWindow({
    url: 'https://datatug.app/home',
    settings: {
      disableJavaScriptFileLoading: true,
      enableIframePageLoading: true,
      fetch: {
        interceptor: { beforeAsyncRequest: () => new Promise(() => undefined) },
      },
    },
  });
  doc = browser.document as unknown as Document;
  roots = [];
  const append = doc.head.append.bind(doc.head);
  vi.spyOn(doc.head, 'append').mockImplementation((...nodes) => {
    for (const node of nodes)
      if (node instanceof browser.HTMLScriptElement)
        node.type = 'application/json';
    append(...nodes);
  });
  const attach = browser.HTMLElement.prototype.attachShadow;
  vi.spyOn(browser.HTMLElement.prototype, 'attachShadow').mockImplementation(
    function (this: InstanceType<typeof browser.HTMLElement>, options) {
      const root = attach.call(this, options);
      roots.push(root as unknown as ShadowRoot);
      return root;
    },
  );
  // Real Firebase onIdTokenChanged delegates to this existing Auth owner.
  const auth = {
    get currentUser() {
      return currentUser;
    },
    onIdTokenChanged(next: typeof observer) {
      observer = next;
      return unsubscribe;
    },
  } as unknown as Auth;
  TestBed.configureTestingModule({
    imports: [ImproveItFeedbackComponent],
    providers: [
      provideZonelessChangeDetection(),
      { provide: DOCUMENT, useValue: doc },
      { provide: SNEAT_FIREBASE_AUTH, useValue: auth },
      provideFeedbackHostAuth(),
    ],
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  browser.close();
});

async function open() {
  const fixture = TestBed.createComponent(ImproveItFeedbackComponent);
  fixture.componentRef.setInput('config', PRODUCT_PROFILES.datatug.feedback);
  fixture.componentRef.setInput('launcher', false);
  await fixture.whenStable();
  const trigger = TestBed.inject(ImproveItFeedbackTrigger);
  const button = doc.createElement('button');
  doc.body.append(button);
  button.addEventListener('click', (event) => trigger.open(event));
  button.click();
  const script = required(doc.querySelector<HTMLScriptElement>('script'));
  const current = vi
    .spyOn(doc, 'currentScript', 'get')
    .mockReturnValue(script as HTMLScriptElement);
  try {
    new Function('window', 'document', 'location', source)(
      browser,
      doc,
      browser.location,
    );
  } finally {
    current.mockRestore();
  }
  script.dispatchEvent(new Event('load'));
  await fixture.whenStable();
  const frame = required(roots[0].querySelector('iframe'));
  const frameWindow = required(frame.contentWindow);
  const post = vi.spyOn(frameWindow, 'postMessage');
  const message = (
    data: object,
    origin = endpoint,
    sourceWindow = frameWindow,
  ) => {
    browser.dispatchEvent(
      new browser.MessageEvent('message', {
        origin,
        source: sourceWindow as never,
        data,
      }),
    );
  };
  message({ type: 'improveit:ready', challenge });
  const latest = () =>
    post.mock.calls.findLast(([data]) => data.auth)?.[0] as {
      type: string;
      generation: number;
      auth: { revision: number; status: string };
    };
  const request = async (
    id: string,
    forceRefresh = false,
    origin = endpoint,
  ) => {
    const state = latest();
    message(
      {
        type: 'improveit:auth-request',
        // A frame's independent account claim cannot select the host's identity.
        ...syntheticWidgetAccount,
        requestID: id,
        challenge,
        generation: state.generation,
        revision: state.auth.revision,
        forceRefresh,
      },
      origin,
    );
    for (let turn = 0; turn < 12; turn++) await Promise.resolve();
  };
  return { fixture, trigger, button, frame, post, message, latest, request };
}

it('answers widget B identity claims with app A through the real SDK and existing Firebase owner', async () => {
  const a = user('app-A');
  currentUser = a;
  const f = await open();
  expect(f.latest().auth.status).toBe('pending');
  await f.request('pending_A');
  expect(a.getIdToken).not.toHaveBeenCalled();
  emit(a);
  await f.request('request_A', true);
  expect(a.getIdToken).toHaveBeenCalledWith(true);
  expect(f.post).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: 'improveit:auth-token',
      token: 'synthetic-id-token-app-A',
      status: 'ok',
    }),
    endpoint,
  );
  expect(new URL(f.frame.src).searchParams.get('hostAuth')).toBe('1');
  // The parent has no access to independent iframe identity/storage; only host A is sent.
  expect(JSON.stringify(f.post.mock.calls)).not.toContain('synthetic-widget-B');
  expect(f.frame.src).not.toContain('synthetic-id-token');
  expect(doc.documentElement.outerHTML).not.toContain('synthetic-id-token');
  expect(browser.localStorage.length).toBe(0);
  expect(browser.sessionStorage.length).toBe(0);
  for (const call of f.post.mock.calls) expect(call[1]).toBe(endpoint);
  const count = f.post.mock.calls.length;
  await f.request('wrong_origin', false, 'https://improveit.now.evil.invalid');
  f.message({ type: 'improveit:ready', challenge }, endpoint, browser as never);
  expect(f.post).toHaveBeenCalledTimes(count);
});

it('fences an in-flight app A token when the app switches to C, then uses C', async () => {
  const f = await open();
  const a = user('app-A');
  let resolveToken!: (token: string) => void;
  vi.mocked(a.getIdToken).mockReturnValue(
    new Promise((done) => {
      resolveToken = done;
    }),
  );
  emit(a);
  await f.request('stale_A');
  const c = user('app-C');
  emit(c);
  resolveToken('synthetic-stale-A');
  await Promise.resolve();
  await Promise.resolve();
  await f.request('current_C');
  expect(
    f.post.mock.calls.filter(([data]) => data.type === 'improveit:auth-token'),
  ).toEqual([
    [expect.objectContaining({ token: 'synthetic-id-token-app-C' }), endpoint],
  ]);
});

it('observes hidden logout immediately and reopens the same host-managed frame signed out', async () => {
  const f = await open();
  emit(user('app-A'));
  required(roots[0].querySelector('dialog')).close();
  emit(null);
  expect(f.latest().auth.status).toBe('signed-out');
  expect(unsubscribe).not.toHaveBeenCalled();
  f.button.click();
  expect(roots[0].querySelector('iframe')).toBe(f.frame);
  expect(f.latest().auth.status).toBe('signed-out');
  const count = f.post.mock.calls.length;
  await f.request('after_logout');
  expect(f.post).toHaveBeenCalledTimes(count);
  expect(new URL(f.frame.src).searchParams.get('hostAuth')).toBe('1');
});

it('never requests anonymous tokens, fences errors and unsubscribes on component destruction', async () => {
  const f = await open();
  const anonymous = user('anonymous', true);
  emit(anonymous);
  expect(f.latest().auth.status).toBe('signed-out');
  await f.request('anonymous');
  expect(anonymous.getIdToken).not.toHaveBeenCalled();
  emit(user('app-A'));
  required(roots[0].querySelector('dialog')).close();
  observer.error(new Error('synthetic-private-error'));
  expect(f.latest().auth.status).toBe('error');
  await f.request('after_error');
  expect(JSON.stringify(f.post.mock.calls)).not.toContain(
    'synthetic-private-error',
  );
  f.fixture.destroy();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(f.latest().auth.status).toBe('signed-out');
  emit(user('late-account'));
  expect(f.latest().auth.status).toBe('signed-out');
  expect(await TestBed.inject(FEEDBACK_HOST_AUTH).getIdToken(false)).toBeNull();
});

it('rechecks the app identity after awaiting a token even before the Firebase observer delivers a switch', async () => {
  const port = TestBed.inject(FEEDBACK_HOST_AUTH);
  const stop = port.subscribe(vi.fn());
  const a = user('app-A');
  let resolveToken!: (token: string) => void;
  vi.mocked(a.getIdToken).mockReturnValue(
    new Promise((done) => {
      resolveToken = done;
    }),
  );
  emit(a);
  const pending = port.getIdToken(false);
  currentUser = user('app-C');
  resolveToken('synthetic-stale-A');
  expect(await pending).toBeNull();
  stop();
  stop();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

it('fences token access if the existing Firebase observer completes', async () => {
  const port = TestBed.inject(FEEDBACK_HOST_AUTH);
  const notify = vi.fn();
  const stop = port.subscribe(notify);
  emit(user('app-A'));
  observer.complete();
  expect(notify).toHaveBeenLastCalledWith('error');
  expect(await port.getIdToken(false)).toBeNull();
  stop();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
