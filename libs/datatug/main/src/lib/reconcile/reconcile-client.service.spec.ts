import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import {
  ReconcileClientService,
  normalizeReconcileResponse,
  reconcileErrorMessage,
} from './reconcile-client.service';
import {
  RECONCILE_FIXTURES,
  RECONCILE_FIXTURE_NAMES,
} from './reconcile-fixtures';
import type { ReconcileResponse } from './reconcile.models';

const context = {
  agentStoreId: 'localhost:8989',
  project: 'factories',
  securityContextId: 'sc-1',
};

describe('ReconcileClientService', () => {
  let http: HttpTestingController;
  let client: ReconcileClientService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(ReconcileClientService);
  });

  afterEach(() => http.verify());

  it('posts the query, instances and rule to the agent route', async () => {
    const response = firstValueFrom(
      client.reconcile(context, {
        queryId: 'reference/countries',
        instances: { family: 'factory', environments: ['a', 'b'] },
        rules: { key: ['code'], mode: 'consensus' },
      }),
    );
    const request = http.expectOne('//localhost:8989/datatug/reconcile');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      securityContextId: 'sc-1',
      project: 'factories',
      storeId: 'localhost:8989',
      queryId: 'reference/countries',
      instances: { family: 'factory', environments: ['a', 'b'] },
      rules: { key: ['code'], mode: 'consensus' },
    });
    request.flush(RECONCILE_FIXTURES['five-factories']);
    expect((await response).result.status).toBe('discrepancies');
  });

  it('runs a saved profile by id', async () => {
    const response = firstValueFrom(
      client.reconcile(context, { profileId: 'reference-countries' }),
    );
    const request = http.expectOne('//localhost:8989/datatug/reconcile');
    expect(request.request.body).toEqual({
      securityContextId: 'sc-1',
      project: 'factories',
      storeId: 'localhost:8989',
      profileId: 'reference-countries',
    });
    request.flush(RECONCILE_FIXTURES['denied-instance']);
    expect((await response).receipts['factory-a-prod'].rowCount).toBe(5);
  });
});

describe('normalizeReconcileResponse', () => {
  it('accepts every recorded fixture', () => {
    for (const name of RECONCILE_FIXTURE_NAMES) {
      const { result } = normalizeReconcileResponse(RECONCILE_FIXTURES[name]);
      expect(Array.isArray(result.unexpected)).toBe(true);
      expect(Array.isArray(result.caveats)).toBe(true);
      expect(result.instances.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('turns Go null slices into empty lists', () => {
    const raw = {
      result: {
        ...RECONCILE_FIXTURES.consistent.result,
        unexpected: null,
        expected: null,
        inconclusive: null,
        caveats: null,
        columns: null,
      },
      receipts: null,
    } as unknown as ReconcileResponse;
    const { result, receipts } = normalizeReconcileResponse(raw);
    expect(result.unexpected).toEqual([]);
    expect(result.caveats).toEqual([]);
    expect(result.columns).toEqual([]);
    expect(receipts).toEqual({});
  });

  it('refuses a response without a result', () => {
    expect(() =>
      normalizeReconcileResponse({} as unknown as ReconcileResponse),
    ).toThrow('no reconciliation result');
  });
});

describe('reconcileErrorMessage', () => {
  const failure = (status: number, error: unknown = null) =>
    new HttpErrorResponse({ status, error });

  it('says plainly what went wrong, never a URL', () => {
    expect(reconcileErrorMessage(failure(0))).toContain('Could not reach');
    expect(reconcileErrorMessage(failure(404))).toContain(
      'does not provide Reconcile yet',
    );
    expect(reconcileErrorMessage(failure(501))).toContain(
      'does not provide Reconcile yet',
    );
    expect(reconcileErrorMessage(failure(403))).toContain('security context');
    expect(reconcileErrorMessage(failure(401))).toContain('Sign in');
    expect(
      reconcileErrorMessage(
        failure(400, {
          error: { message: 'key column "code" is hidden by policy' },
        }),
      ),
    ).toBe('key column "code" is hidden by policy');
    expect(reconcileErrorMessage(failure(500))).toBe(
      'The agent could not run this reconciliation.',
    );
    expect(reconcileErrorMessage(new Error('boom'))).toBe('boom');
    expect(reconcileErrorMessage('x')).toBe(
      'The agent could not run this reconciliation.',
    );
  });
});
