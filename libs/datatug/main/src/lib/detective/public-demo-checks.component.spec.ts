import { TestBed } from '@angular/core/testing';
import {
  Component,
  inject,
  InjectionToken,
  provideZonelessChangeDetection,
} from '@angular/core';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { PublicDemoChecksComponent } from './public-demo-checks.component';
import { PublicDemoChecksService } from './public-demo-checks.service';
import { CheckDefinition } from './models';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import { IProjectRef } from '../core/project-context';
import { githubProjectMatcher } from '../routes/github-project-routes';
import { savedQueryIsMissing } from '../routes/project-query-exists.guard';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';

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
  const lifecycle = { manage: vi.fn() };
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
    expect(
      fixture.nativeElement.querySelector('.check-detail-manage-action'),
    ).not.toBeNull();
    await (
      fixture.componentInstance as unknown as { manageCheck(): Promise<void> }
    ).manageCheck();
    expect(lifecycle.manage).toHaveBeenCalledWith(
      DEMO_PROJECT_REF,
      { kind: 'check', id: sample.id },
      sample.title,
      { scopeCurrent: expect.any(Function) },
    );
  });
  it('does not manage old demo content under a newly selected project before effects run', async () => {
    service.load.mockResolvedValue([sample]);
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    fixture.componentRef.setInput('checkId', sample.id);
    await fixture.whenStable();
    fixture.componentRef.setInput('project', {
      ...DEMO_PROJECT_REF,
      branch: 'different',
    });
    await (
      fixture.componentInstance as unknown as { manageCheck(): Promise<void> }
    ).manageCheck();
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
    expect(
      fixture.nativeElement.querySelector('[role=status]')?.textContent,
    ).toContain('Loading public Checks');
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
      {
        ...sample,
        id: 'older',
        title: 'Alpha older',
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        ...sample,
        id: 'newer',
        title: 'Zeta newer',
        createdAt: '2026-02-01T00:00:00Z',
      },
    ]);
    const fixture = TestBed.createComponent(PublicDemoChecksComponent);
    fixture.componentRef.setInput('project', DEMO_PROJECT_REF);
    fixture.componentRef.setInput('noticeParagraphs', ['Custom demo text.']);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(
      el.querySelector('sneat-datatug-demo-notice')?.textContent,
    ).toContain('Public demo');
    expect(
      el.querySelector('sneat-datatug-demo-notice')?.textContent,
    ).toContain('Custom demo text.');
    expect(el.querySelector('sneat-datatug-list-card')).not.toBeNull();
    const titles = () =>
      [...el.querySelectorAll('ion-item h2')].map((e) => e.textContent?.trim());
    expect(titles()).toEqual([
      'Alpha older',
      'Customer coverage',
      'Zeta newer',
    ]);
    expect(
      el.querySelector('[data-testid=check-targets]')?.textContent,
    ).toContain('demodb/customers');
    expect(
      el.querySelector('[data-testid=check-expectations]')?.textContent,
    ).toContain('row count = 59');
    const page = fixture.componentInstance as unknown as {
      sort: { set(v: string): void };
      direction: { set(v: string): void };
      filter: { set(v: string): void };
    };
    page.sort.set('newest');
    page.direction.set('desc');
    await fixture.whenStable();
    expect(titles()).toEqual([
      'Zeta newer',
      'Alpha older',
      'Customer coverage',
    ]);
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

const CHECK_LINK_PROJECT = new InjectionToken<IProjectRef>(
  'check-link-project',
);
@Component({
  imports: [PublicDemoChecksComponent],
  template:
    '<sneat-public-demo-checks [project]="project" [checkId]="checkId" />',
})
class PublicCheckRouteHost {
  readonly project = inject(CHECK_LINK_PROJECT);
  readonly checkId =
    inject(ActivatedRoute).snapshot.paramMap.get('checkId') || undefined;
}
@Component({
  template: '<output data-testid="routed-query-id">{{ id }}</output>',
})
class QueryIdentityRouteProbe {
  readonly id = inject(ActivatedRoute).snapshot.queryParamMap.get('id');
}
@Component({ template: '<h1>Query not found</h1>' })
class MissingQueryRouteProbe {}

