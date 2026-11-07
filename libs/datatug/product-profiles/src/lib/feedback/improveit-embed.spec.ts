import { createHash } from 'node:crypto';
import { Window as BrowserWindow } from 'happy-dom';
import { ImproveItEmbed, type FeedbackConfig } from './improveit-embed';
import type { FeedbackHostAuth } from './feedback-host-auth';

// Reviewed producer candidate bytes. Producer deployment and exact-byte live verification precede consumer release.
import source from './improveit-widget.production.fixture.txt?raw';
const config: FeedbackConfig = {
  space: 'ao58m',
  app: '6ab80540f38eed0c2824cda29c3fcd2d',
  origins: ['https://datatug.app'],
};
const windows: BrowserWindow[] = [];
function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected the feedback fixture element');
  return value;
}
function setup(
  url = 'https://datatug.app/sql/#s=private',
  eligible: () => boolean = () => true,
  localFrames = false,
  hostAuth?: FeedbackHostAuth,
) {
  const browser = new BrowserWindow({
    url,
    settings: {
      disableJavaScriptFileLoading: true,
      disableIframePageLoading: !localFrames,
      enableIframePageLoading: localFrames,
      fetch: {
        interceptor: { beforeAsyncRequest: () => new Promise(() => undefined) },
      },
    },
  });
  windows.push(browser);
  const win = browser as unknown as Window & {
    ImproveIt?: {
      open(): void;
      close(): void;
      readonly sourceScript?: HTMLScriptElement;
      readonly appID?: string;
      readonly spaceID?: string;
    };
  };
  const doc = browser.document as unknown as Document;
  const append = doc.head.append.bind(doc.head);
  vi.spyOn(doc.head, 'append').mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (node instanceof browser.HTMLScriptElement)
        node.type = 'application/json';
    }
    append(...nodes);
  });
  const ready = vi.fn(),
    failed = vi.fn();
  const embed = new ImproveItEmbed(
    doc,
    win,
    config,
    ready,
    failed,
    undefined,
    eligible,
    hostAuth,
  );
  const script = () =>
    doc.querySelector<HTMLScriptElement>(
      'script[src="https://improveit.now/widget.js"]',
    );
  const roots: ShadowRoot[] = [];
  const attach = browser.HTMLElement.prototype.attachShadow;
  vi.spyOn(browser.HTMLElement.prototype, 'attachShadow').mockImplementation(
    function (this: InstanceType<typeof browser.HTMLElement>, options) {
      const root = attach.call(this, options);
      roots.push(root as unknown as ShadowRoot);
      return root;
    },
  );
  const load = (
    selected?: HTMLScriptElement,
    beforeNotification?: () => void,
  ) => {
    const pending = selected ?? script();
    if (!pending) throw new Error('No pending widget script');
    const current = vi
      .spyOn(doc, 'currentScript', 'get')
      .mockReturnValue(pending);
    try {
      new Function('window', 'document', 'location', source)(
        win,
        doc,
        win.location,
      );
    } finally {
      current.mockRestore();
    }
    const host = doc.querySelector<HTMLElement>('[data-improveit-host]');
    beforeNotification?.();
    pending.dispatchEvent(new browser.Event('load') as unknown as Event);
    return host;
  };
  return { browser, win, doc, embed, ready, failed, script, load, roots };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const win of windows.splice(0)) win.close();
});

it('pins the frozen producer SDK contract fixture', () => {
  expect(createHash('sha256').update(source).digest('hex')).toBe(
    '4d39e67be807f7fe0dbc30ee1f5ef3331f1632f5afca856b5558159f4241ec08',
  );
});

it('refuses unsupported host-auth SDKs before any iframe navigation', () => {
  const port = { getIdToken: vi.fn(), subscribe: vi.fn() };
  const f = setup(undefined, undefined, false, port);
  f.embed.setEnabled(true);
  f.embed.open();
  f.load(undefined, () => {
    f.win.ImproveIt = {
      ...required(f.win.ImproveIt),
      configureSneatAuth: undefined,
    } as typeof f.win.ImproveIt;
  });
  expect(f.roots[0].querySelector('iframe')).toBeNull();
  expect(f.doc.querySelector('[data-improveit-host]')).toBeNull();
  expect(port.subscribe).not.toHaveBeenCalled();
});

