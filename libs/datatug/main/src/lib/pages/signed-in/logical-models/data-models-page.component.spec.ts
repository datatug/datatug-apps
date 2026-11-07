import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, Subject, finalize, of, throwError } from 'rxjs';
import { DataModelsPageComponent } from './data-models-page.component';
import {
  NativeDataModelsService,
  MEANINGGRAPH_CATALOG_FETCH,
  MEANINGGRAPH_CATALOG_PIN,
  type DataModelDetail,
  type DataModelSummary,
} from '../../../logical-models/native-data-models.service';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import {
  modelAST,
  nativeFixture,
} from '../../../logical-models/native-data-models.spec-helper';
import { IProjectRef } from '../../../core/project-context';
import { githubProjectMatcher } from '../../../routes/github-project-routes';

const COMMIT_A = 'a'.repeat(40);
const COMMIT_B = 'b'.repeat(40);
const summary: DataModelSummary = {
  id: 'chinook',
  title: 'Chinook',
  address: 'modelspec://github.com/demo-db/chinook/chinook',
  revisionId: 'c'.repeat(64),
  commit: COMMIT_A,
  moduleId: 'github.com/demo-db/chinook/chinook',
  moduleVersion: '1.0.0',
};
const detail: DataModelDetail = {
  ...summary,
  records: [
    {
      name: 'Invoice',
      key: ['InvoiceId'],
      uses: ['AuditFields'],
      fields: [
        {
          name: 'Total',
          type: 'decimal',
          required: true,
          constraints: { minimum: '0.00', maximum: '999999999999999999.99' },
          origin: 'Common.Money',
        },
        {
          name: 'Total',
          type: 'decimal',
          required: true,
          constraints: {},
          origin: 'InvoiceExtras',
        },
      ],
    },
  ],
  components: [
    {
      name: 'AuditFields',
      key: [],
      uses: [],
      fields: [{ name: 'CreatedAt', type: 'datetime', constraints: {} }],
    },
  ],
  enums: [{ name: 'InvoiceStatus', values: ['open', 'paid'] }],
  sourceFiles: [
    {
      name: 'model/chinook.modelspec.json',
      url: 'https://github.com/demo-db/chinook/blob/a/model/chinook.modelspec.json',
    },
  ],
};

