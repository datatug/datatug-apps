import { afterEach, describe, expect, it } from 'vitest';
import {
  WebsiteAnalytics,
  safeWebsitePage,
  WEBSITE_ANALYTICS_CONSENT,
  WEBSITE_ANALYTICS_ID,
} from './website-analytics';
const instances: WebsiteAnalytics[] = [];
function mounted(
  url = 'https://querydock.run/en/',
  stored?: string,
  blocked = false,
  embedded = false,
) {
  const events = new EventTarget();
  const values = new Map<string, string>(
    stored ? [[WEBSITE_ANALYTICS_CONSENT, stored]] : [],
  );
  const win = {
    location: new URL(url),
    localStorage: {
      getItem: (key: string) => {
        if (blocked) throw new Error('blocked');
        return values.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        if (blocked) throw new Error('blocked');
        values.set(key, value);
      },
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    top: undefined as unknown,
    self: undefined as unknown,
    dataLayer: undefined as unknown[] | undefined,
  };
  win.self = win;
  win.top = embedded ? {} : win;
  const service = new WebsiteAnalytics(win as unknown as Window, document);
  instances.push(service);
  const commands = () =>
    (win.dataLayer ?? []).map((command) =>
      Array.from(command as ArrayLike<unknown>),
    );
  return {
    service,
    win,
    values,
    commands,
    disabled: () =>
      (win as unknown as Record<string, unknown>)[
        `ga-disable-${WEBSITE_ANALYTICS_ID}`
      ],
  };
}
afterEach(() => {
  for (const service of instances.splice(0)) service.dispose();
  document
    .querySelectorAll('#querydock-website-analytics')
    .forEach((script) => script.remove());
  for (const part of document.cookie.split(';'))
    document.cookie = `${part.split('=')[0].trim()}=; max-age=0; path=/`;
});
describe('website analytics privacy contract (SDK commands, not hosted analytics acceptance)', () => {
  it('admits only clean, exact production website paths including root and the transition alias', () => {
    for (const path of ['/', '/en/', '/ru/', '/en/examples/', '/ru/examples/'])
      expect(
        safeWebsitePage(new URL('https://querydock.run' + path)),
      ).toBeDefined();
    for (const url of [
      'https://querydock.run/?sql=secret',
      'https://querydock.run/#q=private',
      'http://querydock.run/en/',
      'https://querydock.run:4430/en/',
      'https://www.querydock.run/en/',
      'https://querydock.run.evil/en/',
      'http://localhost/en/',
      'https://querydock.run/en/?',
      'https://querydock.run/en/#',
      'https://user:password@querydock.run/en/',
      'https://querydock.run/en/?sql=secret',
      'https://querydock.run/en/#token=secret',
      'https://querydock.run/sql/',
      'https://querydock.run/sql/abcdefghijklmnop/1',
      'https://querydock.run/en/sql/sqlite/run/',
      'https://querydock.run/fiddle/import',
      'https://querydock.run/en/auth/',
      'https://querydock.run/en/examples/extra',
    ])
      expect(safeWebsitePage(new URL(url)), url).toBeUndefined();
  });
  it('does not create a script, queue or Google command before opt-in or after rejection', () => {
    const f = mounted();
    expect(f.service.promptVisible()).toBe(true);
    expect(f.commands()).toEqual([]);
    expect(document.querySelector('#querydock-website-analytics')).toBeNull();
    expect(f.disabled()).toBe(true);
    f.service.choose('denied');
    expect(f.values.get(WEBSITE_ANALYTICS_CONSENT)).toBe('denied');
    expect(f.commands()).toEqual([]);
    expect(document.querySelector('#querydock-website-analytics')).toBeNull();
  });
  it('authors only manual constant page fields, never document/workspace metadata', () => {
    const title = document.title;
    document.title = 'private_query_schema_seed_name_parameter';
    try {
      const f = mounted();
      f.service.choose('granted');
      expect(Object.prototype.toString.call(f.win.dataLayer?.[0])).toBe(
        '[object Arguments]',
      );
      const script = document.querySelector<HTMLScriptElement>(
        '#querydock-website-analytics',
      );
      expect(script?.src).toBe(
        `https://www.googletagmanager.com/gtag/js?id=${WEBSITE_ANALYTICS_ID}`,
      );
      expect(script?.referrerPolicy).toBe('no-referrer');
      const config = f.commands().find((c) => c[0] === 'config');
      expect(config?.[2]).toMatchObject({
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        page_location: 'https://querydock.run/en/',
        page_title: 'QueryDock website',
        page_referrer: 'https://querydock.run',
      });
      expect(f.commands().filter((c) => c[0] === 'event')).toEqual([
        [
          'event',
          'page_view',
          {
            page_location: 'https://querydock.run/en/',
            page_title: 'QueryDock website',
            page_referrer: 'https://querydock.run',
            send_to: WEBSITE_ANALYTICS_ID,
          },
        ],
      ]);
      expect(JSON.stringify(f.commands())).not.toContain('private_query');
      f.service.updateRoute();
      expect(f.commands().filter((c) => c[0] === 'event')).toHaveLength(1);
      f.win.location.pathname = '/ru/examples/';
      f.service.updateRoute();
      expect(f.commands().filter((c) => c[0] === 'event')).toHaveLength(2);
      expect(f.commands().at(-1)?.[2]).toMatchObject({
        page_location: 'https://querydock.run/ru/examples/',
        page_title: 'QueryDock examples',
      });
    } finally {
      document.title = title;
    }
  });
  it('stops before any command when route, query or fragment becomes private', () => {
    const f = mounted(undefined, 'granted');
    const count = f.commands().length;
    for (const path of [
      '/sql/abcdefghijklmnop/3',
      '/fiddle/import',
      '/en/?auth_token=private',
      '/en/#s=private',
    ]) {
      f.win.location = new URL('https://querydock.run' + path);
      f.win.dispatchEvent(
        new Event(path.includes('#') ? 'hashchange' : 'popstate'),
      );
      f.service.choose('granted');
      expect(f.disabled()).toBe(true);
      expect(f.service.eligible()).toBe(false);
      expect(f.commands()).toHaveLength(count);
    }
  });
  it('withdraws without a denied-consent ping, removes GA cookies, and preserves unrelated cookies', () => {
    const f = mounted();
    f.service.choose('granted');
    document.cookie = '_ga=test; path=/';
    document.cookie = '_ga_0Y3KSYJCEF=test; path=/';
    document.cookie = 'local_draft_marker=keep; path=/';
    const count = f.commands().length;
    f.service.choose('denied');
    expect(f.disabled()).toBe(true);
    expect(f.commands()).toHaveLength(count);
    expect(document.cookie).not.toMatch(/(?:^|; )_ga(?:_|=)/);
    expect(document.cookie).toContain('local_draft_marker=keep');
    f.service.updateRoute();
    expect(f.commands()).toHaveLength(count);
    f.service.choose('granted');
    expect(f.disabled()).toBe(false);
    expect(
      document.querySelectorAll('#querydock-website-analytics'),
    ).toHaveLength(1);
  });
  it('stays opt-in when storage is blocked, retains explicit memory choice and honors cross-tab withdrawal', () => {
    const blocked = mounted(undefined, undefined, true);
    expect(blocked.commands()).toEqual([]);
    expect(blocked.service.storageUnavailable()).toBe(true);
    blocked.service.choose('granted');
    expect(blocked.service.choice()).toBe('granted');
    expect(blocked.commands().some((c) => c[0] === 'event')).toBe(true);
    blocked.service.choose('denied');
    expect(blocked.disabled()).toBe(true);
    const f = mounted(undefined, 'granted');
    const count = f.commands().length;
    f.values.set(WEBSITE_ANALYTICS_CONSENT, 'denied');
    f.win.dispatchEvent(
      new StorageEvent('storage', { key: WEBSITE_ANALYTICS_CONSENT }),
    );
    expect(f.disabled()).toBe(true);
    expect(f.service.choice()).toBe('denied');
    expect(f.commands()).toHaveLength(count);
  });
  it('never starts in embeds/private URLs even with stored consent, and exit/disposal disables a loaded tag', () => {
    for (const [url, embedded] of [
      ['https://querydock.run/en/', true],
      ['https://querydock.run/sql/abcdefghijklmnop/3/embed', false],
      ['https://querydock.run/en/?token=private', false],
    ] as const) {
      const f = mounted(url, 'granted', false, embedded);
      expect(f.commands()).toEqual([]);
      expect(f.service.eligible()).toBe(false);
    }
    const f = mounted(undefined, 'granted');
    f.win.dispatchEvent(new Event('pagehide'));
    expect(f.disabled()).toBe(true);
    const count = f.commands().length;
    f.service.dispose();
    f.service.choose('granted');
    expect(f.commands()).toHaveLength(count);
  });
});
