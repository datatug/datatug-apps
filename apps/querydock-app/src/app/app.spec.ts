import { IDBFactory } from 'fake-indexeddb';
import { EditorRepository } from './offline/editor-state';
import { gzipSync } from 'node:zlib';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { SqlEditorComponent } from '@datatug/query-ui/sql-editor';
import { ResultsGridComponent } from '@datatug/query-ui/results-grid';
import { LocalWorkspaceComponent } from '@datatug/querydock-ui/workspace';
import { QueryGraphPanelComponent } from '@datatug/query-graph-ui';
import { By } from '@angular/platform-browser';
import { DOCUMENT } from '@angular/common';
import { Window as FeedbackBrowserWindow } from 'happy-dom';
import { ImproveItFeedbackComponent } from '@datatug/product-profiles';
import { TestBed, DeferBlockBehavior } from '@angular/core/testing';
import { AlertController } from '@ionic/angular';
import { describe, expect, it, vi } from 'vitest';
import {
  App,
  QUERYDOCK_WORKSPACE,
  QUERYDOCK_LOGIN,
  QUERYDOCK_PUBLICATION_REPOSITORY,
} from './app';
import type { PublicationSession } from './publishing/contracts';
import { SAMPLE_SNAPSHOT } from './sample';
import {
  QueryDockWorkspaceController,
  type QueryDockDraftWorkspace,
  type QueryDockRunResult,
  exportSnapshot,
  snapshotDigest,
} from '@datatug/querydock';
vi.mock('./publishing/firebase-session', () => ({
  signOutPublication: async () => undefined,
}));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function fileEvent(source: string): Event {
  const bytes = new TextEncoder().encode(source);
  return {
    target: {
      files: [
        {
          name: 'fiddle.json',
          size: bytes.byteLength,
          arrayBuffer: async () => bytes.buffer,
        },
      ],
      value: 'fiddle.json',
    },
  } as unknown as Event;
}
async function mounted(
  login: () => Promise<PublicationSession | null> = async () => null,
  feedbackDocument?: Document,
  beforeStable?: (component: App, dispose: () => void) => Promise<void>,
) {
  vi.stubGlobal('indexedDB', new IDBFactory());
  let stored: QueryDockDraftWorkspace | null = null;
  const repository = {
    load: async () => stored,
    save: async (value: QueryDockDraftWorkspace) => {
      stored = value;
    },
    close: vi.fn(),
  };
  const run = vi.fn(async (): Promise<QueryDockRunResult> => ({
    engine: 'postgres',
    engineVersion: '18.6',
    columns: [{ name: 'name', type: 'text' }],
    rows: [['Actual worker reply']],
    durationMs: 2,
    changes: 0,
    truncated: false,
  }));
  const controller = new QueryDockWorkspaceController(
    repository,
    SAMPLE_SNAPSHOT,
    () => ({ run, cancel: vi.fn(), dispose: vi.fn() }),
  );
  await TestBed.configureTestingModule({
    imports: [App],
    deferBlockBehavior: DeferBlockBehavior.Playthrough,
    providers: [
      ...(feedbackDocument
        ? [{ provide: DOCUMENT, useValue: feedbackDocument }]
        : []),
      { provide: QUERYDOCK_WORKSPACE, useValue: controller },
      { provide: QUERYDOCK_LOGIN, useValue: login },
      {
        provide: QUERYDOCK_PUBLICATION_REPOSITORY,
        useValue: {
          load: async () => ({}),
          put: async () => undefined,
          close: () => undefined,
        },
      },
      {
        provide: AlertController,
        useValue: {
          create: async () => ({
            present: async () => undefined,
            onDidDismiss: async () => ({ role: 'confirm' }),
          }),
        },
      },
    ],
  })
    .overrideComponent(SqlEditorComponent, {
      set: {
        imports: [],
        template:
          '<textarea [attr.aria-label]="ariaLabel()" [value]="sql()" (input)="onSqlChanged($any($event.target).value)"></textarea>',
      },
    })
    .overrideComponent(ResultsGridComponent, {
      set: { imports: [], template: '<span>grid</span>' },
    })
    .compileComponents();
  const fixture = TestBed.createComponent(App);
  fixture.detectChanges();
  await beforeStable?.(fixture.componentInstance, () => fixture.destroy());
  if (fixture.componentRef.hostView.destroyed)
    return {
      fixture,
      component: fixture.componentInstance,
      controller,
      repository,
      run,
    };
  await controller.initialize();
  await fixture.componentInstance.initialization;
  await controller.drafts.flush();
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
  return {
    fixture,
    component: fixture.componentInstance,
    controller,
    repository,
    run,
  };
}
function feedbackSdkHarness() {
  const browser = new FeedbackBrowserWindow({
    url: 'https://querydock.run/sql/?private=QUERY_CANARY#HASH_CANARY',
    settings: {
      disableJavaScriptFileLoading: true,
      disableIframePageLoading: true,
    },
  });
  const doc = browser.document as unknown as Document;
  const roots: ShadowRoot[] = [];
  const append = doc.head.append.bind(doc.head);
  const appendSpy = vi
    .spyOn(doc.head, 'append')
    .mockImplementation((...nodes) => {
      for (const node of nodes)
        if (node instanceof browser.HTMLScriptElement)
          node.type = 'application/json';
      append(...nodes);
    });
  const attach = browser.HTMLElement.prototype.attachShadow;
  const attachSpy = vi
    .spyOn(browser.HTMLElement.prototype, 'attachShadow')
    .mockImplementation(function (options) {
      const root = attach.call(this, options);
      roots.push(root as unknown as ShadowRoot);
      return root;
    });
  const source = readFileSync(
    resolve(
      process.cwd(),
      'libs/datatug/product-profiles/src/lib/feedback/improveit-widget.production.fixture.txt',
    ),
    'utf8',
  );
  return {
    doc,
    roots,
    load() {
      const script = doc.querySelector<HTMLScriptElement>(
        'script[src="https://improveit.now/widget.js"]',
      );
      if (!script)
        throw new Error('Local feedback activation did not start the SDK');
      const current = vi
        .spyOn(doc, 'currentScript', 'get')
        .mockReturnValue(script);
      try {
        new Function('window', 'document', 'location', source)(
          browser,
          doc,
          browser.location,
        );
      } finally {
        current.mockRestore();
      }
      script.dispatchEvent(new browser.Event('load') as unknown as Event);
    },
    close() {
      appendSpy.mockRestore();
      attachSpy.mockRestore();
      browser.close();
    },
  };
}