it('binds one host owner for the document and disconnects only after its final view is destroyed', () => {
  const unsubscribe = vi.fn();
  const port: FeedbackHostAuth = {
    getIdToken: vi.fn(),
    subscribe: vi.fn(() => unsubscribe),
  };
  const f = setup(undefined, undefined, false, port);
  f.embed.setEnabled(true);
  f.embed.open();
  f.load();
  const shared = new ImproveItEmbed(
    f.doc,
    f.win,
    config,
    vi.fn(),
    undefined,
    undefined,
    undefined,
    port,
  );
  shared.setEnabled(true);
  f.embed.destroy();
  expect(unsubscribe).not.toHaveBeenCalled();
  shared.cancel();
  shared.setEnabled(true);
  shared.open();
  expect(port.subscribe).toHaveBeenCalledTimes(1);
  const independent = new ImproveItEmbed(f.doc, f.win, config, vi.fn());
  independent.setEnabled(true);
  independent.open();
  shared.destroy();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(f.doc.querySelector('[data-improveit-host]')).toBeNull();
  independent.open();
  expect(f.doc.querySelector('[data-improveit-host]')).toBeNull();
  independent.destroy();
});

it('never opts the protected local-frame transport into host authentication', () => {
  const port = { getIdToken: vi.fn(), subscribe: vi.fn() };
  const f = setup(undefined, undefined, true);
  const local = new ImproveItEmbed(
    f.doc,
    f.win,
    { ...config, transport: 'local-frame' },
    vi.fn(),
    undefined,
    undefined,
    undefined,
    port,
  );
  local.setEnabled(true);
  local.open();
  const frame = required(f.roots[0].querySelector('iframe'));
  expect(new URL(frame.src).searchParams.has('hostAuth')).toBe(false);
  expect(port.subscribe).not.toHaveBeenCalled();
  expect(port.getIdToken).not.toHaveBeenCalled();
  local.destroy();
});
it('loads no script for protected cold boots or unregistered origins', () => {
  const protectedPage = setup();
  protectedPage.embed.setEnabled(false);
  expect(protectedPage.script()).toBeNull();
  const other = setup('https://incidentius.app/');
  other.embed.setEnabled(true);
  expect(other.script()).toBeNull();
});
it.each([
  ['ru-RU', 'ru'],
  ['fr-FR', 'en'],
])('maps %s to %s in the actual widget', (language, expected) => {
  const { win, embed, script, load, roots } = setup();
  vi.spyOn(win.navigator, 'language', 'get').mockReturnValue(language);
  embed.setEnabled(true);
  embed.open();
  expect(script()?.dataset['lang']).toBe(expected);
  load();
  embed.open();
  expect(
    new URL(roots[0].querySelector('iframe')?.src ?? '').searchParams.get(
      'lang',
    ) ?? 'en',
  ).toBe(expected);
});
it('initializes the real lazy widget with identity/static screen only and opens its real dialog', () => {
  const { embed, script, load, ready, roots } = setup();
  embed.setEnabled(true);
  embed.open();
  expect(script()?.dataset).toMatchObject({
    space: config.space,
    app: config.app,
    screen: 'app',
    launcher: 'hidden',
    lang: 'en',
  });
  expect(Object.keys(script()?.dataset ?? {}).sort()).toEqual([
    'app',
    'lang',
    'launcher',
    'screen',
    'space',
  ]);
  expect(script()?.referrerPolicy).toBe('no-referrer');
  expect(ready).not.toHaveBeenCalledWith(true);
  load();
  expect(ready).toHaveBeenLastCalledWith(true);
  const frame = roots[0].querySelector('iframe');
  const dialog = roots[0].querySelector('dialog');
  expect(dialog?.open).toBe(true);
  embed.open();
  expect(dialog?.open).toBe(true);
  expect(frame?.referrerPolicy).toBe('no-referrer');
  expect([...new URL(frame?.src ?? '').searchParams.entries()]).toEqual([
    ['app', config.app],
    ['space', config.space],
    ['screen', 'app'],
    ['theme', 'light'],
  ]);
});
it.each([true, false])(
  'cannot adopt, open, close, or detach another pending SDK (same identity: %s)',
  (sameIdentity) => {
    const { win, doc, embed, script, load, roots, ready } = setup();
    embed.setEnabled(true);
    embed.open();
    const ours = script();
    if (!ours) throw new Error('Our loader did not start');
    const foreign = doc.createElement('script');
    foreign.src = 'https://improveit.now/widget.js';
    foreign.dataset['app'] = sameIdentity ? config.app : 'other-product';
    foreign.dataset['space'] = sameIdentity ? config.space : 'other-space';
    doc.head.append(foreign);
    const foreignHost = load(foreign);
    const foreignApi = win.ImproveIt;
    expect(foreignApi?.sourceScript).toBe(foreign);
    expect(foreignApi?.appID).toBe(foreign.dataset['app']);
    expect(foreignApi?.spaceID).toBe(foreign.dataset['space']);
    load(ours);
    expect(ready).not.toHaveBeenCalledWith(true);
    const foreignDialog = roots[0].querySelector('dialog');
    embed.open();
    expect(foreignDialog?.open).toBe(false);
    foreignApi?.open();
    expect(foreignDialog?.open).toBe(true);
    embed.setEnabled(false);
    embed.destroy();
    expect(foreignDialog?.open).toBe(true);
    expect(foreignHost?.isConnected).toBe(true);
    expect(win.ImproveIt).toBe(foreignApi);
  },
);
it.each(['app', 'space'] as const)(
  'rejects an SDK whose startup %s does not match the expected configuration',
  (field) => {
    const { win, embed, script, load, roots, ready } = setup();
    embed.setEnabled(true);
    embed.open();
    const pending = script();
    if (!pending) throw new Error('Our loader did not start');
    pending.dataset[field] = 'unexpected';
    const host = load();
    expect(win.ImproveIt?.sourceScript).toBe(pending);
    expect(ready).not.toHaveBeenCalledWith(true);
    embed.open();
    expect(roots[0].querySelector('dialog')?.open).toBe(false);
    embed.destroy();
    expect(host?.isConnected).toBe(true);
  },
);
it('rejects an SDK global missing ownership markers without removing its host', () => {
  const { win, embed, load, roots, ready } = setup();
  embed.setEnabled(true);
  embed.open();
  const host = load(undefined, () => {
    const api = win.ImproveIt;
    if (!api) throw new Error('SDK did not initialize');
    win.ImproveIt = Object.freeze({ open: api.open, close: api.close });
  });
  expect(ready).not.toHaveBeenCalledWith(true);
  embed.open();
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  embed.destroy();
  expect(host?.isConnected).toBe(true);
});
it('reuses the real guarded runtime after destroy/recreate without adding a message listener or script', () => {
  const { doc, win, embed, ready, load } = setup();
  const events = vi.spyOn(win, 'addEventListener');
  embed.setEnabled(true);
  embed.open();
  const host = load();
  const api = win.ImproveIt;
  embed.destroy();
  expect(host?.isConnected).toBe(false);
  const nextReady = vi.fn();
  const next = new ImproveItEmbed(doc, win, config, nextReady);
  next.setEnabled(true);
  expect(nextReady).toHaveBeenLastCalledWith(true);
  expect(host?.isConnected).toBe(true);
  expect(win.ImproveIt).toBe(api);
  expect(doc.querySelectorAll('script')).toHaveLength(1);
  expect(events.mock.calls.filter(([type]) => type === 'message')).toHaveLength(
    1,
  );
  expect(ready).toHaveBeenLastCalledWith(false);
  next.setEnabled(false);
  expect(host?.isConnected).toBe(false);
  next.setEnabled(true);
  expect(host?.isConnected).toBe(true);
});
it('reuses a pending download after destroy/recreate and notifies only its current owner', () => {
  const { doc, win, embed, ready, load } = setup();
  embed.setEnabled(true);
  embed.open();
  embed.destroy();
  const nextReady = vi.fn();
  const next = new ImproveItEmbed(doc, win, config, nextReady);
  next.setEnabled(true);
  const host = load();
  expect(nextReady).toHaveBeenLastCalledWith(true);
  expect(ready).not.toHaveBeenCalledWith(true);
  expect(host?.isConnected).toBe(true);
  expect(doc.querySelectorAll('script')).toHaveLength(1);
});
it('detaches a completed download when its owner is destroyed or enters a protected route', () => {
  const { embed, load, ready } = setup();
  embed.setEnabled(true);
  embed.open();
  embed.setEnabled(false);
  const host = load();
  expect(host?.isConnected).toBe(false);
  expect(ready).not.toHaveBeenCalledWith(true);
  embed.setEnabled(true);
  embed.open();
  expect(host?.isConnected).toBe(true);
  embed.destroy();
  expect(host?.isConnected).toBe(false);
});
it('retries only after an explicit request, deduplicates concurrent attempts, then initializes the actual script', () => {
  const { browser, embed, script, doc, failed, load, ready } = setup();
  embed.setEnabled(true);
  embed.open();
  const first = script();
  first?.dispatchEvent(new browser.Event('error') as unknown as Event);
  expect(failed).toHaveBeenLastCalledWith(true);
  expect(first?.isConnected).toBe(false);
  embed.setEnabled(false);
  embed.setEnabled(true);
  embed.open();
  expect(script()).toBeNull();
  embed.retry();
  const retry = script();
  expect(retry).not.toBeNull();
  expect(retry).not.toBe(first);
  embed.retry();
  expect(doc.querySelectorAll('script')).toHaveLength(1);
  load();
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(failed).toHaveBeenLastCalledWith(false);
});
it('never replaces or closes a foreign global or host', () => {
  const { embed, win, doc, script, ready } = setup();
  const foreign = { open: vi.fn(), close: vi.fn() };
  win.ImproveIt = foreign;
  const host = doc.createElement('div');
  host.dataset['improveitHost'] = '';
  doc.body.append(host);
  embed.setEnabled(true);
  embed.open();
  embed.retry();
  embed.destroy();
  expect(script()).toBeNull();
  expect(ready).not.toHaveBeenCalledWith(true);
  expect(win.ImproveIt).toBe(foreign);
  expect(host.isConnected).toBe(true);
  expect(foreign.close).not.toHaveBeenCalled();
});