// This exercises the actual nested project matcher and saved-query existence
// guard. The final probe owns no read/execution permissions or fake query API.
describe('public Check saved-query navigation', () => {
  const queryID = 'demodb/chinook-customer-inventory';
  const linked: CheckDefinition = {
    ...sample,
    id: 'chinook-customer-coverage',
    steps: [
      {
        id: 'customers',
        kind: 'query',
        queryId: queryID,
        validators: sample.steps[0]?.validators,
      },
    ],
  };
  const cases: {
    name: string;
    ref: IProjectRef;
    selectors: Record<string, string>;
  }[] = [
    { name: 'default demo', ref: DEMO_PROJECT_REF, selectors: {} },
    {
      name: 'pinned project ref',
      ref: {
        ...DEMO_PROJECT_REF,
        projectId: `${DEMO_PROJECT_REF.projectId}@release-one`,
      },
      selectors: { ref: 'release-one' },
    },
    {
      name: 'authenticated API branch',
      ref: { ...DEMO_PROJECT_REF, projectApi: 'cloud', branch: 'release-one' },
      selectors: { projectApi: 'cloud', branch: 'release-one' },
    },
  ];
  const base =
    '/project/github.com/datatug/datatug-demo-project/demo-project-1/-';
  async function routed(ref: IProjectRef) {
    TestBed.resetTestingModule();
    const hasQuery = vi.fn((_project: string, id: string) =>
      of(id === queryID),
    );
    await TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          {
            matcher: githubProjectMatcher,
            children: [
              { path: 'checks', component: PublicCheckRouteHost },
              { path: 'checks/:checkId', component: PublicCheckRouteHost },
              {
                path: 'query',
                canMatch: [savedQueryIsMissing],
                children: [{ path: '**', component: MissingQueryRouteProbe }],
              },
              {
                path: 'query',
                children: [{ path: '**', component: QueryIdentityRouteProbe }],
              },
            ],
          },
        ]),
        { provide: CHECK_LINK_PROJECT, useValue: ref },
        {
          provide: PublicDemoChecksService,
          useValue: { load: vi.fn(async () => [linked]), run: vi.fn() },
        },
        { provide: ProjectLifecycleService, useValue: { manage: vi.fn() } },
        { provide: GithubProjectReaderService, useValue: { hasQuery } },
      ],
    }).compileComponents();
    return {
      harness: await RouterTestingHarness.create(),
      router: TestBed.inject(Router),
      hasQuery,
    };
  }
  it.each(cases)(
    'opens the exact saved query from the rendered $name Check and survives cold arrival',
    async ({ ref, selectors }) => {
      const h = await routed(ref);
      const query = new URLSearchParams(selectors).toString();
      await h.harness.navigateByUrl(
        `${base}/checks?${query}`,
        PublicCheckRouteHost,
      );
      await h.harness.fixture.whenStable();
      h.harness.routeNativeElement
        ?.querySelector<HTMLElement>('ion-item[detail]')
        ?.click();
      await vi.waitFor(() =>
        expect(new URL(h.router.url, 'https://navigation.test').pathname).toBe(
          `${base}/checks/${linked.id}`,
        ),
      );
      await h.harness.fixture.whenStable();
      const link =
        h.harness.routeNativeElement?.querySelector<HTMLAnchorElement>(
          `[data-public-check="${linked.id}"] a`,
        );
      if (!link)
        throw new Error('The saved query reference has no rendered link.');
      expect(link.textContent?.trim()).toBe(queryID);
      const href = link.getAttribute('href');
      if (!href)
        throw new Error('The saved query reference has no destination.');
      const target = new URL(href, 'https://navigation.test');
      expect(decodeURIComponent(target.pathname)).toBe(
        `${base}/query/${queryID}`,
      );
      expect(Object.fromEntries(target.searchParams)).toEqual({
        ...selectors,
        id: queryID,
      });
      expect(target.pathname).not.toContain('%252F');
      link.click();
      await vi.waitFor(() => expect(h.router.url).toBe(href));
      await h.harness.fixture.whenStable();
      expect(
        h.harness.routeNativeElement?.querySelector(
          '[data-testid="routed-query-id"]',
        )?.textContent,
      ).toBe(queryID);
      // A new router has no prior query/Check state. The real existence guard
      // must receive the unchanged folder-qualified identity on cold arrival.
      const cold = await routed(ref);
      await cold.harness.navigateByUrl(href, QueryIdentityRouteProbe);
      expect(
        cold.harness.routeNativeElement?.querySelector(
          '[data-testid="routed-query-id"]',
        )?.textContent,
      ).toBe(queryID);
      // This harness uses Angular's default serializer, which leaves ref in
      // the query. Such an unverified qualifier cannot prove absence; the
      // owning guard spec separately verifies the production matrix-ref read.
      if (ref.projectApi || selectors['ref'])
        expect(cold.hasQuery).not.toHaveBeenCalled();
      else expect(cold.hasQuery).toHaveBeenCalledWith(ref.projectId, queryID);
    },
  );
});