describe('public revision comparison without draft replacement', () => {
  it('keeps one desktop Cancel with visible Results progress and fences its cancelled completion', async () => {
    const { controller, fixture, run } = await mounted();
    const view = fixture.debugElement.query(
      By.directive(LocalWorkspaceComponent),
    ).componentInstance as LocalWorkspaceComponent;
    const held = deferred<QueryDockRunResult>();
    run.mockImplementationOnce(() => held.promise);
    view.mobile.set(false);
    const sql = controller.query().sql;
    const execution = view.quickRun();
    await fixture.whenStable();
    expect(controller.phase()).toBe('initializing');
    expect(
      fixture.nativeElement.querySelector('.engine-progress'),
    ).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector('[data-action="cancel-results"]'),
    ).toBeNull();
    const cancels = Array.from(
      fixture.nativeElement.querySelectorAll(
        'ion-button',
      ) as NodeListOf<HTMLElement>,
    ).filter((button) => button.textContent?.trim() === 'Cancel');
    expect(cancels).toHaveLength(1);
    const generation = controller.executionGeneration;
    cancels[0].click();
    await fixture.whenStable();
    expect(controller.running()).toBeNull();
    expect(controller.executionGeneration).toBeGreaterThan(generation);
    expect(controller.query().sql).toBe(sql);
    held.resolve({
      engine: 'postgres',
      engineVersion: '18.6',
      columns: [],
      rows: [],
      durationMs: 1,
      changes: 0,
      truncated: false,
    });
    await execution;
    expect(controller.result()).toBeNull();
    expect(fixture.nativeElement.querySelector('.engine-progress')).toBeNull();
  });
  it('keeps Cancel reachable in mobile Results during initialization and fences cancelled completion before the next run', async () => {
    const { component, controller, fixture, run } = await mounted();
    const view = fixture.debugElement.query(
      By.directive(LocalWorkspaceComponent),
    ).componentInstance as LocalWorkspaceComponent;
    const held = deferred<QueryDockRunResult>();
    run.mockImplementationOnce(() => held.promise);
    controller.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 88 AS preserved_on_cancel;',
    }));
    await fixture.whenStable();
    view.mobile.set(true);
    const execution = view.quickRun();
    await fixture.whenStable();
    expect(controller.phase()).toBe('initializing');
    expect(view.workspacePane()).toBe('results');
    expect(
      (fixture.nativeElement.querySelector('.workbench') as HTMLElement).style
        .display,
    ).toBe('none');
    const cancel = fixture.nativeElement.querySelector(
      '[data-action="cancel-results"]',
    ) as HTMLElement;
    expect(cancel).not.toBeNull();
    const generation = controller.executionGeneration;
    cancel.click();
    await fixture.whenStable();
    expect(controller.running()).toBeNull();
    expect(controller.executionGeneration).toBeGreaterThan(generation);
    expect(controller.query().sql).toBe('SELECT 88 AS preserved_on_cancel;');
    expect(view.workspacePane()).toBe('results');
    held.resolve({
      engine: 'postgres',
      engineVersion: '18.6',
      columns: [],
      rows: [],
      durationMs: 1,
      changes: 0,
      truncated: false,
    });
    await execution;
    expect(controller.result()).toBeNull();
    await view.quickRun();
    await fixture.whenStable();
    expect(controller.result()?.rows).toEqual([['Actual worker reply']]);
    expect(controller.query().sql).toBe('SELECT 88 AS preserved_on_cancel;');
    expect(component.workspace.failedPhase()).toBeNull();
  });
  it('opens guided examples locally without running and keeps the preceding draft on return', async () => {
    const { component, controller, fixture, run } = await mounted();
    const original = controller.drafts.workspace().activeFiddleId;
    controller.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 77 AS keep_my_draft;',
    }));
    await fixture.whenStable();
    component.openExample('quiet-ports');
    await fixture.whenStable();
    expect(component.lesson()?.why).toContain('COUNT(v.port_id)');
    expect(component.lesson()?.expected).toContain('Dover: 0');
    expect(fixture.nativeElement.textContent).toContain('Example walkthrough');
    expect(run).not.toHaveBeenCalled();
    component.selectFiddle(original);
    await fixture.whenStable();
    expect(controller.query().sql).toBe('SELECT 77 AS keep_my_draft;');
    expect(component.lesson()).toBeUndefined();
  });
  it('compares two selected saved revisions, shows clone ancestry and preserves a different edited local draft', async () => {
    const { component, controller, fixture } = await mounted();
    const id = 'publication_abcdefghijklmnop';
    const digest = await snapshotDigest(SAMPLE_SNAPSHOT);
    const source = {
      id,
      revision: 2,
      digest,
      canonicalUrl: `https://querydock.run/sql/${id}/2`,
    };
    const localId = controller.drafts.workspace().activeFiddleId;
    component.publication.metadata.set({
      [localId]: {
        source,
        forkedFrom: { id, revision: 2 },
        receipts: {},
        attempts: [],
        deletions: [],
      },
    });
    controller.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 22 AS local_only;',
    }));
    await fixture.whenStable();
    const before = exportSnapshot(controller.snapshot());
    const target = {
      ...SAMPLE_SNAPSHOT,
      queries: [
        {
          id: 'published_new',
          name: 'Published addition',
          sql: 'SELECT 55 AS published_only;',
          parameters: {},
        },
      ],
      activeQueryId: 'published_new',
    };
    const targetDigest = await snapshotDigest(target);
    const fetcher = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.method).toBe('GET');
        const isBase = String(input).endsWith('/revisions/1');
        return Response.json({
          id,
          revision: isBase ? 1 : 3,
          digest: isBase ? digest : targetDigest,
          snapshot: isBase ? SAMPLE_SNAPSHOT : target,
        });
      },
    );
    vi.stubGlobal('fetch', fetcher);
    await component.revisionHistory();
    expect(component.revisionNumbers()).toEqual([1, 2, 3]);
    component.selectComparisonRevision('1', 'before');
    component.selectComparisonRevision('3', 'after');
    await component.revisionHistory(true);
    await fixture.whenStable();
    expect(
      component
        .comparison()
        ?.changes.some(
          (change) =>
            change.after.includes('published_only') && change.kind === 'added',
        ),
    ).toBe(true);
    expect(
      component
        .comparison()
        ?.changes.some((change) => change.kind === 'removed'),
    ).toBe(true);
    expect(JSON.stringify(component.comparison())).not.toContain('local_only');
    expect(component.comparison()).toMatchObject({
      beforeRevision: 1,
      afterRevision: 3,
      publicationId: id,
    });
    expect(exportSnapshot(controller.snapshot())).toBe(before);
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      `/api/querydock/fiddles/${id}`,
      `/api/querydock/fiddles/${id}/revisions/1`,
      `/api/querydock/fiddles/${id}/revisions/3`,
    ]);
    for (const [, init] of fetcher.mock.calls) {
      expect(init).toMatchObject({ method: 'GET', credentials: 'omit' });
      expect(init?.body).toBeUndefined();
    }
    const anchor = fixture.nativeElement.querySelector(
      '[data-testid="clone-source"] a',
    ) as HTMLAnchorElement;
    expect(anchor.getAttribute('href')).toBe(`/sql/${id}/2`);
    expect(fixture.nativeElement.textContent).toContain('Revision 1');
    expect(fixture.nativeElement.textContent).toContain('Revision 3');
    component.selectComparisonRevision('1', 'after');
    await component.revisionHistory(true);
    await fixture.whenStable();
    expect(component.comparison()?.changedFields).toBe(0);
    expect(fixture.nativeElement.textContent).toContain(
      'The saved snapshots are unchanged.',
    );
    expect(exportSnapshot(controller.snapshot())).toBe(before);
  });
  it('fences a delayed read after an edit and makes missing revisions retryable without data loss', async () => {
    const { component, controller, fixture } = await mounted();
    const id = 'publication_abcdefghijklmnop',
      digest = await snapshotDigest(SAMPLE_SNAPSHOT);
    const localId = controller.drafts.workspace().activeFiddleId;
    component.publication.metadata.set({
      [localId]: {
        source: {
          id,
          revision: 1,
          digest,
          canonicalUrl: `https://querydock.run/sql/${id}/1`,
        },
        receipts: {},
        attempts: [],
        deletions: [],
      },
    });
    await fixture.whenStable();
    const pending = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => pending.promise),
    );
    const read = component.revisionHistory();
    controller.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 44 AS changed_during_read;',
    }));
    await fixture.whenStable();
    pending.resolve(
      Response.json({ id, revision: 1, digest, snapshot: SAMPLE_SNAPSHOT }),
    );
    await read;
    expect(component.historyOpen()).toBe(false);
    expect(component.comparison()).toBeNull();
    expect(controller.query().sql).toContain('changed_during_read');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    await component.revisionHistory();
    expect(component.historyBusy()).toBe(false);
    expect(component.historyError()).toContain('Revision unavailable');
    expect(controller.query().sql).toContain('changed_during_read');
  });
  it('discards a late target payload after selector or publication context changes', async () => {
    const { component, controller, fixture } = await mounted();
    const id = 'publication_abcdefghijklmnop',
      digest = await snapshotDigest(SAMPLE_SNAPSHOT);
    const localId = controller.drafts.workspace().activeFiddleId;
    const metadata = {
      source: {
        id,
        revision: 1,
        digest,
        canonicalUrl: `https://querydock.run/sql/${id}/1`,
      },
      receipts: {},
      attempts: [],
      deletions: [],
    };
    component.publication.metadata.set({ [localId]: metadata });
    await fixture.whenStable();
    const envelope = (revision: number) =>
      Response.json({ id, revision, digest, snapshot: SAMPLE_SNAPSHOT });
    for (const action of ['selection', 'publication']) {
      const target = deferred<Response>(),
        requested = deferred<void>();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (path: RequestInfo | URL) => {
          if (String(path).endsWith('/revisions/3')) {
            requested.resolve();
            return target.promise;
          }
          return envelope(String(path).endsWith('/revisions/1') ? 1 : 3);
        }),
      );
      await component.revisionHistory();
      component.selectComparisonRevision('1', 'before');
      component.selectComparisonRevision('3', 'after');
      const comparison = component.revisionHistory(true);
      await requested.promise;
      if (action === 'selection')
        component.selectComparisonRevision('2', 'after');
      else
        component.publication.metadata.set({
          [localId]: {
            ...metadata,
            source: {
              ...metadata.source,
              revision: 2,
              canonicalUrl: `https://querydock.run/sql/${id}/2`,
            },
          },
        });
      target.resolve(envelope(3));
      await comparison;
      expect(component.comparison()).toBeNull();
      expect(component.historyBusy()).toBe(false);
      if (action === 'publication') expect(component.historyOpen()).toBe(false);
    }
  });
});
describe('QueryDock Ionic workspace (DOM tests, not browser acceptance)', () => {
  it('uses root English home with a retained internal alias and locale-safe navigation', async () => {
    history.replaceState(null, '', '/en/');
    const { component, fixture } = await mounted();
    expect(component.homepage()).toBe(true);
    expect(location.pathname).toBe('/en/');
    component.navigateLocal(false, 'ru');
    expect(location.pathname).toBe('/ru/');
    expect(component.locale()).toBe('ru');
    expect(
      document
        .querySelector('link[hreflang="x-default"]')
        ?.getAttribute('href'),
    ).toBe('https://querydock.run/');
    component.navigateLocal(false, 'en');
    expect(location.pathname).toBe('/');
    expect(component.locale()).toBe('en');
    expect(component.homepage()).toBe(true);
    expect(document.title).toBe('Free SQL playground — QueryDock');
    expect(
      document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
    ).toBe('https://querydock.run/');
    expect(
      document.querySelector('link[hreflang="ru"]')?.getAttribute('href'),
    ).toBe('https://querydock.run/ru/');
    component.navigateLocal(true);
    expect(location.pathname).toBe('/en/examples/');
    expect(
      document
        .querySelector('link[hreflang="x-default"]')
        ?.getAttribute('href'),
    ).toBe('https://querydock.run/en/examples/');
    fixture.destroy();
  });
  it('deletes a captured inactive row without selecting it or losing invalid active buffers', async () => {
    history.replaceState(null, '', '/sql/#keep=context&q=vessels');
    const { component, controller, fixture } = await mounted();
    const original = controller.drafts.activeDraft().id;
    component.duplicateFiddle();
    const active = controller.drafts.activeDraft().id;
    const raw = controller.snapshot();
    component.parameterBuffers.set({ minimum: 'not a number' });
    component.parameterErrors.set({ minimum: 'Invalid number' });
    component.mappingBuffer.set('{broken');
    const confirm = vi.spyOn(component, 'confirm').mockResolvedValue(false);
    await component.deleteFiddle(original);
    expect(controller.drafts.workspace().drafts).toHaveLength(2);
    confirm.mockResolvedValue(true);
    await component.deleteFiddle(original);
    expect(controller.drafts.activeDraft().id).toBe(active);
    expect(controller.snapshot()).toBe(raw);
    expect(component.parameterBuffers()).toEqual({ minimum: 'not a number' });
    expect(component.mappingBuffer()).toBe('{broken');
    expect(location.hash).toBe('#keep=context&q=vessels');
    expect(confirm).toHaveBeenLastCalledWith(
      expect.stringContaining('Online copies are unchanged'),
    );
    fixture.destroy();
  });
  it('locks duplicate deletion and atomically replaces the last confirmed draft', async () => {
    history.replaceState(null, '', '/sql/#keep=context&q=vessels');
    const { component, controller, fixture } = await mounted();
    const original = controller.drafts.activeDraft().id;
    let answer!: (value: boolean) => void;
    const confirm = vi.spyOn(component, 'confirm').mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const pending = component.deleteFiddle(original);
    await component.deleteFiddle(original);
    expect(confirm).toHaveBeenCalledTimes(1);
    answer(true);
    await pending;
    expect(controller.drafts.workspace().drafts).toHaveLength(1);
    expect(controller.drafts.activeDraft().id).not.toBe(original);
    expect(controller.snapshot().queries[0].sql).toBe('');
    expect(component.deletingFiddle()).toBeNull();
    expect(location.hash).toBe('#keep=context&q=query-1');
    await controller.drafts.flush();
    fixture.destroy();
  });
  it('keeps the local draft and releases the deletion guard after a confirmation error', async () => {
    history.replaceState(null, '', '/');
    const { component, controller, fixture } = await mounted();
    const before = controller.drafts.workspace();
    vi.spyOn(component, 'confirm').mockRejectedValue(
      new Error('Confirmation unavailable'),
    );
    await component.deleteFiddle();
    expect(controller.drafts.workspace()).toBe(before);
    expect(component.deletingFiddle()).toBeNull();
    expect(component.actionError()).toBe('Confirmation unavailable');
    fixture.destroy();
  });
  it('retains feedback and draft SQL through real local query selection and cold selected-query routes', async () => {
    history.replaceState(null, '', '/sql/#q=count');
    const { component, controller, fixture } = await mounted();
    expect(component.feedbackAllowed()).toBe(true);
    expect(controller.snapshot().activeQueryId).toBe('count');
    component.setQuery('SELECT 17 AS retained_local_edit;');
    await controller.drafts.flush();
    const sqlBefore = exportSnapshot(controller.snapshot());
    component.selectQuery('vessels');
    await fixture.whenStable();
    expect(location.hash).toBe('#q=vessels');
    expect(component.feedbackAllowed()).toBe(true);
    const feedback = fixture.debugElement.query(
      By.directive(ImproveItFeedbackComponent),
    ).componentInstance as ImproveItFeedbackComponent;
    expect(feedback.disabled()).toBe(false);
    expect(JSON.parse(exportSnapshot(controller.snapshot())).queries).toEqual(
      JSON.parse(sqlBefore).queries,
    );
    expect(controller.snapshot().activeQueryId).toBe('vessels');
    expect(
      controller.snapshot().queries.find((query) => query.id === 'count')?.sql,
    ).toBe('SELECT 17 AS retained_local_edit;');
    history.replaceState(null, '', '/sql/#s=private&q=vessels');
    component.onQueryHashChange();
    await fixture.whenStable();
    expect(component.feedbackAllowed()).toBe(true);
    expect(feedback.disabled()).toBe(false);
    fixture.destroy();
  });
  it('cancels delayed feedback through the real auth entry before parent inputs/render effects propagate', async () => {
    history.replaceState(null, '', '/sql/');
    const sdk = feedbackSdkHarness();
    const result = deferred<PublicationSession | null>();
    const { component, fixture } = await mounted(() => result.promise, sdk.doc);
    try {
      const node = fixture.debugElement.query(
        By.directive(ImproveItFeedbackComponent),
      );
      const feedback = node.componentInstance as ImproveItFeedbackComponent;
      node.nativeElement.querySelector('button').click();
      const pending = component.signInOnline();
      expect(component.feedbackAuthActive()).toBe(true);
      expect(feedback.disabled()).toBe(false); // The parent has deliberately not rendered its new binding.
      sdk.load();
      expect(sdk.roots[0].querySelector('dialog')?.open).toBe(false);
      expect(
        sdk.roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
      ).toBeNull();
      expect(sdk.doc.querySelector('[data-improveit-host]')).toBeNull();
      result.resolve(null);
      await pending;
      await fixture.whenStable();
      expect(sdk.roots[0].querySelector('dialog')?.open).toBe(false);
    } finally {
      fixture.destroy();
      sdk.close();
    }
  });
  it('remembers real auth entry and restoration while parent rendering is detached', async () => {
    history.replaceState(null, '', '/sql/');
    const sdk = feedbackSdkHarness();
    const { component, fixture } = await mounted(async () => null, sdk.doc);
    try {
      const node = fixture.debugElement.query(
        By.directive(ImproveItFeedbackComponent),
      );
      const feedback = node.componentInstance as ImproveItFeedbackComponent;
      node.nativeElement.querySelector('button').click();
      fixture.changeDetectorRef.detach();
      const pending = component.signInOnline();
      expect(component.feedbackAuthActive()).toBe(true);
      await pending;
      expect(component.feedbackAuthActive()).toBe(false);
      expect(feedback.disabled()).toBe(false); // Neither auth transition reached the child input.
      sdk.load();
      expect(sdk.roots[0].querySelector('dialog')?.open).toBe(false);
      expect(
        sdk.roots[0].querySelector('iframe')?.getAttribute('src') ?? null,
      ).toBeNull();
      fixture.changeDetectorRef.reattach();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(sdk.roots[0].querySelector('dialog')?.open).toBe(false);
      node.nativeElement.querySelector('button').click();
      expect(sdk.roots[0].querySelector('dialog')?.open).toBe(true);
    } finally {
      fixture.destroy();
      sdk.close();
    }
  });
  for (const initiallyVisible of [false, true]) {
    it.each([
      'complete',
      'cancel',
      'replace',
      'edit',
      'query',
      'editors',
      'wheel',
      'destroy',
    ] as const)(
      `reconciles completed Results growth only for the owned footer action (initiallyVisible=${initiallyVisible}, %s)`,
      async (action) => {
        const { fixture, controller, run } = await mounted();
        const pending = deferred<QueryDockRunResult>();
        const reply = await run();
        run.mockClear();
        run.mockReturnValueOnce(pending.promise);
        const content = fixture.nativeElement.querySelector(
          'ion-content',
        ) as HTMLElement;
        const results = fixture.nativeElement.querySelector(
          '.results-card',
        ) as HTMLElement;
        vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(
          new DOMRect(0, 56, 600, 544),
        );
        let bounds = new DOMRect(0, initiallyVisible ? 350 : 900, 600, 180);
        vi.spyOn(results, 'getBoundingClientRect').mockImplementation(
          () => bounds,
        );
        const reveal = vi.fn(() => {
          bounds = new DOMRect(0, 350, 600, 180);
        });
        Object.defineProperty(results, 'scrollIntoView', { value: reveal });
        const view = fixture.debugElement.query(
          By.directive(LocalWorkspaceComponent),
        ).componentInstance as LocalWorkspaceComponent;
        const actionDone = view.quickRun();
        await fixture.whenStable();
        const initialReveals = initiallyVisible ? 0 : 1;
        expect(reveal).toHaveBeenCalledTimes(initialReveals);
        bounds = new DOMRect(0, 350, 600, 500);
        if (action === 'cancel') controller.cancel();
        else if (action === 'replace') {
          controller.cancel();
          await controller.run();
        } else if (action === 'edit')
          controller.update((value) => ({
            ...value,
            title: 'Another snapshot',
          }));
        else if (action === 'query')
          controller.mutate((drafts) => drafts.selectQuery('count'));
        else if (action === 'editors') view.selectWorkspacePane('editors');
        else if (action === 'wheel')
          content.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
        else if (action === 'destroy') fixture.destroy();
        pending.resolve(reply);
        await actionDone;
        if (action === 'destroy') {
          await Promise.resolve();
          await Promise.resolve();
        } else await fixture.whenStable();
        expect(reveal).toHaveBeenCalledTimes(
          initialReveals + (action === 'complete' ? 1 : 0),
        );
        expect(run).toHaveBeenCalledTimes(action === 'replace' ? 2 : 1);
        if (action !== 'destroy') fixture.destroy();
      },
    );
  }
  it.each(['reveal', 'editors', 'wheel', 'edit', 'query', 'destroy'] as const)(
    'manual mobile Results reveal preserves the retained result and respects later intent (%s)',
    async (action) => {
      const { fixture, controller } = await mounted();
      await controller.run();
      await fixture.whenStable();
      const result = controller.result();
      const view = fixture.debugElement.query(
        By.directive(LocalWorkspaceComponent),
      ).componentInstance as LocalWorkspaceComponent;
      view.mobile.set(true);
      const content = fixture.nativeElement.querySelector(
        'ion-content',
      ) as HTMLElement;
      const results = fixture.nativeElement.querySelector(
        '.results-card',
      ) as HTMLElement;
      vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 56, 390, 470),
      );
      vi.spyOn(results, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 340, 390, 600),
      );
      const reveal = vi.fn();
      Object.defineProperty(results, 'scrollIntoView', { value: reveal });
      view.selectWorkspacePane('results');
      if (action === 'editors') view.selectWorkspacePane('editors');
      else if (action === 'wheel')
        content.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
      else if (action === 'edit')
        controller.update((snapshot) => ({ ...snapshot, title: 'Later edit' }));
      else if (action === 'query')
        controller.mutate((drafts) => drafts.selectQuery('count'));
      else if (action === 'destroy') fixture.destroy();
      if (action === 'destroy') await Promise.resolve();
      else await fixture.whenStable();
      expect(reveal).toHaveBeenCalledTimes(action === 'reveal' ? 1 : 0);
      if (action === 'reveal') expect(controller.result()).toBe(result);
      if (action !== 'destroy') fixture.destroy();
    },
  );
  it.each([false, true])(
    'quick Run reveals Results only when outside the visible content (visible=%s)',
    async (visible) => {
      const { fixture, run } = await mounted();
      const content = fixture.nativeElement.querySelector(
        'ion-content',
      ) as HTMLElement;
      const results = fixture.nativeElement.querySelector(
        '.results-card',
      ) as HTMLElement;
      vi.spyOn(content, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 56, 600, 544),
      );
      vi.spyOn(results, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, visible ? 80 : 900, 600, 300),
      );
      const reveal = vi.fn();
      Object.defineProperty(results, 'scrollIntoView', { value: reveal });
      (
        fixture.nativeElement.querySelector('.footer-run') as HTMLElement
      ).click();
      await fixture.whenStable();
      expect(run).toHaveBeenCalledOnce();
      expect(reveal).toHaveBeenCalledTimes(visible ? 0 : 1);
      fixture.destroy();
    },
  );
  it('selects a query on local load and preserves other fragment bytes through tab changes and history', async () => {
    history.replaceState(null, '', '/sql/#keep=a%20b&q=count');
    const { component, controller, fixture, run } = await mounted();
    expect(controller.snapshot().activeQueryId).toBe('count');
    component.selectQuery('vessels');
    expect(location.hash).toBe('#keep=a%20b&q=vessels');
    history.replaceState(null, '', '/sql/#keep=a%20b&q=2');
    component.onRouteChange();
    component.onQueryHashChange();
    expect(controller.snapshot().activeQueryId).toBe('count');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });
  it('keeps invalid raw parameter buffers when a hash navigation requests another query', async () => {
    history.replaceState(null, '', '/sql/');
    const { component, controller, fixture } = await mounted();
    component.parameterBuffers.set({ minimum: 'invalid raw value' });
    component.parameterErrors.set({ minimum: 'Invalid number' });
    history.replaceState(null, '', '/sql/#keep=1&q=count');
    component.onQueryHashChange();
    expect(controller.snapshot().activeQueryId).toBe('vessels');
    expect(component.parameterBuffers()).toEqual({
      minimum: 'invalid raw value',
    });
    expect(location.hash).toBe('#keep=1&q=vessels');
    fixture.destroy();
  });
  it('removes only a durably saved query-only view fragment before opening authentication', async () => {
    history.replaceState(null, '', '/sql/#q=count');
    const login = vi.fn(async () => {
      expect(location.hash).toBe('');
      return null;
    });
    const { component, controller, fixture } = await mounted(login);
    expect(controller.snapshot().activeQueryId).toBe('count');
    await component.signInOnline();
    expect(login).toHaveBeenCalledOnce();
    expect(controller.snapshot().activeQueryId).toBe('count');
    expect(location.hash).toBe('#q=count');
    fixture.destroy();
  });
  it('keeps the URL on failed transitions and reconciles imported and deleted snippets', async () => {
    history.replaceState(null, '', '/sql/#keep=a%20b&q=count');
    const { component, controller, fixture } = await mounted();
    component.parameterBuffers.set({ minimum: 'invalid' });
    component.parameterErrors.set({ minimum: 'Invalid number' });
    component.createQuery();
    component.createFiddle();
    expect(location.hash).toBe('#keep=a%20b&q=count');
    component.parameterBuffers.set({});
    component.parameterErrors.set({});
    await component.importFile(
      fileEvent(exportSnapshot(SAMPLE_SNAPSHOT)),
      'snapshot',
    );
    expect(controller.snapshot().activeQueryId).toBe('vessels');
    expect(location.hash).toBe('#keep=a%20b&q=vessels');
    await component.deleteQuery();
    expect(controller.snapshot().activeQueryId).toBe('count');
    expect(location.hash).toBe('#keep=a%20b&q=count');
    fixture.destroy();
  });
  it('keeps a cloned local snippet selected on reload when its query ID is unchanged', async () => {
    history.replaceState(null, '', '/sql/');
    const { component, controller, fixture } = await mounted();
    component.selectQuery('count');
    const originalId = controller.drafts.workspace().activeFiddleId;
    component.cloneWorkspace();
    const cloneId = controller.drafts.workspace().activeFiddleId;
    expect(cloneId).not.toBe(originalId);
    await controller.drafts.flush();
    await component.openRoute();
    expect(controller.drafts.workspace().activeFiddleId).toBe(cloneId);
    expect(controller.snapshot().activeQueryId).toBe('count');
    fixture.destroy();
  });
  it('keeps managed query URLs private through one pending login and rejects duplicate login requests', async () => {
    history.replaceState(null, '', '/sql/#q=count');
    const result = deferred<PublicationSession | null>();
    const login = vi.fn(() => result.promise);
    const { component, fixture } = await mounted(login);
    const pending = component.signInOnline();
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    await fixture.whenStable();
    const feedback = fixture.debugElement.query(
      By.directive(ImproveItFeedbackComponent),
    ).componentInstance as ImproveItFeedbackComponent;
    expect(feedback.disabled()).toBe(true);
    expect(component.feedbackAuthActive()).toBe(true);
    await component.signInOnline();
    expect(login).toHaveBeenCalledOnce();
    component.selectQuery('vessels');
    expect(location.hash).toBe('');
    result.resolve(null);
    await pending;
    expect(component.feedbackAuthActive()).toBe(false);
    expect(location.hash).toBe('#q=vessels');
    component.selectQuery('count');
    expect(location.hash).toBe('#q=count');
    fixture.destroy();
  });
  it('refreshes clone ownership without changing the URL while a provider is pending', async () => {
    history.replaceState(null, '', '/sql/#q=count');
    const result = deferred<PublicationSession | null>();
    const login = vi.fn(() => result.promise);
    const { component, controller, fixture } = await mounted(login);
    const pending = component.signInOnline();
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    component.cloneWorkspace();
    const cloneId = controller.drafts.workspace().activeFiddleId;
    expect(location.hash).toBe('');
    expect(history.state.querydockQuery.localId).toBe(cloneId);
    await controller.drafts.flush();
    result.resolve(null);
    await pending;
    await component.openRoute();
    expect(controller.drafts.workspace().activeFiddleId).toBe(cloneId);
    expect(controller.snapshot().activeQueryId).toBe('count');
    fixture.destroy();
  });
  async function publicDraft(
    beforeOpen?: (result: Awaited<ReturnType<typeof mounted>>) => void,
    pinned = true,
  ) {
    const result = await mounted();
    beforeOpen?.(result);
    const snapshot = { ...SAMPLE_SNAPSHOT, title: 'Saved public source' };
    const id = 'abcdefghijklmnop';
    const digest = await snapshotDigest(snapshot);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ id, revision: 1, digest, snapshot }), {
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    const path = `/sql/${id}${pinned ? '/1' : ''}`;
    history.replaceState(null, '', path);
    await result.component.openRoute();
    await result.controller.drafts.flush();
    await result.fixture.whenStable();
    expect(location.pathname).toBe(path);
    expect(result.controller.snapshot()).toEqual(snapshot);
    return { ...result, snapshot, path };
  }

  it('keeps a pinned source through query-only selection, reloads that query, and still detaches real edits', async () => {
    const { fixture, component, controller, path, run } = await publicDraft();
    component.selectQuery('count');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(location.pathname).toBe(path);
    expect(location.hash).toBe('#q=count');
    const count = controller.drafts.workspace().drafts.length;
    await component.openRoute();
    await fixture.whenStable();
    expect(controller.snapshot().activeQueryId).toBe('count');
    expect(controller.drafts.workspace().drafts.length).toBe(count);
    component.setQuery('SELECT 7 AS edited_count;');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(location.pathname).toBe('/sql/');
    expect(location.hash).toBe('#q=count');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });
  it('applies the latest query view after a pending public read without switching the previous draft', async () => {
    history.replaceState(null, '', '/sql/');
    const { fixture, component, controller, run } = await mounted();
    const snapshot = { ...SAMPLE_SNAPSHOT, title: 'Delayed public source' };
    const digest = await snapshotDigest(snapshot);
    const response = deferred<Response>();
    const fetch = vi.fn(() => response.promise);
    vi.stubGlobal('fetch', fetch);
    history.replaceState(null, '', '/sql/abcdefghijklmnop/1#q=vessels');
    const pending = component.openRoute();
    history.replaceState(null, '', '/sql/abcdefghijklmnop/1#keep=1&q=count');
    component.onRouteChange();
    component.onQueryHashChange();
    expect(controller.snapshot().activeQueryId).toBe('vessels');
    response.resolve(
      new Response(
        JSON.stringify({
          id: 'abcdefghijklmnop',
          revision: 1,
          digest,
          snapshot,
        }),
        { headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await pending;
    expect(controller.snapshot()).toEqual({
      ...snapshot,
      activeQueryId: 'count',
    });
    expect(location.pathname).toBe('/sql/abcdefghijklmnop/1');
    expect(location.hash).toBe('#keep=1&q=count');
    expect(fetch).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });
  it('resolves a pinned source again when Back traverses from detached edits', async () => {
    const { fixture, component, controller, path, snapshot, run } =
      await publicDraft();
    component.selectQuery('count');
    component.setQuery('SELECT 7 AS detached_edit;');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(location.pathname).toBe('/sql/');
    const editedId = controller.drafts.workspace().activeFiddleId;
    const editedState = history.state;
    history.replaceState(null, '', path + '#q=vessels');
    component.onRouteChange();
    await vi.waitFor(() => expect(controller.snapshot()).toEqual(snapshot));
    expect(location.pathname).toBe(path);
    expect(
      controller.drafts
        .workspace()
        .drafts.find((draft) => draft.id === editedId)
        ?.snapshot.queries.find((query) => query.id === 'count')?.sql,
    ).toBe('SELECT 7 AS detached_edit;');
    history.replaceState(editedState, '', '/sql/#q=count');
    component.onRouteChange();
    expect(controller.drafts.workspace().activeFiddleId).toBe(editedId);
    expect(controller.query().sql).toBe('SELECT 7 AS detached_edit;');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('keeps an unchanged public revision URL and detaches only after an edited draft is durable', async () => {
    const { fixture, component, controller, repository, run } =
      await publicDraft();
    component.setQuery('SELECT :minimum AS edited_public_copy;');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(location.pathname).toBe('/sql/');
    const stored = await repository.load();
    expect(
      stored?.drafts.find((draft) => draft.id === stored.activeFiddleId)
        ?.snapshot,
    ).toEqual(controller.snapshot());
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('moves a complete public Clone to the local reload address without altering its source', async () => {
    const { fixture, component, controller, repository, snapshot, run } =
      await publicDraft();
    const sourceId = controller.drafts.workspace().activeFiddleId;
    component.cloneWorkspace();
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(location.pathname).toBe('/sql/');
    expect(controller.drafts.workspace().activeFiddleId).not.toBe(sourceId);
    expect(controller.snapshot()).toEqual(snapshot);
    const stored = await repository.load();
    expect(
      stored?.drafts.find((draft) => draft.id === sourceId)?.snapshot,
    ).toEqual(snapshot);
    expect(
      stored?.drafts.find((draft) => draft.id === stored.activeFiddleId)
        ?.snapshot,
    ).toEqual(snapshot);
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('retains the public recovery URL and in-memory Clone when local persistence fails', async () => {
    const { fixture, component, controller, repository, path, snapshot, run } =
      await publicDraft();
    vi.spyOn(repository, 'save').mockRejectedValue(new Error('quota'));
    component.cloneWorkspace();
    component.setQuery('SELECT 29 AS unsaved_public_clone;');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(controller.drafts.status().phase).toBe('error');
    expect(location.pathname).toBe(path);
    expect(controller.query().sql).toBe('SELECT 29 AS unsaved_public_clone;');
    expect(controller.snapshot().schemaSql).toBe(snapshot.schemaSql);
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('preserves an unchanged latest public URL and invalid raw number until a valid parameter edit saves', async () => {
    const { fixture, component, controller, path, run } = await publicDraft(
      undefined,
      false,
    );
    component.setParameterValue('minimum', '');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(component.hasParameterError()).toBe(true);
    expect(component.parameterBuffers().minimum).toBe('');
    expect(location.pathname).toBe(path);
    expect(controller.query().parameters.minimum).toEqual({
      type: 'number',
      value: 1,
    });
    component.setParameterValue('minimum', '2');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(location.pathname).toBe('/sql/');
    expect(controller.query().parameters.minimum).toEqual({
      type: 'number',
      value: 2,
    });
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('restores a prior public recovery marker after a same-address refresh fails', async () => {
    const { fixture, component, controller, path } = await publicDraft();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 })),
    );
    await component.openRoute();
    await fixture.whenStable();
    expect(location.pathname).toBe(path);
    expect(component.publicNotice()).toContain('Public revision unavailable');
    component.setQuery('SELECT 17 AS retained_after_failed_refresh;');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(location.pathname).toBe('/sql/');
    expect(controller.query().sql).toBe(
      'SELECT 17 AS retained_after_failed_refresh;',
    );
    expect(component.publicNotice()).toBe('');
    fixture.destroy();
  });

  it('recovers a Clone after the initial public import save fails and a later retry succeeds', async () => {
    const { fixture, component, controller, repository, path } =
      await publicDraft(({ repository }) => {
        vi.spyOn(repository, 'save').mockRejectedValue(new Error('quota'));
      });
    component.cloneWorkspace();
    component.setQuery('SELECT :minimum AS recovered_clone;');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(controller.drafts.status().phase).toBe('error');
    expect(location.pathname).toBe(path);
    vi.mocked(repository.save).mockRestore();
    await controller.drafts.retrySave();
    await fixture.whenStable();
    expect(location.pathname).toBe('/sql/');
    expect(controller.query().sql).toBe('SELECT :minimum AS recovered_clone;');
    fixture.destroy();
  });

  it.each([200, 404])(
    'ignores a deferred public response after URL-only navigation (HTTP %i)',
    async (status) => {
      const { fixture, component, controller } = await mounted();
      const before = controller.drafts.workspace();
      const notice = component.publicNotice();
      const snapshot = { ...SAMPLE_SNAPSHOT, title: 'Deferred public source' };
      const digest = await snapshotDigest(snapshot);
      const pending = deferred<Response>();
      const fetcher = vi.fn(() => pending.promise);
      vi.stubGlobal('fetch', fetcher);
      history.replaceState(null, '', '/sql/abcdefghijklmnop/1');
      const opening = component.openRoute();
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
      history.replaceState(null, '', '/en/examples/');
      pending.resolve(
        new Response(
          JSON.stringify(
            status === 200
              ? { id: 'abcdefghijklmnop', revision: 1, digest, snapshot }
              : { error: { code: 'not_found' } },
          ),
          {
            status,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
      await opening;
      await fixture.whenStable();
      expect(location.pathname).toBe('/en/examples/');
      expect(controller.drafts.workspace()).toEqual(before);
      expect(component.publicNotice()).toBe(notice);
      fixture.destroy();
    },
  );

  it.each([false, true])(
    'retains edits made during a public import save (Clone %s)',
    async (clone) => {
      const { fixture, component, controller, repository } = await mounted();
      const snapshot = {
        ...SAMPLE_SNAPSHOT,
        title: 'Public import still saving',
      };
      const digest = await snapshotDigest(snapshot);
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                id: 'abcdefghijklmnop',
                revision: 1,
                digest,
                snapshot,
              }),
              { headers: { 'Content-Type': 'application/json' } },
            ),
        ),
      );
      const entered = deferred<void>();
      const held = deferred<void>();
      const save = repository.save;
      vi.spyOn(repository, 'save').mockImplementationOnce(async (value) => {
        entered.resolve();
        await held.promise;
        await save(value);
      });
      history.replaceState(null, '', '/sql/abcdefghijklmnop/1');
      const opening = component.openRoute();
      await entered.promise;
      await vi.waitFor(() =>
        expect(component.publication.currentMetadata().source).toBeDefined(),
      );
      if (clone) component.cloneWorkspace();
      component.setQuery('SELECT :minimum AS edit_during_save;');
      held.resolve();
      await opening;
      await controller.drafts.flush();
      await fixture.whenStable();
      expect(location.pathname).toBe('/sql/');
      expect(controller.query().sql).toBe(
        'SELECT :minimum AS edit_during_save;',
      );
      const stored = await repository.load();
      expect(
        stored?.drafts.find((draft) => draft.id === stored.activeFiddleId)
          ?.snapshot,
      ).toEqual(controller.snapshot());
      fixture.destroy();
    },
  );

  it('does not publish a stale source notice after navigation during public draft persistence', async () => {
    const { fixture, component, controller, repository } = await mounted();
    const snapshot = {
      ...SAMPLE_SNAPSHOT,
      title: 'Public source saving during navigation',
    };
    const digest = await snapshotDigest(snapshot);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: 'abcdefghijklmnop',
              revision: 1,
              digest,
              snapshot,
            }),
            { headers: { 'Content-Type': 'application/json' } },
          ),
      ),
    );
    const entered = deferred<void>();
    const held = deferred<void>();
    const save = repository.save;
    vi.spyOn(repository, 'save').mockImplementationOnce(async (value) => {
      entered.resolve();
      await held.promise;
      await save(value);
    });
    history.replaceState(null, '', '/sql/abcdefghijklmnop/1');
    const opening = component.openRoute();
    try {
      await entered.promise;
      history.replaceState(null, '', '/en/examples/');
      held.resolve();
      await opening;
      await controller.drafts.flush();
      await fixture.whenStable();
      expect(location.pathname).toBe('/en/examples/');
      expect(component.publicNotice()).toBe('');
      expect(controller.snapshot()).toEqual(snapshot);
    } finally {
      held.resolve();
      await opening;
      fixture.destroy();
    }
  });

  async function curated() {
    const result = await mounted();
    const root = resolve(process.cwd(), 'apps/querydock-app/public/curated');
    const assets = new Map(
      readdirSync(root).map((name) => [
        name,
        readFileSync(resolve(root, name), 'utf8'),
      ]),
    );
    const catalogAsset = [...assets].find(
      ([, raw]) => JSON.parse(raw).format === 'querydock-curated/1',
    );
    if (!catalogAsset) throw new Error('Missing curated fixture');
    const [name, raw] = catalogAsset;
    const catalog = JSON.parse(raw);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const file =
          new URL(
            input instanceof Request ? input.url : String(input),
            location.href,
          ).pathname
            .split('/')
            .at(-1) ?? '';
        const body = assets.get(file);
        return new Response(body ?? null, {
          status: body ? 200 : 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );
    const path = `/sql/example/${name.slice(0, -5)}/join/${catalog.examples.join.snapshotDigest}/`;
    history.replaceState(null, '', path);
    await result.component.openRoute();
    await result.fixture.whenStable();
    expect(location.pathname).toBe(path);
    return { ...result, path };
  }

  it('keeps an unchanged curated pin, then moves a durable edited copy to the local reload route', async () => {
    const { fixture, component, controller, repository, run } = await curated();
    // Assert projected DOM, not just the lesson metadata signal.
    const guidance = fixture.nativeElement.querySelector(
      '.lesson-guidance',
    ) as HTMLElement;
    expect(guidance).not.toBeNull();
    expect(guidance.textContent).toContain('Inspect every match');
    expect(guidance.textContent).toContain('412 rows');
    component.setLocale('ru');
    await fixture.whenStable();
    expect(guidance.textContent).toContain('Какие покупатели имеют счета');
    expect(guidance.textContent).toContain('INNER JOIN');
    expect(guidance.textContent).toContain('Добавьте WHERE c.CustomerId = 1');
    component.setLocale('en');
    await fixture.whenStable();
    component.setQuery('SELECT :customerId AS kept');
    component.setParameterType('customerId', 'number');
    component.setParameterValue('customerId', '1');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(location.pathname).toBe('/sql/');
    expect(controller.query().sql).toBe('SELECT :customerId AS kept');
    expect(controller.query().parameters.customerId).toEqual({
      type: 'number',
      value: 1,
    });
    const stored = await repository.load();
    expect(
      stored?.drafts.find((draft) => draft.id === stored.activeFiddleId)
        ?.snapshot,
    ).toEqual(controller.snapshot());
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('retains the original curated recovery address when edited local persistence fails', async () => {
    const { fixture, component, controller, repository, path, run } =
      await curated();
    vi.spyOn(repository, 'save').mockRejectedValue(new Error('quota'));
    component.setQuery('SELECT 29 AS unsaved_edit');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(controller.drafts.status().phase).toBe('error');
    expect(location.pathname).toBe(path);
    expect(controller.query().sql).toBe('SELECT 29 AS unsaved_edit');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('reports malformed curated roots without reading assets or replacing local work', async () => {
    const { fixture, component, controller } = await mounted();
    const before = controller.drafts.workspace();
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    for (const path of [
      '/sql/example',
      '/sql/example/',
      '/sql/example/malformed',
    ]) {
      history.replaceState(null, '', path);
      await component.openRoute();
      expect(component.curatedError()).toBe(true);
      expect(component.publicNotice()).toContain('Unknown example');
      expect(controller.drafts.workspace()).toEqual(before);
    }
    expect(fetcher).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('keeps existing work on a missing curated asset and offers retry or a new blank local query', async () => {
    const { fixture, component, controller, run } = await mounted();
    const before = controller.drafts.workspace();
    const fetcher = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetcher);
    history.replaceState(
      null,
      '',
      `/sql/example/${'a'.repeat(64)}/join/${'b'.repeat(64)}/`,
    );
    await component.openRoute();
    await fixture.whenStable();
    expect(controller.drafts.workspace()).toEqual(before);
    expect(component.curatedError()).toBe(true);
    expect(
      fixture.nativeElement.querySelector('.curated-error').textContent,
    ).toContain('Retry example');
    await component.openRoute();
    expect(fetcher).toHaveBeenCalledTimes(2);
    component.startBlankFromExample();
    expect(component.curatedError()).toBe(false);
    expect(controller.drafts.workspace().drafts).toHaveLength(2);
    expect(controller.snapshot().schemaSql).toBe('');
    expect(
      controller.drafts
        .workspace()
        .drafts.find((draft) => draft.id === before.activeFiddleId),
    ).toEqual(before.drafts[0]);
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('opens a portable link as a new locally saved draft, preserving existing work without executing', async () => {
    const { fixture, component, controller, run } = await mounted();
    const original = controller.drafts.workspace().drafts[0];
    const snapshot = { ...SAMPLE_SNAPSHOT, title: 'Article café 🐘' };
    const fragment =
      '#s=' + gzipSync(exportSnapshot(snapshot)).toString('base64url');
    history.replaceState(null, '', '/sql/' + fragment);
    await component.openRoute();
    expect(controller.snapshot()).toEqual(snapshot);
    expect(controller.drafts.workspace().drafts).toHaveLength(2);
    expect(
      controller.drafts
        .workspace()
        .drafts.find((draft) => draft.id === original.id),
    ).toEqual(original);
    expect(controller.drafts.status().phase).toBe('saved');
    expect(location.hash).toBe('');
    expect(component.publicNotice()).toContain('Nothing has run');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });
  it('applies a portable query view only to its imported snippet and removes only s after saving', async () => {
    const { fixture, component, controller, run } = await mounted();
    const snapshot = { ...SAMPLE_SNAPSHOT, title: 'Portable selected query' };
    const fragment =
      '#keep=a%20b&s=' +
      gzipSync(exportSnapshot(snapshot)).toString('base64url') +
      '&q=count&flag';
    history.replaceState(null, '', '/sql/' + fragment);
    await component.openRoute();
    expect(controller.snapshot()).toEqual({
      ...snapshot,
      activeQueryId: 'count',
    });
    expect(controller.drafts.status().phase).toBe('saved');
    expect(location.hash).toBe('#keep=a%20b&q=count&flag');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });
  it('rejects malformed portable links without changing drafts or the recovery link', async () => {
    const { fixture, component, controller, run } = await mounted();
    const before = controller.drafts.workspace();
    history.replaceState(null, '', '/sql/#s=broken');
    await component.openRoute();
    expect(controller.drafts.workspace()).toEqual(before);
    expect(location.hash).toBe('#s=broken');
    expect(component.publicNotice()).toContain('Unable to open');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });
  it('preserves edits made while a portable link is decoding', async () => {
    const { fixture, component, controller, run } = await mounted();
    const fragment =
      '#s=' +
      gzipSync(
        exportSnapshot({ ...SAMPLE_SNAPSHOT, title: 'Incoming' }),
      ).toString('base64url');
    history.replaceState(null, '', '/sql/' + fragment);
    const pending = component.openRoute();
    component.setQuery('SELECT 17 AS local_edit');
    await pending;
    expect(controller.query().sql).toBe('SELECT 17 AS local_edit');
    expect(controller.drafts.workspace().drafts).toHaveLength(1);
    expect(location.hash).toBe(fragment);
    expect(component.publicNotice()).toContain('Import cancelled');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });
  it('keeps a portable recovery link when local persistence fails', async () => {
    const { fixture, component, controller, repository, run } = await mounted();
    vi.spyOn(repository, 'save').mockRejectedValue(new Error('quota'));
    const snapshot = { ...SAMPLE_SNAPSHOT, title: 'Unsaved article copy' };
    const fragment =
      '#s=' + gzipSync(exportSnapshot(snapshot)).toString('base64url');
    history.replaceState(null, '', '/sql/' + fragment);
    await component.openRoute();
    expect(controller.snapshot()).toEqual(snapshot);
    expect(controller.drafts.status().phase).toBe('error');
    expect(location.hash).toBe(fragment);
    expect(component.publicNotice()).toContain('Keep the original link');
    expect(run).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('opens the complete workspace with PostgreSQL default, labelled editors and reachable result tabs in both locales', async () => {
    const { fixture, component, controller } = await mounted();
    expect(controller.snapshot().engine).toBe('postgres');
    expect(
      fixture.nativeElement.querySelector('.query-card .query-card-footer')
        .textContent,
    ).toContain('Run');
    expect(fixture.debugElement.children.length).toBeGreaterThan(0);
    expect(
      fixture.nativeElement.querySelectorAll('sneat-datatug-sql'),
    ).toHaveLength(3);
    for (const label of ['Schema', 'Seed', 'Query'])
      expect(
        fixture.nativeElement.querySelector(
          `sneat-datatug-sql [aria-label="${label}"]`,
        ),
      ).toBeTruthy();
    expect(fixture.nativeElement.textContent).toContain(
      'Saved only in this browser',
    );
    component.setLocale('ru');
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Сохранено только в этом браузере',
    );
    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-sql [aria-label="Схема"]',
      ),
    ).toBeTruthy();
    expect(fixture.nativeElement.textContent).toContain('Диаграмма');
    controller.ready.set(false);
    await fixture.whenStable();
    for (const input of Array.from(
      fixture.nativeElement.querySelectorAll('ion-input'),
    ))
      expect((input as { disabled: boolean }).disabled).toBe(true);
    fixture.destroy();
  });
  it('wires keyboard run, typed-parameter validation and in-memory download recovery', async () => {
    const { fixture, component, controller, run } = await mounted();
    component.setParameterValue('minimum', '');
    expect(component.hasParameterError()).toBe(true);
    await component.run();
    expect(run).not.toHaveBeenCalled();
    component.setParameterValue('minimum', '2');
    expect(component.hasParameterError()).toBe(false);
    component.onKey(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }),
    );
    await fixture.whenStable();
    expect(run).toHaveBeenCalledTimes(1);
    expect(controller.result()?.rows).toEqual([['Actual worker reply']]);
    const download = vi
      .spyOn(component, 'download')
      .mockImplementation(() => undefined);
    component.exportSnapshot();
    expect(download).toHaveBeenCalledWith(
      expect.stringContaining('querydock-fiddle/1'),
      expect.stringMatching(/\.json$/),
    );
    fixture.destroy();
  });
  it('preserves invalid mapping text and exports it for recovery instead of running an older mapping', async () => {
    const { fixture, component, run } = await mounted();
    await component.setSeedFormat('json');
    component.addTable();
    component.setColumns('["id",');
    expect(component.hasParameterError()).toBe(true);
    await component.run();
    expect(run).not.toHaveBeenCalled();
    const download = vi
      .spyOn(component, 'download')
      .mockImplementation(() => undefined);
    component.exportRecovery();
    expect(JSON.parse(download.mock.calls[0][0]).mappingBuffer).toBe('["id",');
    component.setColumns('["id"]');
    expect(component.hasParameterError()).toBe(false);
    fixture.destroy();
  });
  it('resets raw parameter buffers only after a successful snapshot import and displays/binds the imported value', async () => {
    const { fixture, component, controller, run } = await mounted();
    component.setParameterValue('minimum', '2');
    await controller.drafts.flush();
    await component.importFile(fileEvent('{invalid'), 'snapshot');
    expect(component.parameterValue('minimum')).toBe('2');
    expect(component.parameterBuffers()['minimum']).toBe('2');
    const imported = {
      ...SAMPLE_SNAPSHOT,
      queries: SAMPLE_SNAPSHOT.queries.map((query) =>
        query.id === 'vessels'
          ? {
              ...query,
              parameters: { minimum: { type: 'number' as const, value: 99 } },
            }
          : query,
      ),
    };
    await component.importFile(fileEvent(exportSnapshot(imported)), 'snapshot');
    await fixture.whenStable();
    expect(component.parameterValue('minimum')).toBe('99');
    expect(
      fixture.nativeElement.querySelector('.parameter-row ion-input').value,
    ).toBe('99');
    await component.run();
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        snapshot: expect.objectContaining({
          queries: expect.arrayContaining([
            expect.objectContaining({
              id: 'vessels',
              parameters: { minimum: { type: 'number', value: 99 } },
            }),
          ]),
        }),
      }),
    );
    fixture.destroy();
  });
  it('preserves invalid raw buffers when explicit reload races an active save, then clears them only after a real restore', async () => {
    const { fixture, component, controller, repository } = await mounted();
    const saving = deferred<void>();
    vi.spyOn(repository, 'save').mockReturnValueOnce(saving.promise);
    component.setParameterValue('minimum', '2');
    await Promise.resolve();
    component.setParameterValue('minimum', '');
    component.setColumns('["id",');
    const load = vi.spyOn(repository, 'load');
    await component.reload();
    expect(load).not.toHaveBeenCalled();
    expect(controller.ready()).toBe(true);
    expect(controller.error()).toContain('current save');
    expect(component.parameterBuffers()['minimum']).toBe('');
    expect(component.parameterErrors()['minimum']).toBeTruthy();
    expect(component.mappingBuffer()).toBe('["id",');
    expect(component.mappingError()).toBeTruthy();
    const download = vi
      .spyOn(component, 'download')
      .mockImplementation(() => undefined);
    component.exportRecovery();
    const recovery = JSON.parse(download.mock.calls[0][0]);
    expect(recovery.parameterBuffers.minimum).toBe('');
    expect(recovery.mappingBuffer).toBe('["id",');
    saving.resolve();
    await controller.drafts.flush();
    await component.reload();
    expect(component.hasParameterError()).toBe(false);
    expect(component.parameterBuffers()).toEqual({});
    expect(component.mappingBuffer()).toBeNull();
    fixture.destroy();
  });
  it('fences late parameter/mapping edits during a pending restore and keeps buffers when loading fails', async () => {
    const { fixture, component, controller, repository } = await mounted();
    component.setParameterValue('minimum', '2');
    await controller.drafts.flush();
    const before = controller.drafts.workspace();
    const loading = deferred<QueryDockDraftWorkspace | null>();
    const load = vi
      .spyOn(repository, 'load')
      .mockReturnValueOnce(loading.promise);
    const restoring = component.reload();
    await vi.waitFor(() => expect(controller.ready()).toBe(false));
    component.setParameterValue('minimum', '888');
    component.setColumns('[late');
    expect(component.parameterBuffers()['minimum']).toBe('2');
    expect(component.mappingBuffer()).toBeNull();
    loading.resolve(before);
    await restoring;
    expect(component.parameterBuffers()).toEqual({});
    component.setParameterValue('minimum', '');
    component.setColumns('[bad');
    load.mockRejectedValueOnce(new Error('Storage blocked'));
    await component.reload();
    expect(component.parameterBuffers()['minimum']).toBe('');
    expect(component.mappingBuffer()).toBe('[bad');
    expect(component.hasParameterError()).toBe(true);
    fixture.destroy();
  });
  it('keeps edits visible after a storage failure and labels them unsaved', async () => {
    const { fixture, component, controller, repository } = await mounted();
    vi.spyOn(repository, 'save').mockRejectedValue(new Error('Quota exceeded'));
    component.setSchema('CREATE TABLE recovery(i INTEGER);');
    await controller.drafts.flush();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Not saved.');
    expect(controller.snapshot().schemaSql).toContain('recovery');
    const download = vi
      .spyOn(component, 'download')
      .mockImplementation(() => undefined);
    component.exportRecovery();
    expect(download).toHaveBeenCalledWith(
      expect.stringContaining('recovery'),
      expect.stringMatching(/\.json$/),
    );
    fixture.destroy();
  });
});

describe('publishing preserves the mounted workspace', () => {
  it('blocks invalid parameter/mapping buffers before login or HTTP', async () => {
    const login = vi.fn(async () => null),
      { component, fixture } = await mounted(login);
    component.parameterErrors.set({ minimum: 'Invalid number' });
    component.parameterBuffers.set({ minimum: 'invalid private raw value' });
    component.mappingBuffer.set('[invalid raw mapping');
    component.mappingError.set('Invalid mapping');
    component.saveOnline();
    await fixture.whenStable();
    expect(login).not.toHaveBeenCalled();
    expect(component.parameterBuffers().minimum).toBe(
      'invalid private raw value',
    );
    expect(component.mappingBuffer()).toBe('[invalid raw mapping');
  });
  it('login cancellation preserves DOM identity, query selection and late invalid raw buffers', async () => {
    const pending = deferred<PublicationSession | null>(),
      login = vi.fn(() => pending.promise);
    const { component, fixture, controller } = await mounted(login);
    const before = fixture.nativeElement.querySelector('textarea'),
      active = controller.query().id;
    component.saveOnline();
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    component.parameterBuffers.set({ minimum: 'not a number' });
    component.parameterErrors.set({ minimum: 'Invalid number' });
    component.mappingBuffer.set('[unfinished');
    component.mappingError.set('unfinished');
    pending.resolve(null);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('textarea')).toBe(before);
    expect(controller.query().id).toBe(active);
    expect(component.parameterBuffers().minimum).toBe('not a number');
    expect(component.mappingBuffer()).toBe('[unfinished');
  });
  it('login errors keep the complete local snapshot and original raw values', async () => {
    const login = vi.fn(async () => {
      throw new Error('popup cancelled');
    });
    const { component, fixture, controller } = await mounted(login);
    const before = exportSnapshot(controller.snapshot());
    component.saveOnline();
    await fixture.whenStable();
    expect(exportSnapshot(controller.snapshot())).toBe(before);
    expect(component.publication.message()).toContain('popup cancelled');
  });
});

it('pending deletion remains reachable with invalid current editors and parameter/mapping buffers', async () => {
  const account: PublicationSession = {
    uid: 'owner',
    epoch: () => 1,
    currentUid: () => 'owner',
    token: async () => 'request-token',
  };
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetcher);
  const { component, fixture, controller } = await mounted(async () => account);
  const id = 'published_abcdefghijklmnop';
  component.publication.metadata.set({
    removed: { receipts: {}, attempts: [], deletions: [{ uid: 'owner', id }] },
  });
  controller.update((snapshot) => ({ ...snapshot, title: '' }));
  component.parameterErrors.set({ minimum: 'invalid' });
  component.parameterBuffers.set({ minimum: 'raw invalid' });
  component.mappingError.set('invalid');
  component.mappingBuffer.set('[unfinished');
  await fixture.whenStable();
  const button = fixture.nativeElement.querySelector(
    'ion-button[data-action="retry-deletion"]',
  ) as HTMLButtonElement | null;
  expect(button).not.toBeNull();
  expect(button?.disabled).toBe(false);
  component.retryDeletion({ localId: 'removed', uid: 'owner', id });
  await fixture.whenStable();
  expect(fetcher).toHaveBeenCalledWith(
    `/api/querydock/fiddles/${id}`,
    expect.objectContaining({ method: 'DELETE', credentials: 'omit' }),
  );
  expect(component.parameterBuffers().minimum).toBe('raw invalid');
  expect(component.mappingBuffer()).toBe('[unfinished');
  expect(controller.validationError()).not.toBe('');
});

