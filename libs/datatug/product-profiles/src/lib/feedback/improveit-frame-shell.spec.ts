import { Window as BrowserWindow } from 'happy-dom';
import { ImproveItFrameShell } from './improveit-frame-shell';

const ORIGIN = 'https://improveit.now';
const fixtures: { browser: BrowserWindow; shell: ImproveItFrameShell }[] = [];
function setup() {
  const browser = new BrowserWindow({
    url: 'https://datatug.app/fiddle/import?private_url_canary#private_fragment_canary',
    settings: {
      disableJavaScriptFileLoading: true,
      enableIframePageLoading: true,
      // Hold navigation at the network seam; deliver finite ready/load/error orders explicitly.
      fetch: {
        interceptor: { beforeAsyncRequest: () => new Promise(() => undefined) },
      },
    },
  });
  const doc = browser.document as unknown as Document;
  const win = browser as unknown as Window;
  const roots: ShadowRoot[] = [];
  const attach = browser.HTMLElement.prototype.attachShadow;
  vi.spyOn(browser.HTMLElement.prototype, 'attachShadow').mockImplementation(
    function (this: InstanceType<typeof browser.HTMLElement>, options) {
      const root = attach.call(this, options);
      roots.push(root as unknown as ShadowRoot);
      return root;
    },
  );
  const deadlines = new Map<number, () => void>();
  let sequence = 0,
    allowed = true;
  vi.spyOn(win, 'setTimeout').mockImplementation((callback, delay) => {
    expect(delay).toBe(15_000);
    const id = ++sequence;
    deadlines.set(id, callback as () => void);
    return id;
  });
  vi.spyOn(win, 'clearTimeout').mockImplementation((id) => {
    if (id !== undefined) deadlines.delete(id);
  });
  const status = vi.fn();
  const shell = new ImproveItFrameShell(
    doc,
    win,
    {
      app: 'registered-app',
      space: 'registered-space',
      screen: 'fixed-screen',
      origins: ['https://datatug.app'],
      transport: 'local-frame',
    },
    () => allowed,
    status,
  );
  const trigger = doc.createElement('button');
  doc.body.append(trigger, shell.host);
  trigger.focus();
  const dialog = roots[0].querySelector('dialog');
  if (!dialog) throw new Error('Feedback fixture dialog is missing');
  const frame = () => roots[0].querySelector('iframe');
  const begin = () => {
    trigger.focus();
    shell.open();
    const selected = frame();
    if (!selected?.contentWindow)
      throw new Error('Feedback fixture frame window is missing');
    const send = vi
      .spyOn(selected.contentWindow, 'postMessage')
      .mockImplementation(() => undefined);
    return { selected, send, source: selected.contentWindow };
  };
  const receive = (
    data: unknown,
    source = frame()?.contentWindow,
    origin = ORIGIN,
  ) => {
    const event = new browser.MessageEvent('message', {
      data,
      origin,
      source: source as never,
    });
    win.dispatchEvent(event as unknown as Event);
  };
  const load = (selected = frame()) => {
    if (!selected) throw new Error('Feedback fixture frame is missing');
    selected.dispatchEvent(new browser.Event('load') as unknown as Event);
  };
  const f = {
    browser,
    doc,
    win,
    shell,
    roots,
    trigger,
    dialog,
    frame,
    begin,
    receive,
    load,
    deadlines,
    status,
    deny: () => {
      allowed = false;
    },
  };
  fixtures.push(f);
  return f;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) {
    f.shell.dispose();
    f.browser.close();
  }
  vi.restoreAllMocks();
});

it('does nothing before activation and sets only fixed frame parameters before first append', () => {
  const f = setup();
  expect(f.frame()).toBeNull();
  expect(f.doc.querySelector('script,link')).toBeNull();
  const append = f.dialog.append.bind(f.dialog);
  vi.spyOn(f.dialog, 'append').mockImplementation((...nodes) => {
    const frame = nodes[0] as HTMLIFrameElement;
    expect(frame.isConnected).toBe(false);
    expect(frame.referrerPolicy).toBe('no-referrer');
    expect(frame.src).toMatch(/^https:\/\/improveit.now\/widget\?/);
    append(...nodes);
  });
  const { selected, send } = f.begin();
  const url = new URL(selected.src);
  expect([...url.searchParams.keys()].sort()).toEqual([
    'app',
    'lang',
    'screen',
    'space',
    'theme',
  ]);
  expect(url.searchParams.get('screen')).toBe('fixed-screen');
  expect(selected.src).not.toMatch(/canary|origin=|preview|demo/);
  expect(selected.allow).toBe('');
  expect(selected.hasAttribute('sandbox')).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(f.deadlines.size).toBe(1);
});

