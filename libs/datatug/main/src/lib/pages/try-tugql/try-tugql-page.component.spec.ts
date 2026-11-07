import { Component, input, linkedSignal, output } from '@angular/core';
import { By } from '@angular/platform-browser';
import { TestBed } from '@angular/core/testing';
import { ResultsGridComponent } from '../../components/results-grid/results-grid.component';
import { AuthorCodeEditorComponent } from '../../queries/query/page/author-code-editor.component';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FederatedQueryService, type FederatedQueryResult } from '../../queries/federated-query.service';
import { encodeTugqlFragment } from './tugql-link';
import { TRY_TUGQL_WINDOW, TryTugqlPageComponent } from './try-tugql-page.component';
import { HERO_QUERY } from './try-tugql-hero.fixture';

/** CodeMirror and AG Grid are covered by their own specs; this page only binds their inputs and outputs. */
@Component({ selector: 'sneat-author-code-editor', template: '<ng-content select="[author-editor-status]" />' })
class EditorStub {
  readonly text = input('');
  /** Like CodeMirror: holds the user's edits until the `text` input changes. */
  readonly value = linkedSignal(() => this.text());
  readonly label = input('');
  readonly toolsMenu = input(true);
  readonly disabled = input(false);
  readonly textChange = output<string>();
}
@Component({ selector: 'sneat-datatug-results-grid', template: '' })
class GridStub {
  readonly columnDefs = input<unknown[]>([]);
  readonly rowData = input<unknown[]>([]);
  readonly exportName = input('');
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const result = {
  recordset: {
    columns: [{ name: 'Country', type: 'unknown' }, { name: 'Total', type: 'unknown' }, { name: 'Population', type: 'unknown' }],
    rows: [
      [{ type: 'string', value: 'USA' }, { type: 'number', value: 523.06 }, { type: 'number', value: 341784857 }],
      [{ type: 'string', value: 'Canada' }, { type: 'number', value: 303.96 }, { type: 'number', value: 41651653 }],
    ],
  },
  totalRows: 2,
  gitSources: [{ title: 'Countries', repositoryUrl: 'https://github.com/ingitdb/geo-ingitdb', revision: 'x' }],
  provenance: { source: 'https://cloud.openvaultdb.com (direct OVDB) and GitHub (direct, no server)' },
} as unknown as FederatedQueryResult;

async function setup(hash: string, search = '') {
  const pending = deferred<FederatedQueryResult>();
  const federated = { run: vi.fn(() => pending.promise), dispose: vi.fn(async () => undefined) };
  const view = {
    location: { pathname: '/try', search, hash },
    history: { state: null, replaceState: vi.fn() },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  await TestBed.configureTestingModule({
    imports: [TryTugqlPageComponent],
    providers: [
      { provide: FederatedQueryService, useValue: federated },
      { provide: TRY_TUGQL_WINDOW, useValue: view },
    ],
  })
    .overrideComponent(TryTugqlPageComponent, {
      remove: { imports: [AuthorCodeEditorComponent, ResultsGridComponent] },
      add: { imports: [EditorStub, GridStub] },
    })
    .compileComponents();
  const fixture = TestBed.createComponent(TryTugqlPageComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { fixture, el, q, federated, pending, view };
}

describe('TryTugqlPageComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  const editor = (fixture: { debugElement: import('@angular/core').DebugElement }) =>
    fixture.debugElement.query(By.directive(EditorStub)).componentInstance as EditorStub;
  /** The user types `text` into the editor. */
  const edit = (fixture: Awaited<ReturnType<typeof setup>>['fixture'], text: string) => {
    editor(fixture).value.set(text);
    fixture.componentInstance.text.set(text);
  };

  it('opens the link, runs it at once and shows rows that arrive after the first render (zoneless)', async () => {
    const { fixture, q, federated, pending } = await setup(await encodeTugqlFragment(HERO_QUERY));
    await vi.waitFor(() => expect(federated.run).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    expect(q('try-tugql-running')).not.toBeNull();
    expect(fixture.componentInstance.text()).toBe(HERO_QUERY);
    const [definition] = federated.run.mock.calls[0] as unknown as [{ federation: { tables: { database: string }[] } }];
    expect(definition.federation.tables.map((t) => t.database)).toEqual(['chinook', 'geo', 'geo']);

    pending.resolve(result);
    // No detectChanges() from here on: the signal writes after the await must repaint on their own.
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(q('try-tugql-row-count')?.textContent?.trim()).toBe('2 rows');
    });
    expect(q('try-tugql-source')?.textContent).toContain('https://github.com/ingitdb/geo-ingitdb');
    expect(fixture.componentInstance.gridRows()[0]).toEqual({ c0: 'USA', c1: '523.06', c2: '341784857' });
    expect(fixture.componentInstance.gridColumns().map((c) => c.headerName)).toEqual(['Country', 'Total', 'Population']);
  });

  it('shows a failed run as an error card', async () => {
    const { fixture, q, federated, pending } = await setup(await encodeTugqlFragment(HERO_QUERY));
    await vi.waitFor(() => expect(federated.run).toHaveBeenCalled());
    pending.reject(new Error('Countries is unavailable right now.'));
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(q('try-tugql-failed')?.textContent).toContain('Countries is unavailable right now.');
    });
  });