it('renders eligibility without a script and cancels queued activation across disable/re-enable', () => {
  const { doc, win, embed, script, load, roots } = setup();
  const status = vi.fn();
  const owner = new ImproveItEmbed(doc, win, config, vi.fn(), vi.fn(), status);
  owner.setEnabled(true);
  expect(status).toHaveBeenLastCalledWith(true, false);
  expect(script()).toBeNull();
  owner.open();
  expect(status).toHaveBeenLastCalledWith(true, true);
  owner.setEnabled(false);
  owner.setEnabled(true);
  load();
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  expect(
    roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
  ).toBeNull();
  owner.open();
  expect(roots[0].querySelector('dialog')?.open).toBe(true);
  owner.destroy();
  embed.destroy();
});
it('does not read query/hash/private DOM while enabling, opening or retrying', () => {
  const { doc, win, embed, load, roots } = setup();
  const location = win.location;
  const search = vi.spyOn(location, 'search', 'get').mockImplementation(() => {
    throw new Error('private search');
  });
  const hash = vi.spyOn(location, 'hash', 'get').mockImplementation(() => {
    throw new Error('private hash');
  });
  const secret = doc.createElement('textarea');
  secret.value = 'PRIVATE_SQL_CANARY';
  doc.body.append(secret);
  embed.setEnabled(true);
  expect(doc.querySelectorAll('script, iframe, link')).toHaveLength(0);
  embed.open();
  load();
  expect(roots[0].querySelector('iframe')?.src).not.toContain('CANARY');
  expect(search).not.toHaveBeenCalled();
  expect(hash).not.toHaveBeenCalled();
});