it('A then B publication selects B for Resolve/Delete and never falls back to another owner while signed in', async () => {
  const a = 'ownerA',
    b = 'ownerB',
    idA = 'publication_aaaaaaaaaaaa',
    idB = 'publication_bbbbbbbbbbbb';
  let current = a;
  const login = async (): Promise<PublicationSession> => {
    const uid = current;
    return {
      uid,
      epoch: () => 1,
      currentUid: () => current,
      token: async () => `token-${uid}`,
    };
  };
  const fetcher = vi.fn(
    async (_path: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      if (init?.method === 'GET')
        return Response.json({
          id: idB,
          revision: 2,
          digest: await snapshotDigest(SAMPLE_SNAPSHOT),
          snapshot: SAMPLE_SNAPSHOT,
        });
      const body = JSON.parse(init?.body as string),
        id = current === a ? idA : idB;
      return Response.json({
        id,
        revision: 1,
        digest: body.digest,
        canonicalUrl: `https://querydock.run/sql/${id}/1`,
      });
    },
  );
  vi.stubGlobal('fetch', fetcher);
  const { component, fixture } = await mounted(login);
  component.saveOnline();
  await vi.waitFor(() =>
    expect(component.publication.currentMetadata().receipts[a]).toBeDefined(),
  );
  await component.signOutOnline();
  current = b;
  component.saveOnline();
  await vi.waitFor(() =>
    expect(component.publication.currentMetadata().receipts[b]).toBeDefined(),
  );
  expect(component.latestReceipt()?.id).toBe(idB);
  expect(component.publication.shareReceipt()?.id).toBe(idB);
  component.resolveRevision();
  await vi.waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      `/api/querydock/fiddles/${idB}`,
      expect.objectContaining({ method: 'GET' }),
    ),
  );
  await fixture.whenStable();
  component.deleteOnline();
  await vi.waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      `/api/querydock/fiddles/${idB}`,
      expect.objectContaining({ method: 'DELETE' }),
    ),
  );
  await fixture.whenStable();
  expect(component.latestReceipt()).toBeUndefined();
  expect(component.publication.currentMetadata().receipts[a].id).toBe(idA);
});

