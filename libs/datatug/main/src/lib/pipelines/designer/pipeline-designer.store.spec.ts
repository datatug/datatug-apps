import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { PipelineApiError, PipelinesApiService } from '../pipelines-api.service';
import type { Pipeline, RunStatus, SavePipelineRequest, Validation } from '../pipelines.models';
import {
  BROKEN,
  EMAILS,
  LIBRARY,
  MAP,
  MASK,
  OK,
  QUERY,
  brokenEmails,
  pipelineOf,
  runOf,
} from '../testing/pipelines-fixtures';
import {
  AUTOSAVE_DEBOUNCE_MS,
  LAYOUT_DEBOUNCE_MS,
  PipelineDesignerStore,
  VALIDATE_DEBOUNCE_MS,
  canonicalJson,
} from './pipeline-designer.store';

const context = { agentStoreId: 'localhost:8989', project: 'demo' };
const MASK_ONLY = { nodes: [{ id: 'mask', pipe: './pipes/mask-email' }] };

/** The document as Go writes it back: every map with its keys in alphabetical order. */
const echo = <T>(value: T): T => JSON.parse(canonicalJson(value)) as T;

function setup(first: Pipeline = pipelineOf()) {
  let hash = 1;
  const api = {
    library: vi.fn(() => of(LIBRARY)),
    get: vi.fn(() => of(first)),
    validate: vi.fn(() => of<Validation>(OK)),
    save: vi.fn((_c: unknown, _id: string, request: SavePipelineRequest) =>
      of(
        pipelineOf(echo(request.document!), {
          hash: `sha256-${++hash}`,
          layout: request.layout ?? null,
          ...(request.draft ? { draft: true } : {}),
        }),
      ),
    ),
    saveLayout: vi.fn(() => of(undefined)),
    startRun: vi.fn(() => of<RunStatus>(runOf('pending', 0))),
    run: vi.fn(() => of<RunStatus>(runOf('completed', 1))),
    logs: vi.fn(() =>
      of({ runId: 'run-1', entries: [{ seq: 1, time: 't', level: 'info', node: 'customers', message: 'read 5 rows' }], next: 1, dropped: false }),
    ),
    cancelRun: vi.fn(() => of<RunStatus>(runOf('cancelled', 2))),
    preview: vi.fn(() =>
      of({ runId: 'run-1', port: 'records', direction: 'outputs', items: [{ a: 1 }], columns: ['a'], limit: 100, truncated: false, records: 1, complete: true }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [PipelineDesignerStore, { provide: PipelinesApiService, useValue: api }],
  });
  return { api, store: TestBed.inject(PipelineDesignerStore) };
}

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const refuse = (status: number, code: string, message: string, validation?: Validation) =>
  throwError(() => new PipelineApiError(status, code, message, validation?.errors ?? [], validation));

describe('PipelineDesignerStore', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('opens a pipeline with its library, validation and nothing to undo', async () => {
    const { store, api } = setup();
    await store.open(context, 'customer-emails');
    expect(store.phase()).toBe('ready');
    expect(store.document()).toEqual(EMAILS);
    expect(store.saveState()).toBe('saved');
    expect(store.canUndo()).toBe(false);
    expect(store.edges()).toHaveLength(4);
    expect(store.contractOf('./pipes/mask-email')?.id).toBe('mask-email');
    expect(store.portsByNode().get('mask')).toMatchObject({ known: true });
    expect(api.validate).not.toHaveBeenCalled();
  });

  it('shows why a pipeline could not be opened', async () => {
    const { store, api } = setup();
    api.get.mockReturnValue(refuse(404, 'NOT_FOUND', 'no pipeline "x"') as never);
    await store.open(context, 'x');
    expect(store.phase()).toBe('error');
    expect(store.loadError()?.message).toBe('no pipeline "x"');
  });

  it('opens a pipeline whose YAML does not parse with an empty canvas', async () => {
    const { store } = setup(pipelineOf(EMAILS, { document: null, validation: BROKEN }));
    await store.open(context, 'p');
    expect(store.unparsable()).toBe(true);
    expect(store.document().nodes).toEqual([]);
    expect(store.saveState()).toBe('draft');
  });

  it('guesses the ports of a pipe the agent does not know from the mappings', async () => {
    const { store } = setup(
      pipelineOf({
        nodes: [
          { id: 'a', pipe: 'acme:nope', inputs: { in: ['inputs.x'] }, outputs: { side: { discard: true } } },
          { id: 'b', pipe: 'std:map', inputs: { in: ['a.outputs.out'] } },
        ],
      }),
    );
    await store.open(context, 'p');
    const ports = store.portsByNode().get('a')!;
    expect(ports.known).toBe(false);
    expect(ports.inputs.map((port) => port.name)).toEqual(['in']);
    expect(ports.outputs.map((port) => port.name)).toEqual(['out', 'side']);
  });

  it('validates an edit after the debounce, and only the latest draft counts', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    const answers: Subject<Validation>[] = [];
    api.validate.mockImplementation(() => {
      const subject = new Subject<Validation>();
      answers.push(subject);
      return subject as never;
    });
    store.setParameter('mask', 'character', '#');
    expect(store.validating()).toBe(true);
    await tick(VALIDATE_DEBOUNCE_MS - 1);
    expect(api.validate).not.toHaveBeenCalled();
    await tick(1);
    expect(api.validate).toHaveBeenCalledTimes(1);
    store.setParameter('mask', 'preserveFirst', 2);
    await tick(VALIDATE_DEBOUNCE_MS);
    answers[0].next(BROKEN);
    answers[0].complete();
    await tick(0);
    expect(store.validation()).toEqual(OK);
    answers[1].next({ ...OK, warnings: [{ code: 'W_SCHEMA', severity: 'warning', message: 'w' }] });
    answers[1].complete();
    await tick(0);
    expect(store.warningCount()).toBe(1);
    expect(store.validating()).toBe(false);
  });

  it('says when it could not validate', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.validate.mockReturnValue(refuse(0, '', 'Could not reach the agent.') as never);
    await store.validateNow();
    expect(store.validationError()).toBe('Could not reach the agent.');
  });

  it('autosaves an edit as a draft with the hash it read, then is not dirty: the echo has other key order', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    store.addPipe(MAP);
    store.setParameter('map', 'expr', 'item');
    expect(store.saveState()).toBe('unsaved');
    await tick(AUTOSAVE_DEBOUNCE_MS);
    expect(api.save).toHaveBeenCalledTimes(1);
    const request = api.save.mock.calls[0][2];
    expect(request).toMatchObject({ ifHash: 'sha256-1', draft: true });
    expect(request.document!.nodes.at(-1)).toEqual({ id: 'map', pipe: 'std:map', parameters: { expr: 'item' } });
    expect(store.saveState()).toBe('draft');
    expect(store.hash()).toBe('sha256-2');
    await tick(AUTOSAVE_DEBOUNCE_MS * 5);
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('saves again when an edit was made while a save was out', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    const pending = new Subject<Pipeline>();
    api.save.mockReturnValueOnce(pending as never);
    store.setParameter('mask', 'character', '#');
    await tick(AUTOSAVE_DEBOUNCE_MS);
    expect(store.saveState()).toBe('saving');
    store.setParameter('mask', 'preserveFirst', 3);
    pending.next(pipelineOf(EMAILS, { hash: 'sha256-9', draft: true, validation: BROKEN }));
    pending.complete();
    await tick(0);
    expect(store.saveState()).toBe('unsaved');
    // The validation of the older document is not shown over the newer one.
    expect(store.errorCount()).toBe(0);
    await tick(AUTOSAVE_DEBOUNCE_MS);
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1][2].ifHash).toBe('sha256-9');
    expect(store.saveState()).toBe('draft');
  });

  it('keeps moved nodes through the layout route only, without touching the document', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    store.moveNodes(['mask'], 16, 8);
    expect(store.saveState()).toBe('saved');
    await tick(LAYOUT_DEBOUNCE_MS);
    expect(api.save).not.toHaveBeenCalled();
    expect(api.saveLayout).toHaveBeenCalledTimes(1);
    const layout = api.saveLayout.mock.calls[0] as unknown as [unknown, string, { nodes: Record<string, { x: number }> }];
    expect(Object.keys(layout[2].nodes).sort()).toEqual(['customers', 'emails', 'lowercase', 'mask']);
    await store.saveLayoutNow();
    expect(api.saveLayout).toHaveBeenCalledTimes(1);
  });

  it('stores small-screen positions beside the wide ones', async () => {
    const { store, api } = setup(pipelineOf(EMAILS, { layout: { nodes: { mask: { x: 800, y: 40 } } } }));
    await store.open(context, 'p');
    store.orientation.set('tb');
    store.autoLayout();
    await tick(LAYOUT_DEBOUNCE_MS);
    const sent = (api.saveLayout.mock.calls[0] as unknown as [unknown, string, { nodes: Record<string, Record<string, number>> }])[2];
    expect(sent.nodes['mask']).toMatchObject({ x: 800, y: 40, mx: expect.any(Number), my: expect.any(Number) });
  });

  it('undoes and redoes edits, merging the keystrokes of one field', async () => {
    const { store } = setup();
    await store.open(context, 'p');
    store.setParameter('mask', 'character', '#');
    store.setParameter('mask', 'character', '##');
    store.select(['mask']);
    store.deleteSelection();
    expect(store.document().nodes).toHaveLength(3);
    expect(store.selectedNodes().size).toBe(0);
    store.undo();
    expect(store.document().nodes).toHaveLength(4);
    store.undo();
    expect(store.document()).toEqual(EMAILS);
    expect(store.canUndo()).toBe(false);
    expect(store.saveState()).toBe('saved');
    store.redo();
    expect(store.document().nodes[3].parameters).toEqual({ character: '##' });
    expect(store.canRedo()).toBe(true);
    expect(store.announcement()).toBe('Redone.');
  });

  it('adds a node at a place, selects it, and finds free room for the next', async () => {
    const { store } = setup();
    await store.open(context, 'p');
    const free = store.nextFreePlace();
    const id = store.addPipe(QUERY, free);
    expect(id).toBe('query');
    expect([...store.selectedNodes()]).toEqual(['query']);
    expect(store.positions()['query']).toEqual({ x: Math.round(free.x / 8) * 8, y: Math.round(free.y / 8) * 8 });
    expect(store.nextFreePlace().x).toBeGreaterThan(free.x);
    expect(store.announcement()).toBe('Added DataTug query as node query.');
    store.orientation.set('tb');
    expect(store.nextFreePlace().y).toBeGreaterThan(0);
  });

  it('connects ports, announces why a connection is refused, and removes a selected edge', async () => {
    const { store } = setup();
    await store.open(context, 'p');
    const refused = store.connect({ node: 'mask', port: 'email' }, { node: 'emails', port: 'in' });
    expect(refused.ok).toBe(false);
    expect(store.announcement()).toContain('cycle');
    expect(store.canUndo()).toBe(false);
    store.connect({ node: 'emails', port: 'out' }, { node: 'mask', port: 'email' });
    expect(store.announcement()).toBe('Connected emails.out to mask.email. It replaced lowercase.outputs.text.');
    const edge = store.edges().find((candidate) => candidate.toNode === 'mask')!;
    store.selectEdge(edge.id);
    store.deleteSelection();
    expect(store.edges().some((candidate) => candidate.toNode === 'mask')).toBe(false);
    expect(store.selectedEdge()).toBeUndefined();
    store.disconnectEdge(store.edges()[0]);
    expect(store.edges()).toHaveLength(2);
  });

  it('renames a node with its position and selection, or says why it cannot', async () => {
    const { store } = setup(pipelineOf(EMAILS, { layout: { nodes: { mask: { x: 5, y: 6 } } } }));
    await store.open(context, 'p');
    store.select(['mask']);
    expect(store.renameNode('mask', 'emails')).toContain('already');
    expect(store.renameNode('mask', 'hide')).toBe('');
    expect(store.layout().nodes).toEqual({ hide: { x: 5, y: 6 } });
    expect(store.selectedNode()?.id).toBe('hide');
  });

  it('edits pipeline outputs and parameters', async () => {
    const { store } = setup();
    await store.open(context, 'p');
    store.exposeOutput('mask', 'rejected');
    expect(store.document().outputs).toHaveProperty('rejected', 'mask.outputs.rejected');
    expect(store.renamePipelineOutput('rejected', 'masked')).toContain('already');
    expect(store.renamePipelineOutput('rejected', ' ')).toBe('Give the output a name.');
    expect(store.renamePipelineOutput('rejected', 'bad')).toBe('');
    expect(Object.keys(store.document().outputs!)).toEqual(['masked', 'bad']);
    store.setPipelineOutput('bad', undefined);
    store.setPipelineParameter('country', { type: 'string' });
    store.setOutputControl('mask', 'rejected', undefined);
    expect(store.document().parameters).toEqual({ country: { type: 'string' } });
    expect(store.document().nodes[3]).not.toHaveProperty('outputs');
    expect(store.nodeOfSource('mask.outputs.email')).toBe('mask');
    expect(store.nodeOfSource('inputs.x')).toBeUndefined();
  });

  it('keeps selection in step: toggle, all, clear', async () => {
    const { store } = setup();
    await store.open(context, 'p');
    store.toggleSelected('mask');
    store.toggleSelected('emails');
    expect(store.selectedNode()).toBeUndefined();
    store.toggleSelected('emails');
    expect(store.selectedNode()?.id).toBe('mask');
    store.selectAll();
    expect(store.selectedNodes().size).toBe(4);
    store.clearSelection();
    expect(store.selectedNodes().size).toBe(0);
  });

  it('lists the findings with a one-click fix, marks the canvas, and the fix clears them', async () => {
    const { store, api } = setup(pipelineOf(brokenEmails(), { draft: true, validation: BROKEN }));
    await store.open(context, 'p');
    expect(store.saveState()).toBe('draft');
    expect(store.errorCount()).toBe(2);
    expect(store.markers().nodes.has('mask')).toBe(true);
    const [first] = store.problems();
    expect(first.fixes[0]?.label).toBe('Use lowercase.outputs.text');
    store.applyFix(first.fixes[0]);
    expect(store.announcement()).toBe('Fixed: Use lowercase.outputs.text.');
    await tick(VALIDATE_DEBOUNCE_MS);
    expect(api.validate).toHaveBeenCalledWith(context, 'p', { document: EMAILS });
    expect(store.errorCount()).toBe(0);
  });

  it('saves strictly on request: a valid pipeline stops being a draft', async () => {
    const { store, api } = setup(pipelineOf(EMAILS, { draft: true }));
    await store.open(context, 'p');
    expect(await store.save()).toBe(true);
    expect(api.save.mock.calls[0][2]).not.toHaveProperty('draft');
    expect(store.saveState()).toBe('saved');
    expect(store.announcement()).toBe('Pipeline saved.');
  });

  it('never loses edits on a refused save: they are kept as the draft and the findings shown', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    store.connect({ node: 'emails', port: 'out' }, { node: 'mask', port: 'email' });
    const edited = store.document();
    api.save.mockReturnValueOnce(refuse(400, 'INVALID_REQUEST', 'the pipeline does not validate', BROKEN) as never);
    expect(await store.save()).toBe(false);
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1][2]).toMatchObject({ draft: true, document: edited });
    expect(store.document()).toBe(edited);
    expect(store.saveRefused()).toBe(true);
    expect(store.saveState()).toBe('draft');
    store.setParameter('mask', 'character', '#');
    expect(store.saveRefused()).toBe(false);
  });

  it('stops saving on a conflict until the person chooses; keeping mine overwrites', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.save.mockReturnValueOnce(refuse(409, 'REVISION_CONFLICT', 'changed') as never);
    store.setParameter('mask', 'character', '#');
    await tick(AUTOSAVE_DEBOUNCE_MS);
    expect(store.saveState()).toBe('conflict');
    store.setParameter('mask', 'character', '+');
    await tick(AUTOSAVE_DEBOUNCE_MS * 2);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(await store.overwriteWithMine()).toBe(true);
    expect(api.save.mock.calls[1][2]).not.toHaveProperty('ifHash');
    expect(api.save.mock.calls[1][2].document!.nodes[3].parameters).toEqual({ character: '+' });
    expect(store.saveState()).toBe('draft');
  });

  it('drops the local edits when the person takes the other version', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.save.mockReturnValueOnce(refuse(409, 'REVISION_CONFLICT', 'changed') as never);
    store.setParameter('mask', 'character', '#');
    await tick(AUTOSAVE_DEBOUNCE_MS);
    await store.reloadTheirs();
    expect(store.document()).toEqual(EMAILS);
    expect(store.saveState()).toBe('saved');
  });

  it('turns read-only when the agent allows no writes, and reports another failure', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.save.mockReturnValueOnce(refuse(500, 'INTERNAL', 'disk full') as never);
    store.setParameter('mask', 'character', '#');
    await tick(AUTOSAVE_DEBOUNCE_MS);
    expect(store.saveState()).toBe('failed');
    expect(store.saveError()).toBe('disk full');
    api.save.mockReturnValueOnce(
      throwError(() => Object.assign(new PipelineApiError(403, 'ACCESS_DENIED', 'no writes'), {})) as never,
    );
    await store.saveDraft();
    expect(store.saveState()).toBe('read-only');
    store.setParameter('mask', 'character', '+');
    await tick(AUTOSAVE_DEBOUNCE_MS * 2);
    expect(api.save).toHaveBeenCalledTimes(2);
  });

  it('runs: saves first, follows the run to its end and reads the logs', async () => {
    const { store, api } = setup(pipelineOf(EMAILS, { draft: true }));
    await store.open(context, 'p');
    const started = await store.startRun({ environment: 'local', securityContextId: 'sc' });
    expect(started).toBe(true);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.startRun).toHaveBeenCalledWith(context, 'p', { environment: 'local', securityContextId: 'sc', previewLimit: 100 });
    await tick(0);
    expect(api.run).toHaveBeenCalledWith(context, 'customer-emails', 'run-1', { since: 0, wait: 20 });
    expect(store.run()?.state).toBe('completed');
    expect(store.running()).toBe(false);
    expect(store.logs()).toHaveLength(1);
    expect(store.runStateByNode().get('customers')?.recordsOut).toBe(5);
    expect(store.announcement()).toBe('Run completed in 10 ms.');
  });

  it('does not start a pipeline that does not save cleanly', async () => {
    const { store, api } = setup(pipelineOf(brokenEmails(), { draft: true, validation: BROKEN }));
    await store.open(context, 'p');
    api.save.mockReturnValueOnce(refuse(400, 'INVALID_REQUEST', 'does not validate', BROKEN) as never);
    expect(await store.startRun({ environment: 'local', securityContextId: 'sc' })).toBe(false);
    expect(api.startRun).not.toHaveBeenCalled();
    expect(store.runError()?.message).toContain('Fix the problems first');
  });

  it('shows the findings of a run the agent refused to start', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.startRun.mockReturnValueOnce(refuse(400, 'INVALID_REQUEST', 'not runnable', BROKEN) as never);
    expect(await store.startRun({ environment: 'local', securityContextId: 'sc' })).toBe(false);
    expect(store.runError()?.message).toBe('not runnable');
    expect(store.errorCount()).toBe(2);
  });

  it('announces where a run failed, and gives up following after three failed polls', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.run.mockReturnValueOnce(
      of(runOf('failed', 1, { error: { code: 'E_RUNTIME', message: 'boom', node: 'mask' } as never })),
    );
    await store.startRun({ environment: 'local', securityContextId: 'sc' });
    await tick(0);
    expect(store.announcement()).toBe('Run failed at node mask: boom');

    api.run.mockReturnValue(refuse(0, '', 'unreachable') as never);
    await store.startRun({ environment: 'local', securityContextId: 'sc' });
    await tick(5000);
    expect(api.run).toHaveBeenCalledTimes(4);
    expect(store.runLost()).toBe('Lost track of this run: unreachable');
    // The run is not known to go on: Run is usable again, and the run can be checked again.
    expect(store.running()).toBe(false);
    api.run.mockReturnValue(of(runOf('completed', 2)) as never);
    await store.checkRun();
    expect(store.runLost()).toBe('');
    expect(store.run()?.state).toBe('completed');
  });

  it('cancels a run that is going', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.run.mockReturnValue(new Subject<RunStatus>() as never);
    await store.startRun({ environment: 'local', securityContextId: 'sc' });
    expect(store.running()).toBe(true);
    await store.cancelRun();
    expect(api.cancelRun).toHaveBeenCalledWith(context, 'customer-emails', 'run-1');
    expect(store.run()?.state).toBe('cancelled');
    await store.cancelRun();
    expect(api.cancelRun).toHaveBeenCalledTimes(1);
  });

  it('opens the preview of a port, and says when rows are refused to an agent', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    await store.startRun({ environment: 'local', securityContextId: 'sc' });
    await tick(0);
    const target = { node: 'customers', port: 'records', direction: 'outputs' as const };
    await store.openPreview(target);
    expect(store.preview()).toMatchObject({ loading: false, preview: { records: 1 } });
    api.preview.mockReturnValueOnce(refuse(403, 'FIELD_PROTECTION_RAW_REFUSED', 'rows are not sent to agents') as never);
    await store.openPreview(target);
    expect(store.preview()).toMatchObject({ refused: true, error: 'rows are not sent to agents' });
    store.closePreview();
    expect(store.preview()).toBeUndefined();
  });

  it('sends an edit still waiting for its autosave when the designer is left, and validates no more', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    store.setParameter('mask', 'character', '#');
    expect(store.unsavedWork()).toBe(true);
    store.destroy();
    await tick(0);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0][2]).toMatchObject({ draft: true, ifHash: 'sha256-1' });
    expect(api.save.mock.calls[0][2].document!.nodes.find((n) => n.id === 'mask')?.parameters).toMatchObject({
      character: '#',
    });
    await tick(AUTOSAVE_DEBOUNCE_MS * 2);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.validate).not.toHaveBeenCalled();
  });

  it('lets a save on its way finish after the designer is left, and keeps moved nodes too', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    const pending = new Subject<Pipeline>();
    api.save.mockReturnValueOnce(pending as never);
    store.setParameter('mask', 'character', '#');
    await tick(AUTOSAVE_DEBOUNCE_MS);
    store.destroy();
    pending.next(pipelineOf(EMAILS, { hash: 'sha256-9', draft: true }));
    pending.complete();
    await tick(0);
    expect(store.unsavedWork()).toBe(false);
  });

  it('keeps nodes moved just before the designer is left', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    store.moveNodes(['mask'], 16, 8);
    store.destroy();
    await tick(0);
    expect(api.saveLayout).toHaveBeenCalledTimes(1);
  });

  it('counts edits held back by a conflict as unsaved work, which a flush cannot send', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.save.mockReturnValueOnce(refuse(409, 'REVISION_CONFLICT', 'changed') as never);
    store.setParameter('mask', 'character', '#');
    await tick(AUTOSAVE_DEBOUNCE_MS);
    expect(store.saveState()).toBe('conflict');
    expect(await store.flush()).toBe(false);
    expect(store.unsavedWork()).toBe(true);
  });

  it('keeps a failed save as unsaved work until the agent takes it', async () => {
    const { store, api } = setup();
    await store.open(context, 'p');
    api.save.mockReturnValueOnce(refuse(500, 'INTERNAL', 'disk full') as never);
    store.setParameter('mask', 'character', '#');
    expect(await store.flush()).toBe(false);
    expect(store.saveState()).toBe('failed');
    expect(store.unsavedWork()).toBe(true);
    expect(await store.flush()).toBe(true);
    expect(store.unsavedWork()).toBe(false);
  });

  it('sends what waits for one pipeline before opening another, and drops the answer of an older open', async () => {
    const { store, api } = setup();
    await store.open(context, 'a');
    store.setParameter('mask', 'character', '#');
    await store.open(context, 'b');
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0][1]).toBe('a');

    const slow = new Subject<Pipeline>();
    api.get.mockReturnValueOnce(slow as never);
    const first = store.open(context, 'c');
    api.get.mockReturnValueOnce(of(pipelineOf(MASK_ONLY, { hash: 'sha256-d' })) as never);
    await store.open(context, 'd');
    slow.next(pipelineOf(EMAILS, { hash: 'sha256-c' }));
    slow.complete();
    await first;
    expect(store.pipelineId()).toBe('d');
    expect(store.hash()).toBe('sha256-d');
  });
});

describe('canonicalJson', () => {
  it('orders the keys of every object and keeps the order of lists', () => {
    expect(canonicalJson({ b: [{ d: 1, c: 2 }, 3], a: null })).toBe('{"a":null,"b":[{"c":2,"d":1},3]}');
    expect(canonicalJson(MASK)).toBe(canonicalJson({ ...MASK }));
  });
});
