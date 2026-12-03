import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { PipelinesApiService } from '../pipelines-api.service';
import type { Pipeline, PipelineDocument } from '../pipelines.models';
import { EMAILS, LIBRARY, PYTHON, pipelineOf } from '../testing/pipelines-fixtures';
import { PipelineDesignerStore } from './pipeline-designer.store';
import { PipelineInspectorComponent } from './pipeline-inspector.component';

async function setup(document: PipelineDocument = EMAILS, select?: string, extra: Partial<Pipeline> = {}) {
  const api = {
    library: () => of(LIBRARY),
    get: () => of(pipelineOf(document, extra)),
    validate: () => new Subject(),
    save: () => new Subject(),
    saveLayout: () => new Subject(),
  };
  await TestBed.configureTestingModule({
    imports: [PipelineInspectorComponent],
    providers: [PipelineDesignerStore, { provide: PipelinesApiService, useValue: api }],
  }).compileComponents();
  const store = TestBed.inject(PipelineDesignerStore);
  await store.open({ agentStoreId: 'localhost:8989', project: 'demo' }, 'customer-emails');
  if (select) store.select([select]);
  const fixture = TestBed.createComponent(PipelineInspectorComponent);
  fixture.componentRef.setInput('queryIds', ['customers/all-customers', 'orders/recent']);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement = HTMLElement>(selector: string) => el.querySelector<T>(selector)!;
  const set = async (target: HTMLElement, value: string, event = 'input') => {
    (target as HTMLInputElement).value = value;
    target.dispatchEvent(new Event(event));
    await fixture.whenStable();
  };
  const click = async (target: HTMLElement) => {
    target.click();
    await fixture.whenStable();
  };
  const node = (id: string) => store.document().nodes.find((candidate) => candidate.id === id)!;
  return { fixture, store, el, q, set, click, node };
}

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === text)!;