/** Visible text of the routed page; happy-dom's `textContent` skips the slotted content of hydrated Ionic hosts. */
const pageText = (element: HTMLElement | null | undefined): string =>
  (element?.innerHTML ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const routes: Routes = [
  { path: 'data-models', component: DataModelsPageComponent },
  {
    path: 'data-models/:modelId/versions/:commit',
    component: DataModelsPageComponent,
  },
];

async function setup(service: Record<string, unknown>) {
  TestBed.resetTestingModule();
  await TestBed.configureTestingModule({
    providers: [
      provideRouter(routes),
      // Standalone catalog routes have no selected project; render the real demo controls with that context.
      {
        provide: DatatugNavContextService,
        useValue: { currentProject: of(undefined) },
      },
      { provide: NativeDataModelsService, useValue: service },
    ],
  })
    .overrideComponent(DataModelsPageComponent, {
      set: {
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
      },
    })
    .compileComponents();
  return RouterTestingHarness.create();
}

describe('DataModelsPageComponent nested project navigation', () => {
  const projectCases: {
    name: string;
    ref: IProjectRef;
    base: string;
    selectors: Record<string, string>;
  }[] = [
    {
      name: 'public GitHub folder',
      ref: {
        storeId: 'github.com',
        projectId: 'datatug-demo-project@datatug@demo-project-1',
      },
      base: '/project/github.com/datatug/datatug-demo-project/demo-project-1/-',
      selectors: { environment: 'dev' },
    },
    {
      name: 'pinned GitHub source',
      ref: {
        storeId: 'github.com',
        projectId: 'repo@owner@folder@feature/one',
      },
      base: '/project/github.com/owner/repo/folder/-',
      selectors: { ref: 'feature/one', env: 'prod' },
    },
    {
      name: 'authenticated GitHub API',
      ref: {
        storeId: 'github.com',
        projectId: 'repo@owner@folder',
        projectApi: 'cloud',
        branch: 'feature/one',
      },
      base: '/project/github.com/owner/repo/folder/-',
      selectors: {
        projectApi: 'cloud',
        branch: 'feature/one',
        environment: 'prod',
      },
    },
    {
      name: 'native API',
      ref: {
        storeId: 'localhost:8989',
        projectId: 'native-rows',
        projectApi: 'local',
        branch: 'main',
      },
      base: '/store/localhost:8989/project/native-rows',
      selectors: { projectApi: 'local', branch: 'main', environment: 'dev' },
    },
  ];
  async function projectPage(ref: IProjectRef) {
    // A componentless feature boundary is valid beneath the lazy project
    // matcher. Its depth must not be treated as the project's address. These
    // routes exercise navigation, not production authorization/route admission.
    const modelChildren: Routes = [
      {
        path: 'data-models',
        children: [
          { path: '', pathMatch: 'full', component: DataModelsPageComponent },
          {
            path: ':modelId/versions/:commit',
            component: DataModelsPageComponent,
          },
        ],
      },
    ];
    const project = new BehaviorSubject({ ref });
    const service = {
      configured: true,
      list: vi.fn(() => of([summary])),
      detail: vi.fn(() => of(detail)),
    };
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { matcher: githubProjectMatcher, children: modelChildren },
          {
            path: 'store/:storeId/project/:projectId',
            children: modelChildren,
          },
          {
            path: 'space/:spaceId/store/:storeId/project/:projectId',
            children: modelChildren,
          },
        ]),
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: project },
        },
        { provide: NativeDataModelsService, useValue: service },
      ],
    })
      .overrideComponent(DataModelsPageComponent, {
        set: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();
    return {
      harness: await RouterTestingHarness.create(),
      service,
      project,
      router: TestBed.inject(Router),
    };
  }
  const assertAddress = (
    href: string | null,
    path: string,
    selectors: Record<string, string>,
  ) => {
    if (!href)
      throw new Error('The rendered project navigation has no target.');
    const url = new URL(href, 'https://navigation.test');
    expect(url.pathname).toBe(path);
    expect(Object.fromEntries(url.searchParams)).toEqual(selectors);
    return href;
  };

  it.each(projectCases)(
    'opens a rendered model row and returns to the same $name list',
    async ({ ref, base, selectors }) => {
      const h = await projectPage(ref);
      const query = new URLSearchParams(selectors).toString();
      await h.harness.navigateByUrl(
        `${base}/data-models?${query}`,
        DataModelsPageComponent,
      );
      await h.harness.fixture.whenStable();
      const row =
        h.harness.routeNativeElement?.querySelector<HTMLElement>(
          'ion-item[detail]',
        );
      expect(row).toBeTruthy();
      const target = assertAddress(
        row?.getAttribute('href') ?? null,
        `${base}/data-models/chinook/versions/${COMMIT_A}`,
        selectors,
      );
      row?.click();
      await vi.waitFor(() => expect(h.router.url).toBe(target));
      await h.harness.fixture.whenStable();
      expect(h.service.detail).toHaveBeenLastCalledWith('chinook', COMMIT_A);
      expect(pageText(h.harness.routeNativeElement)).toContain('Invoice');
      const back = h.harness.routeNativeElement?.querySelector<HTMLElement>(
        'ion-item[detail="false"]',
      );
      expect(pageText(back?.querySelector('ion-label'))).toContain(
        'All data models',
      );
      assertAddress(
        back?.getAttribute('href') ?? null,
        `${base}/data-models`,
        selectors,
      );
      back?.click();
      await vi.waitFor(() =>
        expect(new URL(h.router.url, 'https://navigation.test').pathname).toBe(
          `${base}/data-models`,
        ),
      );
      await h.harness.fixture.whenStable();
      expect(pageText(h.harness.routeNativeElement)).toContain('Chinook');
      expect(h.service.list).toHaveBeenCalledTimes(2);
    },
  );

  it('keeps an unsupported Space model route unavailable instead of linking to Home', async () => {
    const h = await projectPage({
      storeId: 'firestore',
      spaceID: 'space-a',
      projectId: 'project-a',
    });
    // This synthetic mount checks the existing address refusal, not admission
    // through the real Space guard, which deliberately does not expose models.
    await h.harness.navigateByUrl(
      '/space/space-a/store/firestore/project/project-a/data-models',
      DataModelsPageComponent,
    );
    await h.harness.fixture.whenStable();
    expect(
      h.harness.routeNativeElement
        ?.querySelector('ion-item[detail]')
        ?.getAttribute('href'),
    ).toBeNull();
    await h.harness.navigateByUrl(
      `/space/space-a/store/firestore/project/project-a/data-models/chinook/versions/${COMMIT_A}`,
      DataModelsPageComponent,
    );
    await h.harness.fixture.whenStable();
    expect(
      h.harness.routeNativeElement
        ?.querySelector('ion-item[detail="false"]')
        ?.getAttribute('href'),
    ).toBeNull();
  });

  it('cold-opens a pinned detail and renders a canonical project-list exit without router state', async () => {
    const selected = projectCases[0];
    if (!selected) throw new Error('The cold project fixture is missing.');
    const { ref, base, selectors } = selected;
    const h = await projectPage(ref);
    await h.harness.navigateByUrl(
      `${base}/data-models/chinook/versions/${COMMIT_A}?${new URLSearchParams(selectors)}`,
      DataModelsPageComponent,
    );
    await h.harness.fixture.whenStable();
    expect(h.service.detail).toHaveBeenCalledExactlyOnceWith(
      'chinook',
      COMMIT_A,
    );
    expect(h.service.list).not.toHaveBeenCalled();
    expect(
      pageText(
        h.harness.routeNativeElement?.querySelector<HTMLElement>('ion-title'),
      ).trim(),
    ).toBe('Chinook');
    expect(pageText(h.harness.routeNativeElement)).toContain('InvoiceId');
    const back = h.harness.routeNativeElement?.querySelector<HTMLElement>(
      'ion-item[detail="false"]',
    );
    expect(pageText(back?.querySelector('ion-label'))).toContain(
      'All data models',
    );
    assertAddress(
      back?.getAttribute('href') ?? null,
      `${base}/data-models`,
      selectors,
    );
  });
});

