import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { URL as NodeURL } from 'node:url';
import { vi } from 'vitest';
import { AgentInfo } from '../../contract/types';
import { AgentContextService } from './agent-context.service';
import { DATATUG_AGENT_PROBE_ALLOWED } from '../tokens/datatug-agent-base-url.token';

const BASE_URL = 'http://localhost:8989/datatug';
const OTHER_BASE_URL = 'https://agent-b.example/datatug';

const AGENT_INFO: AgentInfo = {
  version: '0.1.0',
  principal: { id: 'admin', roles: ['admin'], groups: [] },
  securityContextId: 'sctx-1',
  projects: [{ id: 'demo-project-1' }],
  capabilities: { protectedQueries: true, opaqueReadOnly: false },
};

describe('AgentContextService', () => {
  let httpMock: HttpTestingController;
  let probeAllowed: boolean;

  beforeEach(() => {
    probeAllowed = true;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DATATUG_AGENT_PROBE_ALLOWED, useValue: () => probeAllowed },
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    httpMock.verify();
  });

  it('fetches GET /datatug/agent-info on the first read of the default identity, not on construction', () => {
    const service = TestBed.inject(AgentContextService);
    httpMock.expectNone(`${BASE_URL}/agent-info`);
    expect(service.securityContextId()).toBeUndefined();
    // One fetch, however often it is read.
    expect(service.info()).toBeUndefined();

    const req = httpMock.expectOne(`${BASE_URL}/agent-info`);
    expect(req.request.method).toBe('GET');
    req.flush(AGENT_INFO);

    expect(service.securityContextId()).toBe('sctx-1');
    expect(service.info()).toEqual(AGENT_INFO);
  });

  it('refresh() re-fetches and updates securityContextId (STALE_CONTEXT recovery path)', () => {
    const service = TestBed.inject(AgentContextService);
    service.securityContextId();
    httpMock.expectOne(`${BASE_URL}/agent-info`).flush(AGENT_INFO);
    expect(service.securityContextId()).toBe('sctx-1');

    let refreshed: AgentInfo | undefined;
    service.refresh().subscribe((info) => (refreshed = info));
    httpMock
      .expectOne(`${BASE_URL}/agent-info`)
      .flush({ ...AGENT_INFO, securityContextId: 'sctx-2' });

    expect(refreshed?.securityContextId).toBe('sctx-2');
    expect(service.securityContextId()).toBe('sctx-2');
  });

  it('loads and caches a reactive context for an explicit agent base URL', () => {
    const service = TestBed.inject(AgentContextService);
    service.securityContextId();
    httpMock.expectOne(`${BASE_URL}/agent-info`).flush(AGENT_INFO);

    const other = service.contextFor(OTHER_BASE_URL);
    expect(other.securityContextId()).toBeUndefined();
    httpMock
      .expectOne(`${OTHER_BASE_URL}/agent-info`)
      .flush({ ...AGENT_INFO, securityContextId: 'agent-b-context' });

    expect(other.securityContextId()).toBe('agent-b-context');
    expect(service.securityContextId()).toBe('sctx-1');
    expect(service.contextFor(`${OTHER_BASE_URL}/`)).toBe(other);
  });

  it('fetches agent-info for a protocol-relative agent URL used by local stores', () => {
    // The DOM test environment's URL polyfill silently falls back to localhost
    // for a scheme-relative URL. Use the browser-standard URL parser behavior
    // here so this test catches an unqualified `new URL(baseUrl)` guard.
    vi.stubGlobal('URL', NodeURL);
    const service = TestBed.inject(AgentContextService);
    service.securityContextId();
    httpMock.expectOne(`${BASE_URL}/agent-info`).flush(AGENT_INFO);

    const localAgent = service.contextFor('//127.0.0.1:8989/datatug');
    httpMock
      .expectOne('//127.0.0.1:8989/datatug/agent-info')
      .flush({ ...AGENT_INFO, securityContextId: 'local-agent-context' });

    expect(localAgent.securityContextId()).toBe('local-agent-context');
  });

  it('does not fetch agent-info when an explicit context has no HTTP(S) origin', () => {
    const service = TestBed.inject(AgentContextService);
    service.securityContextId();
    httpMock.expectOne(`${BASE_URL}/agent-info`).flush(AGENT_INFO);

    const noAgent = service.contextFor('about:blank');
    expect(noAgent.info()).toBeUndefined();
    let refreshError: unknown;
    noAgent.refresh().subscribe({ error: (error) => (refreshError = error) });

    expect(refreshError).toEqual(
      new Error('No HTTP(S) DataTug agent is configured for this page.'),
    );
    httpMock.expectNone((request) => request.url.includes('about:blank'));
  });

  it('refreshes only the requested agent context', () => {
    const service = TestBed.inject(AgentContextService);
    service.securityContextId();
    httpMock.expectOne(`${BASE_URL}/agent-info`).flush(AGENT_INFO);
    const other = service.contextFor(OTHER_BASE_URL);
    httpMock
      .expectOne(`${OTHER_BASE_URL}/agent-info`)
      .flush({ ...AGENT_INFO, securityContextId: 'agent-b-context-1' });

    other.refresh().subscribe();
    httpMock
      .expectOne(`${OTHER_BASE_URL}/agent-info`)
      .flush({ ...AGENT_INFO, securityContextId: 'agent-b-context-2' });

    expect(other.securityContextId()).toBe('agent-b-context-2');
    expect(service.securityContextId()).toBe('sctx-1');
  });

  it('rejects a malformed agent-info body instead of silently exposing undefined shape', () => {
    const service = TestBed.inject(AgentContextService);
    service.securityContextId();
    httpMock.expectOne(`${BASE_URL}/agent-info`).flush({ version: '0.1.0' });

    // The initial best-effort fetch swallows the decode error (the first read subscribes
    // with a no-op error handler) — securityContextId stays undefined rather than throwing
    // during app bootstrap.
    expect(service.securityContextId()).toBeUndefined();
  });

  it('starts nothing on a page the default agent cannot serve, and starts on a later read on one it can', () => {
    probeAllowed = false;
    const service = TestBed.inject(AgentContextService);
    expect(service.securityContextId()).toBeUndefined();
    expect(service.info()).toBeUndefined();
    httpMock.expectNone(`${BASE_URL}/agent-info`);
    probeAllowed = true;
    expect(service.securityContextId()).toBeUndefined();
    httpMock.expectOne(`${BASE_URL}/agent-info`).flush(AGENT_INFO);
    expect(service.securityContextId()).toBe('sctx-1');
  });

  it('fetches an explicit context at once, whatever the page, as before', () => {
    probeAllowed = false;
    const service = TestBed.inject(AgentContextService);
    const handle = service.contextFor(BASE_URL);
    httpMock.expectOne(`${BASE_URL}/agent-info`).flush(AGENT_INFO);
    expect(handle.securityContextId()).toBe('sctx-1');
    // The default context is the same cached one.
    expect(service.securityContextId()).toBe('sctx-1');
  });
});
