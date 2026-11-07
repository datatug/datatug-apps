import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Window as BrowserWindow } from 'happy-dom';
import { DOCUMENT } from '@angular/common';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  PRODUCT_PROFILES,
  ImproveItFeedbackComponent,
  ImproveItFeedbackTrigger,
} from '@datatug/product-profiles';

function datatugFeedback() {
  const feedback = PRODUCT_PROFILES.datatug.feedback;
  if (!feedback) throw new Error('the DataTug profile has no feedback config');
  return feedback;
}

const source = readFileSync(
  resolve(
    process.cwd(),
    'libs/datatug/product-profiles/src/lib/feedback/improveit-widget.production.fixture.txt',
  ),
  'utf8',
);
let browser: BrowserWindow;
let doc: Document;
let roots: ShadowRoot[];
beforeEach(() => {
  browser = new BrowserWindow({
    url: 'https://datatug.app/home',
    settings: {
      disableJavaScriptFileLoading: true,
      disableIframePageLoading: true,
    },
  });
  doc = browser.document as unknown as Document;
  roots = [];
  const append = doc.head.append.bind(doc.head);
  vi.spyOn(doc.head, 'append').mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (node instanceof browser.HTMLScriptElement)
        node.type = 'application/json';
    }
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
  TestBed.configureTestingModule({
    imports: [ImproveItFeedbackComponent],
    providers: [
      provideZonelessChangeDetection(),
      { provide: DOCUMENT, useValue: doc },
    ],
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  browser.close();
});
const script = () =>
  doc.querySelector<HTMLScriptElement>(
    'script[src="https://improveit.now/widget.js"]',
  );
function load() {
  const pending = script();
  if (!pending) throw new Error('Widget download was not started');
  const current = vi
    .spyOn(doc, 'currentScript', 'get')
    .mockReturnValue(pending);
  try {
    new Function('window', 'document', 'location', source)(
      browser,
      doc,
      browser.location,
    );
  } finally {
    current.mockRestore();
  }
  pending.dispatchEvent(new Event('load'));
}
function create() {
  const fixture = TestBed.createComponent(ImproveItFeedbackComponent);
  fixture.componentRef.setInput('config', PRODUCT_PROFILES.datatug.feedback);
  return fixture;
}

it('opens the same persistent widget from embedded entries without rendering or downloading a floating launcher', async () => {
  const fixture = create();
  fixture.componentRef.setInput('launcher', false);
  await fixture.whenStable();
  const feedback = TestBed.inject(ImproveItFeedbackTrigger);
  expect(feedback.available()).toBe(true);
  expect(fixture.nativeElement.querySelector('button')).toBeNull();
  expect(fixture.nativeElement.classList.contains('launcher-hidden')).toBe(
    true,
  );
  expect(script()).toBeNull();
  const entries = ['menu', 'home', 'project'].map((name) => {
    const button = doc.createElement('button');
    button.textContent = name;
    button.addEventListener('click', (event) => feedback.open(event));
    doc.body.append(button);
    return button;
  });
  entries[0].click();
  expect(feedback.loading()).toBe(true);
  load();
  await fixture.whenStable();
  const dialog = roots[0].querySelector('dialog');
  const frame = roots[0].querySelector('iframe');
  expect(dialog?.open).toBe(true);
  expect(frame).toBeTruthy();
  for (const entry of entries.slice(1)) {
    dialog?.close();
    entry.click();
    expect(dialog?.open).toBe(true);
    // Keeping the frame is what preserves its draft across every entry.
    expect(roots[0].querySelector('iframe')).toBe(frame);
  }
  expect(doc.querySelectorAll('script')).toHaveLength(1);
  expect(roots).toHaveLength(1);
  fixture.destroy();
  expect(feedback.available()).toBe(false);
});

it.each([false, true])(
  'focuses the Ionic native entry before the real SDK dialog opens (retry=%s)',
  async (retry) => {
    const fixture = create();
    fixture.componentRef.setInput('launcher', false);
    await fixture.whenStable();
    const feedback = TestBed.inject(ImproveItFeedbackTrigger);
    const elsewhere = doc.createElement('button');
    const entry = doc.createElement('ion-button');
    const shadow = entry.attachShadow({ mode: 'open' });
    const native = doc.createElement('button');
    shadow.append(native);
    entry.addEventListener('click', (event) => feedback.open(event));
    doc.body.append(elsewhere, entry);
    const focus = vi.spyOn(native, 'focus');
    const restoreEntry = vi.spyOn(entry, 'focus');
    const showModal = browser.HTMLDialogElement.prototype.showModal;
    vi.spyOn(
      browser.HTMLDialogElement.prototype,
      'showModal',
    ).mockImplementation(function (
      this: InstanceType<typeof browser.HTMLDialogElement>,
    ) {
      // Call through to the genuine fixture/dialog; do not synthesize focus.
      expect(focus).toHaveBeenCalledTimes(1);
      expect(shadow.activeElement).toBe(native);
      showModal.call(this);
    });
    elsewhere.focus();
    expect(doc.activeElement).toBe(elsewhere);
    entry.click();
    if (retry) {
      script()?.dispatchEvent(new Event('error'));
      await fixture.whenStable();
      expect(feedback.label()).toBe('Retry feedback');
      expect(focus).not.toHaveBeenCalled();
      elsewhere.focus();
      entry.click();
    }
    load();
    await fixture.whenStable();
    const dialog = roots
      .map((root) => root.querySelector('dialog'))
      .find((candidate) => candidate !== null);
    expect(dialog?.open).toBe(true);
    dialog?.close();
    // The real SDK records document.activeElement, the Ionic entry host.
    // Happy DOM lacks native dialog previous-focus restoration; deep native
    // focus after close remains a browser acceptance check.
    expect(restoreEntry).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(entry);
  },
);

it('repaints after real script initialization, opens accessibly, and reuses the widget across routes and remounts', async () => {
  const fixture = create();
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('button')?.textContent).toContain(
    'Suggest an improvement',
  );
  expect(script()).toBeNull();
  fixture.nativeElement.querySelector('button').click();
  load();
  // No detectChanges call: async signals must schedule zoneless rendering.
  await fixture.whenStable();
  const trigger: HTMLButtonElement =
    fixture.nativeElement.querySelector('button');
  expect(trigger.textContent).toContain('Suggest an improvement');
  expect(trigger.type).toBe('button');
  expect(trigger.querySelector('svg')?.getAttribute('aria-hidden')).toBe(
    'true',
  );
  expect(trigger.querySelector('svg path')?.getAttribute('d')).toBe(
    'M18 46 46 18M20 18h26v26',
  );
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
  trigger.click();
  expect(roots[0].querySelector('dialog')?.open).toBe(true);
  const host = doc.querySelector('[data-improveit-host]');
  fixture.componentRef.setInput('disabled', true);
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('button')).toBeNull();
  expect(host?.isConnected).toBe(false);
  fixture.componentRef.setInput('disabled', false);
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('button')).not.toBeNull();
  fixture.destroy();
  const next = create();
  await next.whenStable();
  expect(next.nativeElement.querySelector('button')?.textContent).toContain(
    'Suggest an improvement',
  );
  expect(host?.isConnected).toBe(true);
  expect(doc.querySelectorAll('script')).toHaveLength(1);
  expect(roots).toHaveLength(1);
});