it('Embed is always enabled and offers a short link only for the exact current saved snapshot', async () => {
  const { component, fixture, controller } = await mounted();
  const embed = () =>
    fixture.nativeElement.querySelector(
      '[data-action="embed"]',
    ) as HTMLElement & { disabled?: boolean };
  expect(embed().textContent).toContain(component.p('embed'));
  expect(embed().disabled).toBeFalsy();
  expect(component.embedShortUrl()).toBeNull();
  embed().click();
  expect(component.embedOpen()).toBe(true);
  const current = controller.drafts.workspace().activeFiddleId;
  const saved = {
    id: 'abcdefghijklmnop',
    revision: 3,
    digest: await snapshotDigest(component.snapshot()),
    canonicalUrl: 'https://querydock.run/sql/abcdefghijklmnop/3',
  };
  component.publication.metadata.set({
    [current]: { receipts: { owner: saved }, attempts: [], deletions: [] },
  });
  await vi.waitFor(() =>
    expect(component.embedShortUrl()).toBe(saved.canonicalUrl),
  );
  controller.update((snapshot) => ({
    ...snapshot,
    queries: snapshot.queries.map((query) => ({
      ...query,
      parameters: {
        ...query.parameters,
        minimum: { type: 'number', value: 99 },
      },
    })),
  }));
  await fixture.whenStable();
  expect(component.embedShortUrl()).toBeNull();
  // Signed out: the dialog never starts sign-in or an online save.
  const save = vi.spyOn(component.publication, 'save');
  component.saveForShortLink();
  expect(save).not.toHaveBeenCalled();
  fixture.destroy();
});