  it('lists binding problems with line numbers and fetches nothing for an unknown target', async () => {
    const link = await encodeTugqlFragment(HERO_QUERY.replace('https://github.com/ingitdb/geo-ingitdb', 'https://evil.example/data'));
    const { fixture, q, federated } = await setup(link);
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(q('try-tugql-diagnostics')).not.toBeNull();
    });
    expect(q('try-tugql-diagnostics')?.textContent).toContain('Line 4: The database "geo" points to a source this page cannot open');
    expect(federated.run).not.toHaveBeenCalled();
  });

  it('shows an empty editor and a hint without #tugql=', async () => {
    const { fixture, q, federated } = await setup('');
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(q('try-tugql-hint')).not.toBeNull();
    });
    expect(fixture.componentInstance.text()).toBe('');
    expect(federated.run).not.toHaveBeenCalled();
  });

  it('rejects a query string', async () => {
    const { fixture, q, federated } = await setup(await encodeTugqlFragment(HERO_QUERY), '?tugql=x');
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(q('try-tugql-link-error')?.textContent).toContain('query string');
    });
    expect(federated.run).not.toHaveBeenCalled();
  });

  it('shows the linked query again when the same link is opened after an edit', async () => {
    const link = await encodeTugqlFragment(HERO_QUERY);
    const { fixture, federated, view } = await setup(link);
    await vi.waitFor(() => expect(federated.run).toHaveBeenCalledTimes(1));
    edit(fixture, 'from x::y as z\n');
    view.location.hash = link; // the same link, pasted again
    void fixture.componentInstance.open();
    await vi.waitFor(() => expect(federated.run).toHaveBeenCalledTimes(2));
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(editor(fixture).value()).toBe(HERO_QUERY);
    });
    expect(fixture.componentInstance.text()).toBe(HERO_QUERY);
  });

  it('empties the editor and shows the hint when the link is removed after an edit', async () => {
    const { fixture, q, federated, view } = await setup(await encodeTugqlFragment(HERO_QUERY));
    await vi.waitFor(() => expect(federated.run).toHaveBeenCalledTimes(1));
    edit(fixture, HERO_QUERY + '\n-- edited\n');
    view.location.hash = '#';
    await fixture.componentInstance.open();
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(q('try-tugql-hint')).not.toBeNull();
    });
    expect(fixture.componentInstance.text()).toBe('');
    expect(editor(fixture).value()).toBe('');
    expect(q('try-tugql-running')).toBeNull();
  });

  it('shows a failed state, not an unhandled rejection, when the browser cannot encode the link', async () => {
    const { fixture, q, federated } = await setup('');
    await vi.waitFor(() => expect(fixture.componentInstance.state().kind).toBe('idle'));
    fixture.componentInstance.text.set(HERO_QUERY);
    vi.stubGlobal('CompressionStream', undefined);
    await expect(fixture.componentInstance.run()).resolves.toBeUndefined();
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(q('try-tugql-failed')?.textContent).toContain('cannot encode the query');
    });
    expect(federated.run).not.toHaveBeenCalled();
  });

  it('runs the edited query and writes it back into the address', async () => {
    const { fixture, federated, view } = await setup('');
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(fixture.componentInstance.state().kind).toBe('idle');
    });
    fixture.componentInstance.text.set(HERO_QUERY);
    void fixture.componentInstance.run();
    const fragment = await encodeTugqlFragment(HERO_QUERY);
    await vi.waitFor(() => expect(federated.run).toHaveBeenCalledTimes(1));
    expect(view.history.replaceState).toHaveBeenCalledWith(null, '', '/try' + fragment);
  });
});