it('offers a useful explicit retry after download failure and initializes the real widget on success', async () => {
  const fixture = create();
  await fixture.whenStable();
  expect(script()).toBeNull();
  fixture.nativeElement.querySelector('button').click();
  script()?.dispatchEvent(new Event('error'));
  await fixture.whenStable();
  const retry: HTMLButtonElement =
    fixture.nativeElement.querySelector('button');
  expect(retry.textContent).toContain('Retry feedback');
  expect(retry.hasAttribute('aria-haspopup')).toBe(false);
  expect(script()).toBeNull();
  retry.click();
  await fixture.whenStable();
  expect(script()).not.toBeNull();
  expect(
    fixture.nativeElement
      .querySelector('button')
      ?.getAttribute('aria-disabled'),
  ).toBe('true');
  load();
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('button')?.textContent).toContain(
    'Suggest an improvement',
  );
});

it.each(['app', 'space', 'removed-origin', 'added-origin'] as const)(
  'fails closed when the component %s configuration changes',
  async (field) => {
    const fixture = create();
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button').click();
    load();
    await fixture.whenStable();
    const trigger: HTMLButtonElement =
      fixture.nativeElement.querySelector('button');
    trigger.click();
    const dialog = roots[0].querySelector('dialog');
    const host = doc.querySelector('[data-improveit-host]');
    expect(dialog?.open).toBe(true);
    const original = PRODUCT_PROFILES.datatug.feedback;
    if (!original) throw new Error('Product feedback configuration is missing');
    const changed =
      field === 'removed-origin'
        ? { ...original, origins: ['https://other.example'] }
        : field === 'added-origin'
          ? {
              ...original,
              origins: [...original.origins, 'https://other.example'],
            }
          : { ...original, [field]: 'other-product' };
    fixture.componentRef.setInput('config', changed);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
    expect(dialog?.open).toBe(false);
    expect(host?.isConnected).toBe(false);
    trigger.click();
    expect(dialog?.open).toBe(false);
    expect(doc.querySelectorAll('script')).toHaveLength(1);
  },
);