it('imports a readable embed fragment as a new local draft without running it', async () => {
  const hash =
    "#engine=sqlite&title=Ships&schema=CREATE+TABLE+ship(name+TEXT,+tons+INTEGER);&seed=INSERT+INTO+ship+VALUES('Aurora',+7);&query=SELECT+name+FROM+ship+WHERE+tons+%3E+:min&p.min:number=5&theme=dark";
  history.replaceState(null, '', '/sql/');
  const { component, controller, fixture, run } = await mounted();
  const before = controller.drafts.workspace().drafts.map((d) => d.id);
  history.replaceState(null, '', '/sql/' + hash);
  await component.openRoute();
  await vi.waitFor(() => expect(controller.snapshot().title).toBe('Ships'));
  expect(controller.snapshot().queries[0].parameters).toEqual({
    min: { type: 'number', value: 5 },
  });
  const after = controller.drafts.workspace().drafts.map((d) => d.id);
  expect(after).toEqual(expect.arrayContaining(before));
  expect(after.length).toBe(before.length + 1);
  // The private example leaves the address once the local draft is saved.
  await vi.waitFor(() => expect(location.hash).not.toContain('engine='));
  expect(run).not.toHaveBeenCalled();
  history.replaceState(null, '', '/sql/#engine=mysql&query=1');
  await component.openRoute();
  await vi.waitFor(() =>
    expect(component.publicNotice()).toMatch(
      /(Unable to open this link|Не удалось открыть ссылку).*Unsupported engine "mysql"/,
    ),
  );
  expect(controller.drafts.workspace().drafts.length).toBe(after.length);
  history.replaceState(null, '', '/sql/');
  fixture.destroy();
});

