import { Component, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  QueryGraphPanelComponent,
  QUERY_GRAPH_ANALYZER,
  QUERY_GRAPH_SENDER,
} from '@datatug/query-graph-ui';
import type {
  QueryGraph,
  QueryGraphInput,
  QueryGraphAnalysis,
} from '@datatug/query-graph/core';
import type {
  QueryGraphSenderOptions,
  QueryGraphSenderStatus,
} from '@datatug/query-graph/sender';

@Component({
  standalone: true,
  imports: [QueryGraphPanelComponent, NgTemplateOutlet],
  template: `
    <datatug-query-graph-panel
      #panel
      [compactEntry]="true"
      [analysisInput]="source"
      [locale]="locale"
    >
      <header>
        <ng-container *ngTemplateOutlet="panel.entry() ?? null" />
      </header>
      <textarea aria-label="Query">SELECT :unbound FROM private_table</textarea>
    </datatug-query-graph-panel>
  `,
})
class CompactEditorHost {
  readonly source = source;
  locale: 'en' | 'ru' = 'en';
  readonly panel = viewChild.required(QueryGraphPanelComponent);
}

const source: QueryGraphInput = {
  language: 'sql',
  dialect: 'sqlite',
  source: 'SELECT :unbound FROM private_table',
  identity: 'draft-one',
};
const graph: QueryGraph = {
  format: 'codegrapher-query-graph/v1',
  analysisId: 'a'.repeat(32),
  language: 'sql',
  dialect: 'sqlite',
  status: 'complete',
  scopes: [{ id: 's0' }],
  nodes: [],
  edges: [],
  diagnostics: [],
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
async function mounted() {
  const pending = deferred<QueryGraphAnalysis>();
  const analyzer = {
    analyze: vi.fn(() => pending.promise),
    cancel: vi.fn(),
    dispose: vi.fn(),
  };
  const sessions: {
    options: QueryGraphSenderOptions;
    status: (value: QueryGraphSenderStatus) => void;
    revoke: ReturnType<typeof vi.fn>;
  }[] = [];
  await TestBed.configureTestingModule({
    imports: [QueryGraphPanelComponent, CompactEditorHost],
    providers: [
      { provide: QUERY_GRAPH_ANALYZER, useValue: () => analyzer },
      {
        provide: QUERY_GRAPH_SENDER,
        useValue: (
          options: QueryGraphSenderOptions,
          status: (value: QueryGraphSenderStatus) => void,
        ) => {
          const session = { options, status, revoke: vi.fn() };
          sessions.push(session);
          status('connecting');
          // An injected unit-only handle avoids third-party iframe requests. The
          // real origin/port contract is covered by sender and browser tests.
          return { url: 'about:blank', revoke: session.revoke };
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(QueryGraphPanelComponent);
  fixture.componentRef.setInput('analysisInput', source);
  fixture.detectChanges();
  await fixture.whenStable();
  return {
    fixture,
    component: fixture.componentInstance,
    analyzer,
    sessions,
    pending,
  };
}

describe('shared query graph panel', () => {
  it.each(['en', 'ru'] as const)(
    'keeps a compact %s header entry and expands only after explicit Graph',
    async (locale) => {
      const h = await mounted();
      h.fixture.destroy();
      const fixture = TestBed.createComponent(CompactEditorHost);
      fixture.componentInstance.locale = locale;
      fixture.detectChanges();
      await fixture.whenStable();
      const panel = fixture.componentInstance.panel();
      const analyze = vi.spyOn(panel, 'analyze');
      const editor = fixture.nativeElement.querySelector('textarea');
      const entry = fixture.nativeElement.querySelector(
        'header ion-button',
      ) as HTMLElement;
      expect(entry).toBeTruthy();
      // Ionic forwards the host aria label to its actual native button.
      const control = entry.shadowRoot?.querySelector('button');
      expect(control).toBeTruthy();
      if (!control) throw new Error('Graph entry native button is missing.');
      expect(control.getAttribute('aria-label')).toBe(panel.copy().analyze);
      expect(entry.getAttribute('title')).toBe(panel.copy().noExecution);
      expect(
        fixture.nativeElement.querySelector('[data-testid="query-graph-body"]'),
      ).toBeNull();
      expect(h.analyzer.analyze).not.toHaveBeenCalled();
      control.click();
      await fixture.whenStable();
      expect(h.analyzer.analyze).toHaveBeenCalledExactlyOnceWith(source);
      expect(analyze).toHaveBeenCalledTimes(1);
      const operation = analyze.mock.results[0];
      expect(operation.type).toBe('return');
      expect(
        fixture.nativeElement.querySelector('[data-testid="query-graph-body"]'),
      ).toBeTruthy();
      expect(fixture.nativeElement.textContent).toContain(
        panel.copy().analyzing,
      );
      h.pending.resolve({ status: 'ready', graph });
      await operation.value;
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('iframe')).toBeTruthy();
      expect(fixture.nativeElement.querySelector('textarea')).toBe(editor);
      expect(editor.value).toBe(source.source);
      fixture.destroy();
    },
  );

  it('waits for explicit Graph, then renders the labelled iframe without another action', async () => {
    const h = await mounted();
    const analyze = vi.spyOn(h.component, 'analyze');
    expect(h.analyzer.analyze).not.toHaveBeenCalled();
    (
      h.fixture.nativeElement.querySelector('ion-button') as HTMLElement
    ).click();
    await h.fixture.whenStable();
    expect(h.analyzer.analyze).toHaveBeenCalledWith(source);
    expect(analyze).toHaveBeenCalledTimes(1);
    const operation = analyze.mock.results[0];
    expect(operation.type).toBe('return');
    expect(h.fixture.nativeElement.textContent).toContain(
      'Analyzing query relationships',
    );
    h.pending.resolve({ status: 'ready', graph });
    await operation.value;
    await h.fixture.whenStable();
    expect(h.component.graph()).toEqual(graph);
    expect(h.sessions[0].options.mode).toBe('embed');
    expect(h.sessions[0].options.graph).toEqual(graph);
    expect(
      h.fixture.nativeElement.querySelector('iframe')?.getAttribute('title'),
    ).toBe('Query relationship graph');
    h.sessions[0].status('ready');
    await h.fixture.whenStable();
    expect(h.component.inlineStatus()).toBe('ready');
    h.fixture.destroy();
    expect(h.sessions[0].revoke).toHaveBeenCalled();
    expect(h.analyzer.dispose).toHaveBeenCalled();
  });

  it.each(['edit', 'cancel', 'destroy'])(
    'fences a delayed parser reply after %s without changing source',
    async (action) => {
      const h = await mounted(),
        operation = h.component.analyze();
      if (action === 'edit')
        h.fixture.componentRef.setInput('analysisInput', {
          ...source,
          source: 'SELECT :edited',
          identity: 'draft-two',
        });
      else if (action === 'cancel') h.component.cancel();
      else h.fixture.destroy();
      if (action !== 'destroy') await h.fixture.whenStable();
      h.pending.resolve({ status: 'ready', graph });
      await operation;
      expect(h.sessions).toHaveLength(0);
      expect(h.component.graph()).toBeUndefined();
      expect(source.source).toBe('SELECT :unbound FROM private_table');
      if (action !== 'destroy') h.fixture.destroy();
    },
  );

  it('keeps Cancel directly reachable while analysis is held and ignores its eventual reply', async () => {
    const h = await mounted();
    (
      h.fixture.nativeElement.querySelector('ion-button') as HTMLElement
    ).click();
    await h.fixture.whenStable();
    const cancel = Array.from(
      h.fixture.nativeElement.querySelectorAll(
        'ion-button',
      ) as NodeListOf<HTMLElement>,
    ).find((button) => button.textContent?.trim() === 'Cancel graph analysis');
    expect(cancel).toBeDefined();
    cancel?.click();
    await h.fixture.whenStable();
    expect(h.component.busy()).toBe(false);
    expect(h.fixture.nativeElement.textContent).toContain('Analysis cancelled');
    h.pending.resolve({ status: 'ready', graph });
    await h.fixture.whenStable();
    expect(h.sessions).toHaveLength(0);
    h.fixture.destroy();
  });

  it('recreates presentation sessions, preserves graph semantics and revokes both views on edits', async () => {
    const h = await mounted(),
      operation = h.component.analyze();
    h.pending.resolve({ status: 'ready', graph });
    await operation;
    await h.fixture.whenStable();
    const popup = vi
      .spyOn(window, 'open')
      .mockReturnValue({ closed: false } as Window);
    try {
      h.component.open();
      expect(h.sessions[1].options.graph).toBe(graph);
      expect(popup).toHaveBeenCalled();
      h.fixture.componentRef.setInput('locale', 'ru');
      h.fixture.componentRef.setInput('theme', 'dark');
      await h.fixture.whenStable();
      expect(h.sessions[0].revoke).toHaveBeenCalled();
      expect(h.sessions[1].revoke).toHaveBeenCalled();
      expect(h.sessions.at(-1)?.options).toMatchObject({
        locale: 'ru',
        theme: 'dark',
        graph,
      });
      expect(h.component.graph()).toEqual(graph);
      h.fixture.componentRef.setInput('analysisInput', {
        ...source,
        source: 'invalid SQL retained',
        identity: 'draft-two',
      });
      await h.fixture.whenStable();
      expect(h.sessions.at(-1)?.revoke).toHaveBeenCalled();
      expect(h.component.graph()).toBeUndefined();
      expect(h.fixture.nativeElement.textContent).toContain(
        'Запрос или контекст источника изменился',
      );
    } finally {
      popup.mockRestore();
      h.fixture.destroy();
    }
  });

  it('shows framing/popup failure and retains the graph for explicit recovery', async () => {
    const h = await mounted(),
      operation = h.component.analyze();
    h.pending.resolve({ status: 'ready', graph });
    await operation;
    h.sessions[0].status('failed');
    await h.fixture.whenStable();
    expect(h.fixture.nativeElement.textContent).toContain(
      'inline graph view is unavailable',
    );
    const popup = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      h.component.open();
      await h.fixture.whenStable();
      expect(h.component.popupStatus()).toBe('blocked');
      expect(h.component.graph()).toEqual(graph);
      expect(h.fixture.nativeElement.textContent).toContain('Allow popups');
    } finally {
      popup.mockRestore();
      h.fixture.destroy();
    }
  });

  it('revokes both live views when runtime admission changes with the same source and identity', async () => {
    const h = await mounted();
    const admitted = {
      ...source,
      schemaContext: {
        tables: [{ name: 'private_table', kind: 'unknown' as const }],
      },
    };
    h.fixture.componentRef.setInput('analysisInput', admitted);
    await h.fixture.whenStable();
    const operation = h.component.analyze();
    h.pending.resolve({ status: 'ready', graph });
    await operation;
    await h.fixture.whenStable();
    const popup = vi
      .spyOn(window, 'open')
      .mockReturnValue({ closed: false } as Window);
    try {
      h.component.open();
      expect(h.sessions).toHaveLength(2);
      h.fixture.componentRef.setInput('analysisInput', {
        ...source,
        dialect: 'unknown',
      });
      expect(h.sessions[0].options.isCurrent?.()).toBe(false);
      expect(h.sessions[1].options.isCurrent?.()).toBe(false);
      await h.fixture.whenStable();
      expect(h.sessions[0].revoke).toHaveBeenCalled();
      expect(h.sessions[1].revoke).toHaveBeenCalled();
      expect(h.component.graph()).toBeUndefined();
      expect(h.fixture.nativeElement.querySelector('iframe')).toBeNull();
      expect(h.component.analysisInput()?.source).toBe(source.source);
      expect(h.component.analysisInput()?.identity).toBe(source.identity);
      expect(h.analyzer.analyze).toHaveBeenCalledTimes(1);
      h.sessions[0].status('ready');
      h.sessions[1].status('ready');
      await h.fixture.whenStable();
      expect(h.component.graph()).toBeUndefined();
      expect(h.sessions).toHaveLength(2);
    } finally {
      popup.mockRestore();
      h.fixture.destroy();
    }
  });
});
