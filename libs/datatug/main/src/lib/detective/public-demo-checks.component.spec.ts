import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { PublicDemoChecksComponent } from './public-demo-checks.component';
import { PublicDemoChecksService } from './public-demo-checks.service';
import { CheckDefinition } from './models';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';

const sample: CheckDefinition = {
  id: 'customers',
  title: 'Customer coverage',
  version: 1,
  inputs: [],
  steps: [
    {
      id: 'customers',
      kind: 'query',
      queryId: 'demodb/customers',
      validators: [
        {
          id: 'count',
          kind: 'row-count',
          scope: 'set',
          severity: 'error',
          expected: { type: 'integer', value: '59' },
        },
      ],
    },
  ],
};

describe('public Checks page states', () => {
  const service = { load: vi.fn(), run: vi.fn() };
  const lifecycle = {manage: vi.fn()};
  beforeEach(() => {
    vi.resetAllMocks();
    TestBed.configureTestingModule({
      imports: [PublicDemoChecksComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: PublicDemoChecksService, useValue: service },
        { provide: ProjectLifecycleService, useValue: lifecycle },
      ],
    });
  });
  it('opens demo Check management through the shared Fork boundary', async () => {
    service.load.mockResolvedValue([sample]);
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    fixture.componentRef.setInput('checkId', sample.id);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('.check-detail-manage-action')).not.toBeNull();
    await (fixture.componentInstance as unknown as {manageCheck(): Promise<void>}).manageCheck();
    expect(lifecycle.manage).toHaveBeenCalledWith(DEMO_PROJECT_REF, {kind: 'check', id: sample.id}, sample.title, {scopeCurrent: expect.any(Function)});
  });
  it('does not manage old demo content under a newly selected project before effects run', async () => {
    service.load.mockResolvedValue([sample]);
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    fixture.componentRef.setInput('checkId', sample.id);
    await fixture.whenStable();
    fixture.componentRef.setInput('project', {...DEMO_PROJECT_REF, branch: 'different'});
    await (fixture.componentInstance as unknown as {manageCheck(): Promise<void>}).manageCheck();
    expect(lifecycle.manage).not.toHaveBeenCalled();
  });
  it('renders asynchronous definitions without a follow-up user interaction', async () => {
    let resolve!: (checks: CheckDefinition[]) => void;
    service.load.mockReturnValue(
      new Promise<CheckDefinition[]>((done) => {
        resolve = done;
      }),
    );
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=status]')?.textContent).toContain(
      'Loading public Checks',
    );
    resolve([sample]);
    await Promise.resolve();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Customer coverage');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Loading public Checks',
    );
  });
  it('lists checks in a list card with what each one checks, a notice, and a name/date sort', async () => {
    service.load.mockResolvedValue([
      sample,
      { ...sample, id: 'older', title: 'Alpha older', createdAt: '2026-01-01T00:00:00Z' },
      { ...sample, id: 'newer', title: 'Zeta newer', createdAt: '2026-02-01T00:00:00Z' },
    ]);
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    fixture.componentRef.setInput('noticeParagraphs', ['Custom demo text.']);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('sneat-datatug-demo-notice')?.textContent).toContain('Public demo');
    expect(el.querySelector('sneat-datatug-demo-notice')?.textContent).toContain('Custom demo text.');
    expect(el.querySelector('sneat-datatug-list-card')).not.toBeNull();
    const titles = () => [...el.querySelectorAll('ion-item h2')].map((e) => e.textContent?.trim());
    expect(titles()).toEqual(['Alpha older', 'Customer coverage', 'Zeta newer']);
    expect(el.querySelector('[data-testid=check-targets]')?.textContent).toContain('demodb/customers');
    expect(el.querySelector('[data-testid=check-expectations]')?.textContent).toContain('row count = 59');
    const page = fixture.componentInstance as unknown as {
      sort: { set(v: string): void };
      direction: { set(v: string): void };
      filter: { set(v: string): void };
    };
    page.sort.set('newest');
    page.direction.set('desc');
    await fixture.whenStable();
    expect(titles()).toEqual(['Zeta newer', 'Alpha older', 'Customer coverage']);
    page.filter.set('zeta');
    await fixture.whenStable();
    expect(titles()).toEqual(['Zeta newer']);
  });
  it('shows empty, not-found and unsupported states', async () => {
    service.load.mockResolvedValue([]);
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'No public Checks have been published',
    );
    fixture.componentRef.setInput('checkId', 'missing');
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'This Check was not found',
    );
  });
  it('shows a load error and supports retry', async () => {
    service.load
      .mockRejectedValueOnce(new Error('GitHub unavailable'))
      .mockResolvedValueOnce([sample]);
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('GitHub unavailable');
    fixture.nativeElement.querySelector('ion-button').click();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Customer coverage');
  });
  it('blocks duplicate runs and discards a result after changing Check', async () => {
    service.load.mockResolvedValue([sample]);
    let reject!: (error: Error) => void;
    service.run.mockReturnValue(
      new Promise((_, failed) => {
        reject = failed;
      }),
    );
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    fixture.componentRef.setInput('checkId', 'customers');
    await fixture.whenStable();
    const component = fixture.componentInstance as unknown as {
      run(): Promise<void>;
      busy(): boolean;
      error(): string;
    };
    const run = component.run();
    await component.run();
    expect(service.run).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('checkId', 'missing');
    fixture.detectChanges();
    reject(new Error('old execution failed'));
    await run;
    expect(component.error()).toBe('');
    expect(component.busy()).toBe(false);
  });
});