describe('PipelineInspectorComponent: a node', () => {
  afterEach(() => TestBed.inject(PipelineDesignerStore).destroy());

  it('shows the contract of the pipe: reference, kind, ports with their kinds, optional ones marked', async () => {
    const { el } = await setup(EMAILS, 'mask');
    expect(el.querySelector('header')?.textContent).toContain('./pipes/mask-email');
    const ports = [...el.querySelectorAll('.port')].map((port) => [...port.querySelectorAll('.rowline:first-child > *')].map((part) => part.textContent?.trim()).join(' | '));
    expect(ports).toEqual(['email | values', 'email | values', 'rejected | records · optional']);
    expect(el.querySelectorAll('.port.opt')).toHaveLength(1);
    expect(el.textContent).toContain('pipeline output masked');
  });

  it('generates a field per parameter and writes what is typed into the document', async () => {
    const { el, q, set, node } = await setup(EMAILS, 'mask');
    expect([...el.querySelectorAll('sneat-datatug-parameter-field')].map((field) => field.getAttribute('data-testid'))).toEqual([
      'param-character',
      'param-preserveFirst',
    ]);
    await set(q('[data-testid="param-preserveFirst"] input'), '3');
    expect(node('mask').parameters).toEqual({ preserveFirst: 3 });
    await set(q('[data-testid="param-preserveFirst"] input'), '12');
    expect(q('[data-testid="param-preserveFirst"] [role="alert"]').textContent).toBe('Must be at most 8.');
  });

  it('shows what the agent found wrong beside the parameter it is about', async () => {
    const { store, fixture, q } = await setup(EMAILS, 'mask');
    store.validation.set({
      ok: false,
      errors: [{ code: 'E_PARAM', severity: 'error', message: 'character: must be one character', node: 'mask', path: 'nodes.mask.parameters.character' }],
      warnings: [],
    });
    await fixture.whenStable();
    expect(q('[data-testid="param-character"] [role="alert"]').textContent).toBe('character: must be one character');
  });

  it('lists a parameter the pipe does not declare, with a way to remove it', async () => {
    const document = { nodes: [{ id: 'mask', pipe: './pipes/mask-email', parameters: { nope: 1 } }] };
    const { el, click, node } = await setup(document, 'mask');
    expect(el.textContent).toContain('Not parameters of this pipe');
    await click(button(el, 'Remove'));
    expect(node('mask')).not.toHaveProperty('parameters');
  });

  it('renames the node, and says why a name cannot be used', async () => {
    const { q, set, store, el } = await setup(EMAILS, 'mask');
    await set(q('[data-testid="inspector-node-id"]'), 'emails', 'change');
    expect(el.querySelector('header [role="alert"]')?.textContent).toContain('already');
    await set(q('[data-testid="inspector-node-id"]'), 'hide', 'change');
    expect(store.selectedNode()?.id).toBe('hide');
    expect(store.document().outputs).toEqual({ masked: 'hide.outputs.email' });
  });

  it('disconnects an input, exposes an output and discards one', async () => {
    const { el, click, node, store, q } = await setup(EMAILS, 'mask');
    await click(q('[data-testid="expose-rejected"]'));
    expect(store.document().outputs).toHaveProperty('rejected', 'mask.outputs.rejected');
    await click(button(el, 'Keep'));
    expect(node('mask')).not.toHaveProperty('outputs');
    await click(button(el, 'Discard'));
    expect(node('mask').outputs).toEqual({ email: { discard: true } });
    await click(q('[aria-label="Disconnect lowercase.outputs.text from email"]'));
    expect(node('mask')).not.toHaveProperty('inputs');
    expect(el.textContent).toContain('Not connected: it needs a producer.');
  });

  it('goes to the node an input reads from', async () => {
    const { el, fixture, click } = await setup(EMAILS, 'mask');
    const revealed: string[] = [];
    fixture.componentInstance.reveal.subscribe((id) => revealed.push(id));
    await click(button(el, 'lowercase.outputs.text'));
    expect(revealed).toEqual(['lowercase']);
  });

  it('shows secrets as references only', async () => {
    const document = {
      nodes: [{ id: 'mask', pipe: './pipes/mask-email', secrets: { apiKey: { $secret: 'crm/api-key' } } }],
    };
    const { q } = await setup(document, 'mask');
    const secrets = q('[data-testid="inspector-secrets"]');
    expect(secrets.textContent).toContain('apiKey');
    expect(secrets.textContent).toContain('crm/api-key');
    expect(secrets.textContent).toContain('never shown here');
    expect(secrets.querySelector('input')).toBeNull();
  });

  it('says why this agent will not run a pipe, with the flag to restart it with, copyable', async () => {
    const document = { nodes: [{ id: 'score', pipe: PYTHON.ref }] };
    const { q, click } = await setup(document, 'score');
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => (written.push(text), Promise.resolve()) },
    });
    const notice = q('[data-testid="inspector-availability"]');
    expect(notice.textContent).toContain('This agent will not run this pipe');
    expect(notice.textContent).toContain('this agent runs no python pipes');
    expect(notice.textContent).toContain('--allow-pipes=python:pipes/score/score.py');
    await click(notice.querySelector('button')!);
    expect(written).toEqual(['--allow-pipes=python:pipes/score/score.py']);
    expect(notice.querySelector('button')?.textContent).toContain('Copied');
  });

  it('says so for a pipe the agent does not know', async () => {
    const { el } = await setup({ nodes: [{ id: 'a', pipe: 'acme:nope' }] }, 'a');
    expect(el.textContent).toContain('Unknown pipe');
  });
});