describe('DataModelsPageComponent', () => {
  it('browses a pinned model-only list and exact detail through the real reader service', async () => {
    const source = await nativeFixture();
    await source.retain({
      alias: 'Chinook',
      original: modelAST('Chinook', {
        Artist: {
          key: ['ArtistId'],
          fields: { ArtistId: { type: 'int', required: true } },
        },
        Album: { fields: { ArtistId: { record: 'Artist' } } },
      }),
    });
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: of(undefined) },
        },
        { provide: MEANINGGRAPH_CATALOG_PIN, useValue: await source.publish() },
        { provide: MEANINGGRAPH_CATALOG_FETCH, useValue: source.http },
      ],
    })
      .overrideComponent(DataModelsPageComponent, {
        set: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/data-models', DataModelsPageComponent);
    await vi.waitFor(() =>
      expect(pageText(harness.routeNativeElement)).toContain('Chinook model'),
    );
    await harness.navigateByUrl(
      `/data-models/chinook/versions/${COMMIT_A}`,
      DataModelsPageComponent,
    );
    await vi.waitFor(() =>
      expect(pageText(harness.routeNativeElement)).toContain('record Artist'),
    );
    expect(pageText(harness.routeNativeElement)).toContain(COMMIT_A);
    expect(pageText(harness.routeNativeElement)).toContain('ArtistId');
    expect(
      source.http.mock.calls.some(([url]) =>
        String(url).includes('/revisions/$records/'),
      ),
    ).toBe(true);
    expect(
      source.http.mock.calls.every(([url]) =>
        String(url).startsWith(
          'https://raw.githubusercontent.com/meaninggraph/registry/',
        ),
      ),
    ).toBe(true);
  });
  it('shows an explicit not-configured message and no invented models', async () => {
    const service = { configured: false, list: vi.fn(), detail: vi.fn() };
    const harness = await setup(service);
    await harness.navigateByUrl('/data-models', DataModelsPageComponent);
    const page = harness.routeNativeElement;
    if (!page) throw new Error('DataModelsPageComponent did not render');
    expect(pageText(page)).toContain('Data model catalog not configured');
    expect(
      page.querySelector('[href^="https://meaninggraph.io/registry/models/"]'),
    ).toBeTruthy();
    expect(page.querySelectorAll('ion-item[detail]')).toHaveLength(0);
    expect(page.querySelector('sneat-datatug-notice-card')).toBeTruthy();
    expect(service.list).not.toHaveBeenCalled();
    expect(service.detail).not.toHaveBeenCalled();
  });

  it('updates the real header from fetched detail without extra change detection and clears stale titles', async () => {
    const first$ = new Subject<DataModelDetail>();
    const second$ = new Subject<DataModelDetail>();
    const service = {
      configured: true,
      list: vi.fn(() => of([summary])),
      detail: vi.fn((id: string) => (id === 'first' ? first$ : second$)),
    };
    const harness = await setup(service);
    const heading = () =>
      pageText(
        harness.routeNativeElement?.querySelector<HTMLElement>('ion-title'),
      ).trim();
    await harness.navigateByUrl('/data-models', DataModelsPageComponent);
    expect(heading()).toBe('Data models');
    await harness.navigateByUrl(
      `/data-models/first/versions/${COMMIT_A}`,
      DataModelsPageComponent,
    );
    expect(heading()).toBe('Data models');
    first$.next({ ...detail, title: 'Fetched first model' });
    await harness.fixture.whenStable();
    expect(heading()).toBe('Fetched first model');
    expect(
      harness.routeNativeElement?.querySelector('ion-back-button'),
    ).not.toBeNull();
    expect(
      pageText(
        harness.routeNativeElement?.querySelector('ion-item[detail="false"]'),
      ),
    ).toContain('All data models');
    await harness.navigateByUrl(
      `/data-models/second/versions/${COMMIT_B}`,
      DataModelsPageComponent,
    );
    expect(heading()).toBe('Data models');
    first$.next({ ...detail, title: 'Stale first model' });
    await harness.fixture.whenStable();
    expect(heading()).toBe('Data models');
    second$.next({
      ...detail,
      title: 'Fetched second model',
      commit: COMMIT_B,
    });
    await harness.fixture.whenStable();
    expect(heading()).toBe('Fetched second model');
    second$.error(new Error('Pinned model unavailable'));
    await harness.fixture.whenStable();
    expect(heading()).toBe('Data models');
    expect(pageText(harness.routeNativeElement)).toContain(
      'Pinned model unavailable',
    );
    await harness.navigateByUrl('/data-models', DataModelsPageComponent);
    expect(heading()).toBe('Data models');
  });

  it('renders a late list emission after the first render without another detectChanges call', async () => {
    const models$ = new Subject<readonly DataModelSummary[]>();
    const service = {
      configured: true,
      list: vi.fn(() => models$.asObservable()),
      detail: vi.fn(),
    };
    const harness = await setup(service);
    await harness.navigateByUrl('/data-models', DataModelsPageComponent);
    expect(pageText(harness.routeNativeElement)).toContain(
      'Loading DataModels',
    );

    models$.next([summary]);
    await harness.fixture.whenStable();

    expect(pageText(harness.routeNativeElement)).toContain('Chinook');
    expect(pageText(harness.routeNativeElement)).toContain(
      COMMIT_A.slice(0, 7),
    );
    const row = harness.routeNativeElement?.querySelector('ion-item[detail]');
    expect(row?.textContent).toContain(
      'github.com/demo-db/chinook/chinook · version 1.0.0',
    );
    expect(row?.textContent).toContain(COMMIT_A.slice(0, 7));
    // The long address and the full commit stay on the detail page.
    expect(row?.textContent).not.toContain('modelspec://');
    expect(row?.textContent).not.toContain(COMMIT_A);
    expect(row?.getAttribute('href')).toBe(
      `/data-models/chinook/versions/${COMMIT_A}`,
    );
  });

  it('shows a real empty state and an observable error state', async () => {
    // A synchronous observable keeps this test independent of change-detection timing.
    const harness = await setup({
      configured: true,
      list: () => of([]),
      detail: vi.fn(),
    });
    await harness.navigateByUrl('/data-models', DataModelsPageComponent);
    expect(pageText(harness.routeNativeElement)).toContain(
      'No DataModels are registered',
    );
    expect(
      harness.routeNativeElement?.querySelector('sneat-datatug-list-card'),
    ).toBeTruthy();

    const errorHarness = await setup({
      configured: true,
      list: () => throwError(() => new Error('Catalog checksum mismatch')),
      detail: vi.fn(),
    });
    await errorHarness.navigateByUrl('/data-models', DataModelsPageComponent);
    expect(pageText(errorHarness.routeNativeElement)).toContain(
      'Catalog checksum mismatch',
    );
    expect(
      errorHarness.routeNativeElement?.querySelector('[role="alert"]'),
    ).toBeTruthy();
  });

  it('cancels the prior detail request on route changes and renders keys, components, enums, constraints and origins', async () => {
    const first$ = new Subject<DataModelDetail>();
    let firstUnsubscribed = false;
    const second$ = new Subject<DataModelDetail>();
    const service = {
      configured: true,
      list: vi.fn(() =>
        new Subject<readonly DataModelSummary[]>().asObservable(),
      ),
      detail: vi.fn((id: string) =>
        id === 'first'
          ? first$.pipe(
              finalize(() => {
                firstUnsubscribed = true;
              }),
            )
          : second$.asObservable(),
      ),
    };
    const harness = await setup(service);
    await harness.navigateByUrl(
      `/data-models/first/versions/${COMMIT_A}`,
      DataModelsPageComponent,
    );
    expect(pageText(harness.routeNativeElement)).toContain(
      `commit ${COMMIT_A}`,
    );
    await harness.navigateByUrl(
      `/data-models/chinook/versions/${COMMIT_B}`,
      DataModelsPageComponent,
    );
    expect(firstUnsubscribed).toBe(true);
    expect(service.detail).toHaveBeenLastCalledWith('chinook', COMMIT_B);

    const sharedArtifactUrl =
      'https://raw.githubusercontent.com/meaninggraph/registry/' +
      COMMIT_B +
      '/artifacts/sha256/aa/' +
      'a'.repeat(64);
    second$.next({
      ...detail,
      commit: COMMIT_B,
      sourceFiles: [
        ...detail.sourceFiles,
        { name: 'LICENSE', url: sharedArtifactUrl },
        { name: 'data-source/LICENSE.txt', url: sharedArtifactUrl },
      ],
    });
    await harness.fixture.whenStable();

    const text = pageText(harness.routeNativeElement);
    expect(text).toContain(COMMIT_B);
    expect(text).toContain('Invoice');
    expect(text).toContain('InvoiceId');
    expect(text).toContain('AuditFields');
    expect(text).toContain('InvoiceStatus');
    expect(text).toContain('999999999999999999.99');
    expect(text).toContain('Common.Money');
    expect(
      Array.from(
        harness.routeNativeElement?.querySelectorAll('ion-item') ?? [],
      ).some((link) =>
        link.textContent?.includes('model/chinook.modelspec.json'),
      ),
    ).toBe(true);
    expect(
      Array.from(harness.routeNativeElement?.querySelectorAll('ion-item') ?? [])
        .filter(
          (link) =>
            (link as unknown as HTMLAnchorElement).href === sharedArtifactUrl,
        )
        .map((link) => link.textContent?.trim()),
    ).toEqual(['LICENSE', 'data-source/LICENSE.txt']);
  });
  it('retries a failed list load', async () => {
    const list = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('Offline')))
      .mockReturnValue(of([summary]));
    const harness = await setup({ configured: true, list, detail: vi.fn() });
    await harness.navigateByUrl('/data-models', DataModelsPageComponent);
    expect(pageText(harness.routeNativeElement)).toContain('Offline');
    harness.routeDebugElement?.componentInstance.retry();
    await harness.fixture.whenStable();
    expect(list).toHaveBeenCalledTimes(2);
    expect(pageText(harness.routeNativeElement)).toContain('Chinook');
  });
  it('filters and sorts the model list by name', async () => {
    const other: DataModelSummary = {
      ...summary,
      id: 'alpha',
      title: 'Alpha',
      moduleId: 'github.com/demo/alpha',
    };
    const harness = await setup({
      configured: true,
      list: () => of([summary, other]),
      detail: vi.fn(),
    });
    await harness.navigateByUrl('/data-models', DataModelsPageComponent);
    const titles = () =>
      Array.from(
        harness.routeNativeElement?.querySelectorAll('ion-item[detail] h3') ??
          [],
      ).map((h) => h.textContent?.trim());
    expect(titles()).toEqual(['Alpha', 'Chinook']);
    const card = harness.routeDebugElement?.query(
      (d) => d.name === 'sneat-datatug-list-card',
    );
    card?.componentInstance.filter.set('chin');
    harness.detectChanges();
    expect(titles()).toEqual(['Chinook']);
  });
  it('renders punctuation and Unicode names, source types and exact origins verbatim', async () => {
    const recordName = 'Record/100%Δ',
      fieldName = 'field/100%Δ',
      fieldType = 'component Component/100%Δ',
      fieldOrigin =
        'modelspec://github.com/acme/sourcenames/SourceNames@' +
        COMMIT_A +
        ' records.Record/100%Δ.field/100%Δ; references component Component/100%Δ => ' +
        'modelspec://github.com/acme/sourcenames/SourceNames@' +
        COMMIT_A,
      edgeDetail: DataModelDetail = {
        ...detail,
        records: [
          {
            name: recordName,
            key: [fieldName],
            uses: [],
            fields: [
              {
                name: fieldName,
                type: fieldType,
                constraints: {},
                origin: fieldOrigin,
              },
            ],
          },
        ],
        components: [],
        enums: [],
      };
    const harness = await setup({
      configured: true,
      list: () => of([]),
      detail: vi.fn(() => of(edgeDetail)),
    });
    await harness.navigateByUrl(
      `/data-models/chinook/versions/${COMMIT_A}`,
      DataModelsPageComponent,
    );
    const page = harness.routeNativeElement;
    expect(
      page?.querySelector('.data-model-declaration h3')?.textContent?.trim(),
    ).toBe(recordName);
    const field = Array.from(
      page?.querySelectorAll('.data-model-field') ?? [],
    ).find((item) => item.querySelector('strong')?.textContent === fieldName);
    expect(field?.querySelector('code')?.textContent).toBe(fieldType);
    expect(field?.querySelector('small')?.textContent).toBe(
      `Declared in ${fieldOrigin}`,
    );
  });
});