it.each(['ready-first', 'load-first'] as const)(
  'accepts %s once and retained reopen initializes immediately without a second ready/load/deadline',
  (order) => {
    const f = setup(),
      { selected, send } = f.begin();
    if (order === 'load-first') f.load();
    f.receive({ type: 'improveit:ready' });
    if (order === 'ready-first') f.load();
    expect(f.dialog.open).toBe(true);
    expect(f.deadlines.size).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toEqual([
      {
        type: 'improveit:init',
        generation: 1,
        theme: 'light',
        themeRevision: 1,
      },
      ORIGIN,
    ]);
    f.receive({ type: 'improveit:ready' });
    expect(send).toHaveBeenCalledTimes(1);
    f.shell.close();
    expect(f.doc.activeElement).toBe(f.trigger);
    expect(f.frame()).toBe(selected);
    f.shell.setTheme('dark');
    expect(send).toHaveBeenCalledTimes(1);
    f.trigger.focus();
    f.shell.open();
    expect(f.frame()).toBe(selected);
    expect(f.deadlines.size).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toMatchObject({
      type: 'improveit:init',
      generation: 2,
      theme: 'dark',
    });
    expect(send.mock.calls[1][0].themeRevision).toBeGreaterThan(1);
    f.receive({ type: 'improveit:close', generation: 1 });
    expect(f.dialog.open).toBe(true);
    f.receive({ type: 'improveit:close', generation: 2 });
    expect(f.dialog.open).toBe(false);
    expect(f.doc.activeElement).toBe(f.trigger);
  },
);

it.each([
  'b7a48893-7880-40f1-91fe-53c7f67b5578',
  'a'.repeat(16),
  'Z_9-'.repeat(25),
])(
  'accepts bounded guest ready challenge %s without echoing or changing retained reopen',
  (challenge) => {
    const f = setup(),
      { selected, send } = f.begin();
    f.receive({ type: 'improveit:ready', challenge });
    expect(f.deadlines.size).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toEqual([
      {
        type: 'improveit:init',
        generation: 1,
        theme: 'light',
        themeRevision: 1,
      },
      ORIGIN,
    ]);
    f.receive({ type: 'improveit:ready', challenge: 'replacement_nonce_123' });
    expect(send).toHaveBeenCalledTimes(1);
    f.receive({ type: 'improveit:close', generation: 1 });
    expect(f.dialog.open).toBe(false);
    f.shell.setTheme('dark');
    f.shell.open();
    expect(f.frame()).toBe(selected);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toMatchObject({
      type: 'improveit:init',
      generation: 2,
      theme: 'dark',
    });
    expect(Object.keys(send.mock.calls[1][0]).sort()).toEqual([
      'generation',
      'theme',
      'themeRevision',
      'type',
    ]);
    f.receive({ type: 'improveit:close', generation: 1 });
    expect(f.dialog.open).toBe(true);
    f.receive({ type: 'improveit:close', generation: 2 });
    expect(f.dialog.open).toBe(false);
  },
);

it('rejects malformed or foreign challenge readiness and rejects readiness from a replaced frame', () => {
  const f = setup(),
    first = f.begin();
  for (const challenge of [
    undefined,
    null,
    17,
    {},
    '',
    'a'.repeat(15),
    'a'.repeat(101),
    'not a valid nonce!',
    'a'.repeat(16) + '/',
  ])
    f.receive({ type: 'improveit:ready', challenge });
  const ready = { type: 'improveit:ready', challenge: 'valid_guest_nonce_123' };
  f.receive({ ...ready, extra: 'private_canary' });
  f.receive(ready, f.win);
  f.receive(ready, first.source, 'https://foreign.test');
  expect(first.send).not.toHaveBeenCalled();
  expect(f.deadlines.size).toBe(1);
  f.shell.close();
  const next = f.begin();
  f.receive(ready, first.source);
  expect(next.send).not.toHaveBeenCalled();
  f.receive(ready, next.source);
  expect(next.send).toHaveBeenCalledTimes(1);
  expect(next.send.mock.calls[0][0].generation).toBe(2);
  expect(JSON.stringify(next.send.mock.calls)).not.toContain('private_canary');
});

it('retains ready→close→initial-load without reopening and ignores repeat activation while open', () => {
  const f = setup(),
    { send } = f.begin();
  f.receive({ type: 'improveit:ready' });
  f.shell.open();
  expect(send).toHaveBeenCalledTimes(1);
  f.shell.close();
  f.load();
  expect(f.dialog.open).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
  f.shell.open();
  expect(f.dialog.open).toBe(true);
  expect(send.mock.calls[1][0].generation).toBe(2);
});