describe('PipelineInspectorComponent: the query source node', () => {
  afterEach(() => TestBed.inject(PipelineDesignerStore).destroy());

  it('chooses a saved query of the project, keeping the one the node names when it is no longer listed', async () => {
    const document = { nodes: [{ id: 'customers', pipe: 'builtin:datatug/query', parameters: { query: 'gone/query' } }] };
    const { el, q, set, node } = await setup(document, 'customers');
    expect([...el.querySelectorAll('[data-testid="query-select"] option')].map((o) => o.textContent)).toEqual([
      'Choose a query',
      'gone/query',
      'customers/all-customers',
      'orders/recent',
    ]);
    await set(q('[data-testid="query-select"]'), 'orders/recent', 'change');
    expect(node('customers').parameters).toEqual({ query: 'orders/recent' });
    // The source chooser owns query/tugql/sql; `database` belongs to inline TugQL.
    expect([...el.querySelectorAll('sneat-datatug-parameter-field')].map((f) => f.getAttribute('data-testid'))).toEqual([
      'param-environment',
      'param-limit',
    ]);
  });

  it('switches to inline TugQL: the saved query is dropped and the database can be named', async () => {
    const { q, set, click, node, el } = await setup(EMAILS, 'customers');
    await click(q('[data-testid="query-source-inline"]'));
    expect(node('customers').parameters).toEqual({ limit: 5 });
    expect(q('[data-testid="query-source-inline"]').getAttribute('aria-checked')).toBe('true');
    await set(q('[data-testid="query-tugql"]'), 'from:\n  name: Customer');
    expect(node('customers').parameters).toEqual({ limit: 5, tugql: 'from:\n  name: Customer' });
    expect(el.querySelector('[data-testid="param-database"]')).not.toBeNull();
    await click(button(el, 'Saved query'));
    expect(node('customers').parameters).toEqual({ limit: 5 });
    expect(el.querySelector('[data-testid="query-select"]')).not.toBeNull();
  });

  it('warns that inline SQL is not run and removes it on request', async () => {
    const document = { nodes: [{ id: 'q', pipe: 'builtin:datatug/query', parameters: { sql: 'select 1' } }] };
    const { el, click, node } = await setup(document, 'q');
    expect(el.textContent).toContain('Inline SQL is not run by the agent');
    await click(button(el, 'Remove it'));
    expect(node('q')).not.toHaveProperty('parameters');
  });
});

describe('PipelineInspectorComponent: the pipeline', () => {
  afterEach(() => TestBed.inject(PipelineDesignerStore).destroy());

  it('lists the outputs of the pipeline; they can be renamed and removed', async () => {
    const { q, set, click, store, el } = await setup();
    const outputs = q('[data-testid="pipeline-outputs"]');
    expect(outputs.textContent).toContain('mask.outputs.email');
    await set(outputs.querySelector('input')!, 'emails', 'change');
    expect(store.document().outputs).toEqual({ emails: 'mask.outputs.email' });
    await click(q('[aria-label="Remove output emails"]'));
    expect(store.document().outputs).toBeUndefined();
    expect(el.textContent).toContain('None yet.');
  });

  it('lists the inputs the pipeline reads', async () => {
    const { el } = await setup({ nodes: [{ id: 'a', pipe: 'std:map', inputs: { in: ['inputs.orders'] } }] });
    expect(el.textContent).toContain('inputs.orders');
  });

  it('declares pipeline parameters with a type, a default and required, validating the name', async () => {
    const { q, set, click, store, el } = await setup();
    const name = q<HTMLInputElement>('[data-testid="new-parameter-name"]');
    await set(name, '9lives');
    await click(q('[data-testid="add-parameter"]'));
    expect(el.textContent).toContain('Start with a letter');
    await set(name, 'limit');
    await click(q('[data-testid="add-parameter"]'));
    expect(store.document().parameters).toEqual({ limit: { type: 'string' } });
    await set(q('[data-testid="new-parameter-name"]'), 'limit');
    await click(q('[data-testid="add-parameter"]'));
    expect(el.textContent).toContain('"limit" is already a parameter.');

    await set(q('[aria-label="Type of limit"]'), 'integer', 'change');
    await set(q('[aria-label="Default of limit"]'), '10', 'change');
    const required = q<HTMLInputElement>('[data-testid="pipeline-parameters"] input[type="checkbox"]');
    required.checked = true;
    required.dispatchEvent(new Event('change'));
    expect(store.document().parameters).toEqual({ limit: { type: 'integer', default: 10, required: true } });
    await click(q('[aria-label="Remove parameter limit"]'));
    expect(store.document().parameters).toBeUndefined();
  });

  it('offers to delete several selected nodes at once', async () => {
    const { store, fixture, el, click } = await setup();
    store.select(['mask', 'lowercase']);
    await fixture.whenStable();
    expect(el.querySelector('h2')?.textContent).toBe('2 nodes selected');
    await click(button(el, 'Delete 2 nodes'));
    expect(store.document().nodes.map((n) => n.id)).toEqual(['customers', 'emails']);
  });
});
