import { TestBed } from '@angular/core/testing';
import {
  HttpTestingController,
  type TestRequest,
} from '@angular/common/http/testing';
import {
  datatugApiRealProviders,
  datatugApiTestToken,
} from '../services/base/datatug-api.test-helpers';
import { CheckSummaryApiService } from './check-summary-api.service';
import fixture from './testdata/check-summary-v1.json';
const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'project' };
const link = { environment: 'demo', summaryId: fixture.response.summaryId };
async function next(): Promise<TestRequest> {
  const http = TestBed.inject(HttpTestingController);
  let request: TestRequest | undefined;
  await vi.waitFor(() => {
    request = http.match((req) =>
      req.url.endsWith('/shipping/check-summary'),
    )[0];
    expect(request).toBeDefined();
  });
  if (!request) throw new Error('Missing summary request');
  return request;
}
describe('current authenticated summary GET', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(
      Date.parse(fixture.response.createdAt) + 1000,
    );
    TestBed.configureTestingModule({ providers: datatugApiRealProviders() });
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });
  it('uses the real authenticated API transport, exact scope and no upload', async () => {
    const api = TestBed.inject(CheckSummaryApiService);
    const result = api.read(ref, link, new AbortController().signal);
    const request = await next();
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.get('Authorization')).toBe(
      'Bearer ' + datatugApiTestToken,
    );
    expect(request.request.params.keys().sort()).toEqual([
      'environment',
      'project',
      'spaceID',
      'summaryId',
    ]);
    expect(request.request.params.get('spaceID')).toBe(ref.spaceID);
    expect(request.request.params.get('project')).toBe(ref.projectId);
    expect(request.request.params.get('environment')).toBe(link.environment);
    expect(request.request.params.get('summaryId')).toBe(link.summaryId);
    request.flush(fixture.response);
    await expect(result).resolves.toEqual(fixture.response);
  });
  it('cancels the HTTP read and rejects an already-aborted request before dispatch', async () => {
    const api = TestBed.inject(CheckSummaryApiService),
      controller = new AbortController();
    const result = api.read(ref, link, controller.signal);
    const rejected = expect(result).rejects.toThrow();
    const request = await next();
    controller.abort();
    expect(request.cancelled).toBe(true);
    await rejected;
    await expect(api.read(ref, link, controller.signal)).rejects.toThrow();
    TestBed.inject(HttpTestingController).expectNone((req) =>
      req.url.endsWith('/shipping/check-summary'),
    );
  });
  it('rechecks reads after revocation and rejects a foreign response', async () => {
    const api = TestBed.inject(CheckSummaryApiService);
    const first = api.read(ref, link, new AbortController().signal);
    (await next()).flush(fixture.response);
    await first;
    const again = api.read(ref, link, new AbortController().signal),
      refused = expect(again).rejects.toBeDefined();
    (await next()).flush({}, { status: 403, statusText: 'Forbidden' });
    await refused;
    const foreign = api.read(ref, link, new AbortController().signal),
      wrong = expect(foreign).rejects.toThrow('unavailable');
    (await next()).flush({ ...fixture.response, spaceID: 'foreign' });
    await wrong;
  });
  it('refuses unsupported scope without sending a request', async () => {
    await expect(
      TestBed.inject(CheckSummaryApiService).read(
        { ...ref, branch: 'main' },
        link,
        new AbortController().signal,
      ),
    ).rejects.toThrow();
  });
});