it('observes a fresh successful SQLite Explain after startup failure while retaining an older query result', async () => {
  const { component, controller, fixture, run } = await mounted();
  controller.changeEngine('sqlite');
  const result: QueryDockRunResult = {
    engine: 'sqlite',
    engineVersion: '3.54.1',
    columns: [{ name: 'n', type: 'number' }],
    rows: [[7]],
    durationMs: 1,
    changes: 0,
    truncated: false,
  };
  const success = vi
    .spyOn(component.offline, 'executionSucceeded')
    .mockResolvedValue(undefined);
  run.mockResolvedValueOnce(result);
  await controller.run();
  await fixture.whenStable();
  expect(controller.result()).toBe(result);
  expect(success).toHaveBeenCalledWith('sqlite');
  success.mockClear();
  run.mockRejectedValueOnce(new Error('Engine initialization failed'));
  await controller.run('explain');
  await fixture.whenStable();
  expect(controller.failedPhase()).toBe('initializing');
  expect(controller.result()).toBe(result);
  expect(controller.plan()).toBeNull();
  expect(success).not.toHaveBeenCalled();
  const plan = {
    ...result,
    columns: [{ name: 'detail', type: 'text' }],
    rows: [['SCAN CONSTANT ROW']],
  };
  run.mockResolvedValueOnce(plan);
  await controller.run('explain');
  await fixture.whenStable();
  expect(controller.result()).toBe(result);
  expect(controller.plan()).toBe(plan);
  expect(success).toHaveBeenCalledExactlyOnceWith('sqlite');
  fixture.destroy();
});

