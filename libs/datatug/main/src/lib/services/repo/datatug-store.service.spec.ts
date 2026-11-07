import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { firstValueFrom, of } from 'rxjs';

import { DatatugStoreService } from './datatug-store.service';
import { DatatugUserService } from '../base/datatug-user-service';

const storeId = 'http-localhost:8989';
const baseURL = 'http://localhost:8989/datatug';
const registryURL = `${baseURL}/projects/registry`;
const summaryURL = `${baseURL}/projects/projects_summary`;
const active = {
  id: 'active-project',
  title: 'Active',
  access: 'private',
  archived: false,
};
const archived = {
  id: 'archived-project',
  title: 'Archived',
  access: 'private',
  archived: true,
};

describe('DatatugStoreService', () => {
  let service: DatatugStoreService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        // Model one unchanged paired transport identity at the HTTP boundary;
        // server authentication itself is not mocked into a client grant.
        provideHttpClient(
          withInterceptors([
            (request, next) =>
              next(
                request.clone({
                  setHeaders: {
                    Authorization: 'Bearer synthetic-paired-context',
                  },
                  withCredentials: false,
                  credentials: 'omit',
                  redirect: 'error',
                }),
              ),
          ]),
        ),
        provideHttpClientTesting(),
        DatatugStoreService,
        { provide: DatatugUserService, useValue: { datatugUserState: of({}) } },
      ],
    });
    service = TestBed.inject(DatatugStoreService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('should be created', () => expect(service).toBeTruthy());

  it('preserves owner registry success including archived inventory without a summary request', async () => {
    const result = firstValueFrom(service.getProjects(storeId));
    http.expectOne(registryURL).flush({
      canCreate: true,
      canArchive: true,
      projects: [active, archived],
    });
    expect(await result).toEqual([active, archived]);
    http.expectNone(summaryURL);
  });

  it('uses the same origin and transport credentials for active summary after owner-registry 403', async () => {
    const result = firstValueFrom(service.getProjects(storeId)).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    const registry = http.expectOne(registryURL);
    expect(registry.request.method).toBe('GET');
    registry.flush(
      { error: 'owner access required' },
      { status: 403, statusText: 'Forbidden' },
    );
    const summary = http.expectOne(summaryURL);
    expect(summary.request.method).toBe('GET');
    expect(new URL(summary.request.url).origin).toBe(
      new URL(registry.request.url).origin,
    );
    expect(summary.request.headers.get('Authorization')).toBe(
      registry.request.headers.get('Authorization'),
    );
    expect(summary.request.headers.get('Authorization')).toBe(
      'Bearer synthetic-paired-context',
    );
    expect(summary.request.credentials).toBe('omit');
    expect(summary.request.withCredentials).toBe(false);
    expect(summary.request.redirect).toBe('error');
    summary.flush([active]);
    expect(await result).toEqual({ value: [active] });
    http.expectNone(registryURL);
  });

  it('keeps a refused active summary terminal without a second authority attempt', async () => {
    const result = firstValueFrom(service.getProjects(storeId));
    const rejected = expect(result).rejects.toMatchObject({ status: 403 });
    http
      .expectOne(registryURL)
      .flush({}, { status: 403, statusText: 'Forbidden' });
    http
      .expectOne(summaryURL)
      .flush({}, { status: 403, statusText: 'Forbidden' });
    await rejected;
    http.expectNone(registryURL);
    http.expectNone(summaryURL);
  });

  it.each([401, 400, 500])(
    'does not discover through another route after registry status %s',
    async (status) => {
      const result = firstValueFrom(service.getProjects(storeId));
      const rejected = expect(result).rejects.toMatchObject({ status });
      http.expectOne(registryURL).flush({}, { status, statusText: 'Refused' });
      await rejected;
      http.expectNone(summaryURL);
    },
  );

  it('keeps malformed registry success terminal instead of using summary as a validation fallback', async () => {
    const result = firstValueFrom(service.getProjects(storeId));
    const rejected = expect(result).rejects.toThrow('valid project registry');
    http.expectOne(registryURL).flush({
      canCreate: true,
      canArchive: true,
      projects: [{ id: 'bad', title: 'Missing archive state' }],
    });
    await rejected;
    http.expectNone(summaryURL);
  });

  it.each([404, 501])(
    'retains older-agent missing-registry compatibility for status %s',
    async (status) => {
      const result = firstValueFrom(service.getProjects(storeId));
      http
        .expectOne(registryURL)
        .flush({}, { status, statusText: 'Unavailable' });
      http.expectOne(summaryURL).flush([active]);
      expect(await result).toEqual([active]);
    },
  );
});
