import { TestBed } from '@angular/core/testing';
import { Subject, of } from 'rxjs';
import { PipelinesApiService } from '../pipelines-api.service';
import type { Pipeline, Problem, Validation } from '../pipelines.models';
import { BROKEN, EMAILS, LIBRARY, OK, brokenEmails, pipelineOf } from '../testing/pipelines-fixtures';
import { PipelineDesignerStore } from './pipeline-designer.store';
import { PipelineProblemsComponent } from './pipeline-problems.component';

async function setup(pipeline: Pipeline) {
  const validated = new Subject<Validation>();
  const api = {
    library: () => of(LIBRARY),
    get: () => of(pipeline),
    validate: vi.fn(() => validated.asObservable()),
    save: vi.fn(() => new Subject()),
  };
  await TestBed.configureTestingModule({
    imports: [PipelineProblemsComponent],
    providers: [PipelineDesignerStore, { provide: PipelinesApiService, useValue: api }],
  }).compileComponents();
  const store = TestBed.inject(PipelineDesignerStore);
  await store.open({ agentStoreId: 'localhost:8989', project: 'demo' }, 'customer-emails');
  const fixture = TestBed.createComponent(PipelineProblemsComponent);
  await fixture.whenStable();
  return { fixture, store, api, validated, el: fixture.nativeElement as HTMLElement };
}

describe('PipelineProblemsComponent', () => {
  afterEach(() => TestBed.inject(PipelineDesignerStore).destroy());

  it('lists each finding with its code, place, line and hint', async () => {
    const { el } = await setup(pipelineOf(brokenEmails(), { draft: true, validation: BROKEN }));
    const rows = [...el.querySelectorAll('[data-testid="problem"]')];
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('data-severity')).toBe('error');
    expect(rows[0].textContent).toContain('has no output "txt"');
    expect(rows[0].textContent).toContain('E_REF');
    expect(rows[0].textContent).toContain('mask.email');
    expect(rows[0].textContent).toContain('line 15');
    expect(rows[0].querySelector('.hint')?.textContent).toBe('did you mean `lowercase.outputs.text`?');
  });

  it('applies the hint in one click; the list empties when the agent answers, with no manual repaint', async () => {
    const { el, store, fixture, validated, api } = await setup(pipelineOf(brokenEmails(), { draft: true, validation: BROKEN }));
    const fix = el.querySelector<HTMLButtonElement>('[data-testid="problem-fix"]')!;
    expect(fix.textContent?.trim()).toBe('Use lowercase.outputs.text');
    fix.click();
    expect(store.document()).toEqual(EMAILS);
    void store.validateNow();
    expect(api.validate).toHaveBeenCalled();
    validated.next(OK);
    validated.complete();
    await fixture.whenStable();
    expect(el.querySelectorAll('[data-testid="problem"]')).toHaveLength(0);
    expect(el.querySelector('[data-testid="no-problems"]')?.textContent).toContain('ready to run');
  });

  it('reveals the node of a finding and shows its line on request', async () => {
    const { el, fixture } = await setup(pipelineOf(brokenEmails(), { draft: true, validation: BROKEN }));
    const revealed: string[] = [];
    const lines: Problem[] = [];
    fixture.componentInstance.reveal.subscribe((node) => revealed.push(node));
    fixture.componentInstance.showLine.subscribe((problem) => lines.push(problem));
    const [node, line] = el.querySelectorAll<HTMLButtonElement>('[data-testid="problem"] .meta button');
    node.click();
    line.click();
    expect(revealed).toEqual(['mask']);
    expect(lines[0].line).toBe(15);
  });

  it('says a refused save kept the edits as a draft', async () => {
    const { el, store, fixture } = await setup(pipelineOf(brokenEmails(), { draft: true, validation: BROKEN }));
    store.saveRefused.set(true);
    await fixture.whenStable();
    expect(el.querySelector('[data-testid="save-refused"]')?.textContent).toContain('kept as a draft');
  });

  it('says so when there is nothing to check or the agent could not be asked', async () => {
    const { el, store, fixture } = await setup(pipelineOf({ nodes: [] }));
    expect(el.querySelector('[data-testid="no-problems"]')?.textContent).toContain('Nothing to check yet');
    store.validationError.set('Could not reach the agent.');
    await fixture.whenStable();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Could not validate: Could not reach the agent.');
    expect(el.querySelector('[data-testid="no-problems"]')).toBeNull();
  });
});