it('queues a captured file until native recovery finishes, then durably saves the imported complete editor', async () => {
  const started = deferred<void>(),
    release = deferred<void>();
  const transaction = EditorRepository.prototype.transaction;
  vi.spyOn(EditorRepository.prototype, 'transaction').mockImplementation(
    async function (this: EditorRepository, write) {
      const stored = await transaction.call(this, write);
      if (!write) {
        started.resolve();
        await release.promise;
      }
      return stored;
    },
  );
  const imported = { ...SAMPLE_SNAPSHOT, title: 'Captured local import' };
  const { component, fixture, controller, run } = await mounted(
    undefined,
    undefined,
    async (app) => {
      await started.promise;
      const picker = document.createElement('input');
      picker.type = 'file';
      document.body.append(picker);
      const generation = app.offlineEditor.generation();
      for (const type of ['input', 'change']) {
        const event = new Event(type);
        picker.dispatchEvent(event);
        app.offlineInputChanged(event);
      }
      expect(app.offlineEditor.generation()).toBe(generation);
      const event = fileEvent(exportSnapshot(imported));
      const pending = app.importFile(event, 'snapshot');
      // A mutable FileList/event target is not the queued operation's payload.
      (event.target as HTMLInputElement).files = null;
      expect(app.snapshot().title).toBe(SAMPLE_SNAPSHOT.title);
      release.resolve();
      await pending;
      picker.remove();
    },
  );
  await fixture.whenStable();
  expect(component.snapshot().title).toBe(imported.title);
  expect(await component.offlineEditor.flush()).toBe(true);
  expect(component.offlineEditor.status()).toBe('saved');
  const persisted = await new EditorRepository().transaction();
  expect(persisted?.state.snapshot).toEqual(controller.snapshot());
  expect(persisted?.state.snapshot.title).toBe(imported.title);
  expect(run).not.toHaveBeenCalled();
  fixture.destroy();
});