it('retains the current widget for equivalent copied configuration and reordered origins', async () => {
  const fixture = create();
  await fixture.whenStable();
  fixture.nativeElement.querySelector('button').click();
  load();
  await fixture.whenStable();
  const original = PRODUCT_PROFILES.datatug.feedback;
  if (!original) throw new Error('Product feedback configuration is missing');
  const host = doc.querySelector('[data-improveit-host]');
  fixture.componentRef.setInput('config', {
    ...original,
    origins: [...original.origins].reverse(),
  });
  await fixture.whenStable();
  const trigger: HTMLButtonElement =
    fixture.nativeElement.querySelector('button');
  expect(trigger.textContent).toContain('Suggest an improvement');
  expect(host?.isConnected).toBe(true);
  trigger.click();
  expect(roots[0].querySelector('dialog')?.open).toBe(true);
  expect(roots).toHaveLength(1);
  expect(doc.querySelectorAll('script')).toHaveLength(1);
});

it('cancels a pending open when transient authentication disables then restores the local button', async () => {
  const fixture = create();
  await fixture.whenStable();
  fixture.nativeElement.querySelector('button').click();
  fixture.componentRef.setInput('disabled', true);
  await fixture.whenStable();
  fixture.componentRef.setInput('disabled', false);
  await fixture.whenStable();
  load();
  await fixture.whenStable();
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  expect(
    roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
  ).toBeNull();
  expect(
    fixture.nativeElement
      .querySelector('button')
      ?.getAttribute('aria-disabled'),
  ).toBeNull();
});

it.each(['disabled', 'app', 'origin'] as const)(
  'cancels %s input changes before any effect/render flush while SDK is pending',
  async (change) => {
    const fixture = create();
    await fixture.whenStable();
    fixture.nativeElement.querySelector('button').click();
    const original = datatugFeedback();
    if (change === 'disabled') fixture.componentRef.setInput('disabled', true);
    else
      fixture.componentRef.setInput(
        'config',
        change === 'app'
          ? { ...original, app: 'changed-app' }
          : { ...original, origins: ['https://other.example'] },
      );
    load(); // Deliberately no await, detectChanges or scheduler flush after the input write.
    expect(roots[0].querySelector('dialog')?.open).toBe(false);
    expect(
      roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
    ).toBeNull();
    expect(doc.querySelector('[data-improveit-host]')).toBeNull();
    await fixture.whenStable();
    expect(roots[0].querySelector('dialog')?.open).toBe(false);
  },
);
it('remembers a disabled input interruption that is restored before any effect sees it', async () => {
  const fixture = create();
  await fixture.whenStable();
  fixture.nativeElement.querySelector('button').click();
  fixture.componentRef.setInput('disabled', true);
  fixture.componentRef.setInput('disabled', false);
  load();
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  expect(
    roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
  ).toBeNull();
  await fixture.whenStable();
  expect(roots[0].querySelector('dialog')?.open).toBe(false);
  fixture.nativeElement.querySelector('button').click();
  expect(roots[0].querySelector('dialog')?.open).toBe(true);
});
it.each(['disabled', 'config', 'parent-gate'] as const)(
  'rejects a stale ready launcher immediately after %s changes',
  async (change) => {
    let allowed = true;
    const fixture = create();
    fixture.componentRef.setInput('eligibility', () => allowed);
    await fixture.whenStable();
    const button: HTMLButtonElement =
      fixture.nativeElement.querySelector('button');
    button.click();
    load();
    await fixture.whenStable();
    (
      browser as unknown as Window & { ImproveIt: { close(): void } }
    ).ImproveIt.close();
    const original = PRODUCT_PROFILES.datatug.feedback;
    if (!original) throw new Error('Product feedback configuration is missing');
    if (change === 'disabled') fixture.componentRef.setInput('disabled', true);
    else if (change === 'config')
      fixture.componentRef.setInput('config', {
        ...datatugFeedback(),
        app: 'changed-app',
      });
    else allowed = false;
    button.click();
    expect(roots[0].querySelector('dialog')?.open).toBe(false);
    expect(doc.querySelector('[data-improveit-host]')).toBeNull();
  },
);

it('never creates a local frame from synthetic launcher activation or input/theme rendering', async () => {
  const fixture = TestBed.createComponent(ImproveItFeedbackComponent);
  fixture.componentRef.setInput('config', {
    ...datatugFeedback(),
    transport: 'local-frame',
  });
  fixture.componentRef.setInput('theme', 'dark');
  await fixture.whenStable();
  fixture.nativeElement.querySelector('button').click();
  await fixture.whenStable();
  expect(doc.querySelector('script,iframe,[data-improveit-host]')).toBeNull();
  fixture.componentRef.setInput('disabled', true);
  fixture.componentRef.setInput('disabled', false);
  await fixture.whenStable();
  expect(doc.querySelector('script,iframe,[data-improveit-host]')).toBeNull();
});