it('rechecks exact origin when a delayed SDK completes and never opens on a new origin', () => {
  const { win, embed, load, roots } = setup();
  embed.setEnabled(true);
  embed.open();
  win.location.href = 'https://unregistered.example/?private=ORIGIN_CANARY';
  const host = load();
  expect(host?.isConnected).toBe(false);
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  expect(
    roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
  ).toBeNull();
});

it('reads the live host gate when a queued SDK completes without any owner update', () => {
  let allowed = true;
  const { embed, load, roots } = setup(undefined, () => allowed);
  embed.setEnabled(true);
  embed.open();
  allowed = false;
  const host = load();
  expect(host?.isConnected).toBe(false);
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  expect(
    roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
  ).toBeNull();
});
it('does not revive a queued open after an interruption restored before SDK completion', () => {
  let allowed = true;
  const { embed, load, roots } = setup(undefined, () => allowed);
  embed.setEnabled(true);
  embed.open();
  allowed = false;
  embed.cancel();
  allowed = true;
  embed.setEnabled(true);
  load();
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  expect(
    roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
  ).toBeNull();
  embed.open();
  expect(roots[0].querySelector('dialog')?.open).toBe(true);
});
it('rechecks the live gate and cancellation epoch after focus handlers interrupt then restore eligibility', () => {
  let allowed = true;
  const { doc, embed, load, roots } = setup(undefined, () => allowed);
  const trigger = doc.createElement('button');
  doc.body.append(trigger);
  trigger.addEventListener('focus', () => {
    allowed = false;
    embed.cancel();
    allowed = true;
    embed.setEnabled(true);
  });
  embed.setEnabled(true);
  embed.open(trigger);
  load();
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  expect(
    roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
  ).toBeNull();
});
it('fails closed when the live eligibility callback throws', () => {
  const { embed, script } = setup(undefined, () => {
    throw new Error('gate unavailable');
  });
  embed.setEnabled(true);
  embed.open();
  expect(script()).toBeNull();
});