it('admits only the newest import queued during recovery', async () => {
  const started = deferred<void>(),
    release = deferred<void>();
  const transaction = EditorRepository.prototype.transaction;
  vi.spyOn(EditorRepository.prototype, 'transaction').mockImplementation(
    async function (this: EditorRepository, write) {
      const stored = await transaction.call(this, write);
      if (!write) {
        started.resolve();
        await release.promise;
      }
      return stored;
    },
  );
  const { component, fixture } = await mounted(
    undefined,
    undefined,
    async (app) => {
      await started.promise;
      const first = app.importFile(
        fileEvent(
          exportSnapshot({ ...SAMPLE_SNAPSHOT, title: 'Superseded import' }),
        ),
        'snapshot',
      );
      const second = app.importFile(
        fileEvent(
          exportSnapshot({ ...SAMPLE_SNAPSHOT, title: 'Newest import' }),
        ),
        'snapshot',
      );
      release.resolve();
      await Promise.all([first, second]);
    },
  );
  expect(component.snapshot().title).toBe('Newest import');
  expect(
    component.workspace.drafts
      .workspace()
      .drafts.some((draft) => draft.snapshot.title === 'Superseded import'),
  ).toBe(false);
  expect(await component.offlineEditor.flush()).toBe(true);
  fixture.destroy();
});

it.each(['raw edit', 'disposal', 'storage failure'] as const)(
  'cancels a queued import after %s while recovery is held',
  async (cause) => {
    const started = deferred<void>(),
      release = deferred<void>();
    const transaction = EditorRepository.prototype.transaction;
    vi.spyOn(EditorRepository.prototype, 'transaction').mockImplementation(
      async function (this: EditorRepository, write) {
        const stored = await transaction.call(this, write);
        if (!write) {
          started.resolve();
          await release.promise;
          if (cause === 'storage failure')
            throw new Error('Unavailable storage');
        }
        return stored;
      },
    );
    const { component, fixture, run } = await mounted(
      undefined,
      undefined,
      async (app, dispose) => {
        await started.promise;
        const pending = app.importFile(
          fileEvent(
            exportSnapshot({ ...SAMPLE_SNAPSHOT, title: 'Must not import' }),
          ),
          'snapshot',
        );
        if (cause === 'raw edit') {
          app.setParameterValue('minimum', 'raw invalid number');
          app.offlineInputChanged(new Event('input'));
        } else if (cause === 'disposal') dispose();
        release.resolve();
        await pending;
      },
    );
    expect(component.snapshot().title).not.toBe('Must not import');
    expect(run).not.toHaveBeenCalled();
    if (cause === 'raw edit')
      expect(component.parameterBuffers()['minimum']).toBe(
        'raw invalid number',
      );
    fixture.destroy();
  },
);

it('binds Graph to retained SQL despite invalid parameter buffers and omits unpinned execution schema', async () => {
  const { controller, fixture, run } = await mounted();
  controller.updateQuery((query) => ({
    ...query,
    sql: 'SELECT :minimum FROM current_draft',
  }));
  const app = fixture.componentInstance;
  app.parameterBuffers.set({ minimum: 'invalid numeric buffer' });
  app.parameterErrors.set({ minimum: 'Invalid number' });
  controller.result.set({
    engine: 'postgres',
    engineVersion: '18.6',
    columns: [],
    rows: [],
    durationMs: 0,
    changes: 0,
    truncated: false,
    schema: [
      {
        schema: 'stale',
        name: 'old_execution_table',
        kind: 'table',
        columns: [],
      },
    ],
  });
  await fixture.whenStable();
  const workspace = fixture.debugElement.query(
    By.directive(LocalWorkspaceComponent),
  ).componentInstance as LocalWorkspaceComponent;
  const panel = fixture.debugElement.query(
    By.directive(QueryGraphPanelComponent),
  ).componentInstance as QueryGraphPanelComponent;
  expect(panel.analysisInput()).toEqual(workspace.graphInput());
  expect(panel.analysisInput()?.source).toBe(
    'SELECT :minimum FROM current_draft',
  );
  expect(panel.analysisInput()).not.toHaveProperty('schemaContext');
  expect(panel.analysisInput()).not.toHaveProperty('parameters');
  const previous = panel.analysisInput();
  controller.updateQuery((query) => ({
    ...query,
    sql: 'invalid SQL remains editable',
  }));
  await fixture.whenStable();
  expect(panel.analysisInput()?.source).toBe('invalid SQL remains editable');
  expect(panel.analysisInput()).not.toBe(previous);
  expect(run).not.toHaveBeenCalled();
  const element = fixture.debugElement.query(
    By.directive(QueryGraphPanelComponent),
  ).nativeElement as HTMLElement;
  expect(element.closest('ion-card')).toBeNull();
  fixture.destroy();
});
