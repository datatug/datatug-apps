import { SqlEditorComponent } from '@datatug/query-ui/sql-editor';
import { ResultsGridComponent } from '@datatug/query-ui/results-grid';
import { TestBed, DeferBlockBehavior } from '@angular/core/testing';
import { AlertController } from '@ionic/angular';
import { describe, expect, it, vi } from 'vitest';
import { App, QUERYDOCK_WORKSPACE } from './app';
import { SAMPLE_SNAPSHOT } from './sample';
import {
  QueryDockWorkspaceController,
  type QueryDockDraftWorkspace,
  type QueryDockRunResult,
  exportSnapshot,
} from '@datatug/querydock';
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
async function mounted() {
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
      { provide: QUERYDOCK_WORKSPACE, useValue: controller },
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
  await controller.initialize();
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
describe('QueryDock Ionic workspace (DOM tests, not browser acceptance)', () => {
  it('opens the complete workspace with PostgreSQL default, labelled editors and reachable result tabs in both locales', async () => {
    const { fixture, component, controller } = await mounted();
    expect(controller.snapshot().engine).toBe('postgres');
    expect(
      fixture.nativeElement.querySelector('ion-header').textContent,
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