it('removes close-before-ready, ignores its late events, and allocates one fresh attempt on later activation', () => {
  const f = setup(),
    first = f.begin();
  f.shell.close();
  expect(f.frame()).toBeNull();
  expect(f.deadlines.size).toBe(0);
  f.receive({ type: 'improveit:ready' }, first.source);
  f.load(first.selected);
  expect(first.send).not.toHaveBeenCalled();
  expect(f.dialog.open).toBe(false);
  const next = f.begin();
  expect(next.selected).not.toBe(first.selected);
  expect(f.deadlines.size).toBe(1);
  f.receive({ type: 'improveit:ready' }, first.source);
  expect(next.send).not.toHaveBeenCalled();
  f.receive({ type: 'improveit:ready' });
  expect(next.send.mock.calls[0][0].generation).toBe(2);
});

it.each([false, true])(
  'invalidates second load with unchanged WindowProxy (intervening ready=%s)',
  (extraReady) => {
    const f = setup(),
      { send, source, selected } = f.begin();
    f.receive({ type: 'improveit:ready' });
    f.load();
    f.shell.close();
    f.shell.open();
    if (extraReady) f.receive({ type: 'improveit:ready' });
    expect(f.frame()?.contentWindow).toBe(source);
    f.load();
    expect(f.frame()).toBeNull();
    expect(f.dialog.open).toBe(false);
    expect(f.status).toHaveBeenLastCalledWith('failed');
    const count = send.mock.calls.length;
    f.receive({ type: 'improveit:ready' }, source);
    f.load(selected);
    expect(send).toHaveBeenCalledTimes(count);
  },
);

it('rejects malformed, extra-field, wrong-origin and wrong-window messages without leaking or replying', () => {
  const f = setup(),
    { send } = f.begin();
  for (const data of [
    null,
    [],
    {},
    'improveit:ready',
    { type: 'getContext' },
    { type: 'improveit:ready', sql: 'canary' },
  ])
    f.receive(data);
  f.receive({ type: 'improveit:ready' }, f.win);
  f.receive({ type: 'improveit:ready' }, undefined, 'null');
  f.receive({ type: 'improveit:ready' }, undefined, 'https://foreign.test');
  expect(send).not.toHaveBeenCalled();
  f.receive({ type: 'improveit:ready' });
  for (const generation of [0, -1, 1.2, '1', null, Number.MAX_SAFE_INTEGER + 1])
    f.receive({ type: 'improveit:close', generation });
  f.receive({ type: 'improveit:close', generation: 1, extra: 'canary' });
  expect(f.dialog.open).toBe(true);
  f.shell.setTheme('dark');
  expect(send.mock.calls.at(-1)?.[0]).toMatchObject({
    type: 'improveit:theme',
    generation: 1,
    theme: 'dark',
  });
  expect(JSON.stringify(send.mock.calls)).not.toContain('canary');
});

it('bounds missing-ready failure without automatic retry, and cancellation/disposal reject late readiness', () => {
  const f = setup(),
    first = f.begin();
  [...f.deadlines.values()][0]();
  expect(f.frame()).toBeNull();
  expect(f.dialog.open).toBe(false);
  expect(f.status).toHaveBeenLastCalledWith('failed');
  expect(f.deadlines.size).toBe(0);
  f.receive({ type: 'improveit:ready' }, first.source);
  expect(first.send).not.toHaveBeenCalled();
  const second = f.begin();
  f.deny();
  f.shell.cancel();
  f.receive({ type: 'improveit:ready' }, second.source);
  expect(second.send).not.toHaveBeenCalled();
  f.shell.dispose();
  expect(f.shell.host.isConnected).toBe(false);
  expect(f.deadlines.size).toBe(0);
});

it('pagehide invalidates the old frame and pageshow never resurrects pending feedback', () => {
  const f = setup(),
    old = f.begin();
  f.win.dispatchEvent(new f.browser.Event('pagehide') as unknown as Event);
  expect(f.frame()).toBeNull();
  expect(f.dialog.open).toBe(false);
  f.receive({ type: 'improveit:ready' }, old.source);
  f.win.dispatchEvent(new f.browser.Event('pageshow') as unknown as Event);
  expect(f.frame()).toBeNull();
  expect(old.send).not.toHaveBeenCalled();
  const next = f.begin();
  f.receive({ type: 'improveit:ready' });
  expect(next.send.mock.calls[0][0].generation).toBe(2);
});

it('a synchronous frame error during append cannot be overwritten by stale loading status', () => {
  const f = setup();
  const append = f.dialog.append.bind(f.dialog);
  vi.spyOn(f.dialog, 'append').mockImplementation((...nodes) => {
    append(...nodes);
    (nodes[0] as HTMLIFrameElement).dispatchEvent(
      new f.browser.Event('error') as unknown as Event,
    );
  });
  f.shell.open();
  expect(f.frame()).toBeNull();
  expect(f.dialog.open).toBe(false);
  expect(f.status).toHaveBeenLastCalledWith('failed');
  expect(f.deadlines.size).toBe(0);
});
