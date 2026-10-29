import { ImproveItEmbed, type FeedbackConfig } from './improveit-embed';

beforeEach(() => {
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (node instanceof HTMLScriptElement) node.type = 'application/json';
    }
    append(...nodes);
  });
});

const config: FeedbackConfig = {
  space: 'ao58m',
  app: '6ab80540f38eed0c2824cda29c3fcd2d',
  origins: ['https://datatug.app'],
};

function setup(origin = 'https://datatug.app', language = 'en-US') {
  const widget = { open: vi.fn(), close: vi.fn() };
  const win = {
    location: { origin },
    navigator: { language },
    ImproveIt: widget,
  } as unknown as Window;
  const ready = vi.fn();
  const embed = new ImproveItEmbed(document, win, config, ready);
  const script = () =>
    document.querySelector<HTMLScriptElement>(
      'script[src="https://improveit.now/widget.js"]',
    );
  const load = () => {
    const host = document.createElement('div');
    host.dataset['improveitHost'] = '';
    document.body.append(host);
    script()?.dispatchEvent(new Event('load'));
    return host;
  };
  return { embed, widget, ready, script, load };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  document.documentElement.lang = 'en';
});

it('does not load a third party on a protected cold boot or an unregistered origin', () => {
  const protectedPage = setup();
  protectedPage.embed.setEnabled(false);
  expect(protectedPage.script()).toBeNull();
  const otherOrigin = setup('https://incidentius.app');
  otherOrigin.embed.setEnabled(true);
  expect(otherOrigin.script()).toBeNull();
});

it('uses only registered product identity and a static app screen, with no page context', () => {
  const { embed, script } = setup();
  embed.setEnabled(true);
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
  expect(document.querySelector('iframe')).toBeNull();
});

it.each([
  ['ru-RU', 'ru'],
  ['fr-FR', 'en'],
])('maps %s to %s', (language, expected) => {
  const { embed, script } = setup('https://datatug.app', language);
  embed.setEnabled(true);
  expect(script()?.dataset['lang']).toBe(expected);
});

it('retains one script and host across public SPA navigation and protected route round trips', () => {
  const { embed, script, load, ready, widget } = setup();
  embed.setEnabled(true);
  const originalScript = script();
  expect(ready).not.toHaveBeenCalledWith(true);
  const host = load();
  embed.setEnabled(true);
  embed.open();
  expect(widget.open).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('[data-improveit-host]')).toHaveLength(1);
  embed.setEnabled(false);
  expect(widget.close).toHaveBeenCalled();
  expect(host.isConnected).toBe(false);
  embed.open();
  expect(widget.open).toHaveBeenCalledOnce();
  embed.setEnabled(true);
  expect(host.isConnected).toBe(true);
  expect(script()).toBe(originalScript);
  expect(document.querySelectorAll('script')).toHaveLength(1);
});

it('detaches a host whose script finishes after navigation to a protected route', () => {
  const { embed, load, ready } = setup();
  embed.setEnabled(true);
  embed.setEnabled(false);
  const host = load();
  expect(host.isConnected).toBe(false);
  expect(ready).not.toHaveBeenCalledWith(true);
  embed.setEnabled(true);
  expect(host.isConnected).toBe(true);
});

it('keeps the trigger unavailable after a blocked script or unsupported widget browser', () => {
  const { embed, script, ready } = setup();
  embed.setEnabled(true);
  script()?.dispatchEvent(new Event('error'));
  expect(ready).toHaveBeenLastCalledWith(false);
  expect(ready).not.toHaveBeenCalledWith(true);
});

it('removes the host and script on destruction, including a late load', () => {
  const { embed, script, ready } = setup();
  embed.setEnabled(true);
  const pending = script();
  if (!pending) throw new Error('The widget script was not mounted');
  embed.destroy();
  expect(script()).toBeNull();
  const host = document.createElement('div');
  host.dataset['improveitHost'] = '';
  document.body.append(host);
  pending.dispatchEvent(new Event('load'));
  expect(host.isConnected).toBe(false);
  expect(ready).not.toHaveBeenCalledWith(true);
});