it('uses the local frame transport without a script/global and rejects a mixed SDK claim', () => {
  const f = setup(undefined, undefined, true),
    status = vi.fn();
  const local = new ImproveItEmbed(
    f.doc,
    f.win,
    { ...config, transport: 'local-frame' },
    vi.fn(),
    vi.fn(),
    status,
  );
  local.setEnabled(true);
  expect(f.doc.querySelector('iframe,script,[data-improveit-host]')).toBeNull();
  f.embed.setEnabled(true); // A different transport cannot claim the document.
  expect(f.script()).toBeNull();
  const trigger = f.doc.createElement('button');
  f.doc.body.append(trigger);
  local.setTheme('dark');
  local.open(trigger);
  const frame = required(f.roots[0].querySelector('iframe'));
  expect(new URL(frame.src).searchParams.get('theme')).toBe('dark');
  expect(f.script()).toBeNull();
  expect(f.win.ImproveIt).toBeUndefined();
  local.setEnabled(false);
  expect(frame.isConnected).toBe(false);
  expect(f.doc.querySelector('[data-improveit-host]')).toBeNull();
  local.setEnabled(true);
  expect(f.roots[0].querySelector('iframe')).toBeNull();
  local.destroy();
  f.embed.destroy();
});

it('fences a local pending frame and focus-triggered interruption before dispatching init', () => {
  const f = setup(undefined, undefined, true);
  const local = new ImproveItEmbed(
    f.doc,
    f.win,
    { ...config, transport: 'local-frame' },
    vi.fn(),
  );
  const trigger = f.doc.createElement('button');
  f.doc.body.append(trigger);
  local.setEnabled(true);
  trigger.addEventListener('focus', () => local.cancel(), { once: true });
  local.open(trigger);
  expect(f.roots[0].querySelector('iframe')).toBeNull();
  local.setEnabled(true);
  local.open(trigger);
  const frame = required(f.roots[0].querySelector('iframe'));
  const source = frame.contentWindow;
  const post = vi.spyOn(required(source), 'postMessage');
  local.cancel();
  local.setEnabled(true);
  f.win.dispatchEvent(
    new f.browser.MessageEvent('message', {
      origin: 'https://improveit.now',
      source: source as never,
      data: { type: 'improveit:ready' },
    }) as unknown as Event,
  );
  expect(post).not.toHaveBeenCalled();
  expect(frame.isConnected).toBe(false);
  expect(f.roots[0].querySelector('dialog')?.open).toBe(false);
  local.destroy();
});
