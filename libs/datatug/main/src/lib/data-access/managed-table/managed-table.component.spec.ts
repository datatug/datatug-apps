import { requiredFixture } from '../controlled/controlled-access.spec-helper';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import {
  BehaviorSubject,
  type Observable,
  of,
  Subject,
  throwError,
} from 'rxjs';
import { vi } from 'vitest';
import { EnvironmentService } from '../../services/unsorted/environment.service';
import { DataAccessApiService } from '../data-access-api.service';
import { ControlledProductSessionService } from '../controlled/controlled-product-session.service';
import {
  TableEnvelopeBinding,
  protectionId,
  tableCommand,
} from '../controlled/table-envelope';
import {
  authoritySource,
  authorityGrant,
} from '../controlled/table.spec-helper';
import { decodeCurrentTableAuthority } from '../controlled/table-authority';
import { sha256Hex } from '../../project/new-project/sha256-hex';
import {
  ManagedTableComponent,
  ManagedTableSource,
} from './managed-table.component';

@Component({ template: '', standalone: true })
class RouteHost {}
const fp = {
  engine: 'sqlite',
  database: 'controlled',
  engineIdentity: 'sqlite-file-route-v1:' + 'a'.repeat(64),
};
const witness = {
  version: 1,
  status: 'available',
  spaceID: 'S1',
  projectId: 'P1',
  connectionId: 'C1',
  fingerprint: fp,
};
const catalog = () => ({
  tables: [{ schema: 'main', name: 'A' }],
  views: [],
  hostedTableRead: witness,
}); // B intentionally remains absent after approval.
const source = (name = 'B'): ManagedTableSource => ({
  ref: { storeId: 'http-127.0.0.1:8989', projectId: 'owned' },
  environment: 'local',
  catalog: 'catalog',
  namespace: 'main',
  name,
  href:
    '/store/http-127.0.0.1:8989/project/owned/env/local/db/catalog/table/' +
    name +
    '?schema=main',
});
const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));

async function mount(
  discovery: () => Observable<unknown> = () => of(catalog()),
  configured = true,
) {
  const auth = new BehaviorSubject({
    status: 'authenticated',
    user: { uid: 'native' },
  });
  const info = signal({ securityContextId: 'native-1' });
  const revision = signal(0);
  const getCatalogTables = vi.fn(discovery);
  let approved = false,
    protectionFingerprint = fp;
  const calls: string[] = [];
  let authority: unknown;
  const request = vi.fn(
    async (
      endpoint: string,
      body: string,
      _signal: AbortSignal,
      nonce?: string,
    ) => {
      calls.push(endpoint);
      if (endpoint === 'resolve') return bytes(authority);
      const command = JSON.parse(body);
      expect(command.connectionId).toBe('C1');
      expect(endpoint).toBe('table/read'); // Never Agent inheritance.
      if (command.operation.object.name === 'B' && !approved)
        throw new Error('denied');
      const resultNonce = requiredFixture(nonce, 'table response nonce');
      const binding: TableEnvelopeBinding = {
        connection: {
          spaceID: command.spaceID,
          projectId: command.projectId,
          connectionId: command.connectionId,
        },
        operation: command.operation,
        nonce: resultNonce,
        subject: { realm: 'disposable-test', kind: 'user', id: 'member' },
        fingerprint: fp,
      };
      expect(nonce).toMatch(/^[a-f0-9]{32}$/);
      const current = await authoritySource(binding);
      if (approved)
        current.grants.push(
          authorityGrant('B-approved', current.connection.id, 'B'),
        );
      authority = current;
      const digest = (
        await decodeCurrentTableAuthority(bytes(current), binding)
      ).digest;
      const payload =
        '{"columns":["id","name"],"rows":[[9007199254740993,"' +
        command.operation.object.name +
        '"]],"preview":{"returnedRows":1,"hasMore":false,"complete":true}}';
      const lease = {
        version: 2,
        subject: binding.subject,
        connection: {
          space: 'S1',
          id: await protectionId('P1', 'C1'),
          fingerprint: fp,
        },
        grantSetDigest: digest,
        nonce,
        requestSHA256: await sha256Hex(tableCommand(binding)),
        payloadSHA256: await sha256Hex(payload),
        serverTime: '2026-11-03T18:00:00Z',
        expiresAt: '2026-11-03T18:01:00Z',
        profile: 'table-recordset/1',
        operation: binding.operation,
      };
      return new TextEncoder().encode(
        '{"payload":' + payload + ',"lease":' + JSON.stringify(lease) + '}',
      );
    },
  );
  const product = {
    revision,
    mode: signal<'product' | 'native'>('product'),
    configured: vi.fn(() => configured),
    signedIn: vi.fn(() => true),
    authorize: vi.fn(),
    productTableContext: vi.fn(() => ({
      identity: { realm: 'disposable-test', subject: 'member' },
      ceiling: performance.now() + 60000,
      current: () => true,
      request,
    })),
  };
  const protection = vi.fn(async () => ({
    protection: { readPosture: 'exact-v1' },
    connection: { fingerprint: protectionFingerprint },
  }));
  await TestBed.configureTestingModule({
    imports: [ManagedTableComponent],
    providers: [
      provideRouter([{ path: '**', component: RouteHost }]),
      { provide: EnvironmentService, useValue: { getCatalogTables } },
      { provide: SneatAuthStateService, useValue: { authState: auth } },
      {
        provide: AgentContextService,
        useValue: { contextFor: vi.fn(() => ({ info })) },
      },
      { provide: DataAccessApiService, useValue: { protection } },
      { provide: ControlledProductSessionService, useValue: product },
    ],
  }).compileComponents();
  const router = TestBed.inject(Router);
  await router.navigateByUrl(source().href);
  const fixture = TestBed.createComponent(ManagedTableComponent);
  fixture.componentRef.setInput('source', source());
  const automaticDiscovery = vi.spyOn(fixture.componentInstance, 'discover');
  fixture.detectChanges();
  await fixture.whenStable();
  return {
    fixture,
    automaticDiscovery,
    page: fixture.componentInstance,
    getCatalogTables,
    protection,
    product,
    calls,
    auth,
    info,
    revision,
    router,
    approve: () => {
      approved = true;
    },
    revoke: () => {
      approved = false;
    },
    wrongFingerprint: () => {
      protectionFingerprint = { ...fp, database: 'other' };
    },
    wrongHostedIdentity: () => {
      protectionFingerprint = {
        ...fp,
        engineIdentity: 'sqlite-file-route-v1:' + 'b'.repeat(64),
      };
    },
  };
}

describe('managed table rendered consumer', () => {
  it.each([
    {
      status: 404,
      body: { error: 'private detail', code: 'NOT_FOUND', field: 'project' },
      problem: 'project-not-found',
    },
    {
      status: 404,
      body: { error: 'private detail', code: 'NOT_FOUND', field: 'source' },
      problem: 'database-not-found',
    },
    { status: 404, body: 'private detail', problem: 'read-failed' },
    { status: 0, body: 'private detail', problem: 'agent-unreachable' },
    {
      status: 403,
      body: { error: 'private detail', code: 'NOT_FOUND', field: 'project' },
      problem: 'access-denied',
    },
  ])(
    'renders discovery $problem and retries discovery only through Check again',
    async ({ status, body, problem }) => {
      let failing = true;
      const h = await mount(() =>
        failing
          ? throwError(() => new HttpErrorResponse({ status, error: body }))
          : of(catalog()),
      );
      try {
        const first = requiredFixture(
          h.automaticDiscovery.mock.results[0],
          'initial discovery',
        );
        if (first.type !== 'return')
          throw new Error('Discovery did not return its operation.');
        await first.value;
        await h.fixture.whenStable();
        expect(h.page.discoveryProblem()).toEqual({
          problem,
          ref: {
            storeId: source().ref.storeId,
            project: 'owned',
            env: 'local',
            source: 'catalog',
            table: { schema: 'main', name: 'B' },
          },
        });
        const root: HTMLElement = h.fixture.nativeElement;
        expect(
          root
            .querySelector('[data-testid="link-problem"]')
            ?.getAttribute('data-problem'),
        ).toBe(problem);
        expect(root.textContent).not.toContain('private detail');
        expect(h.page.mode()).toBe('controlled');
        expect(h.page.rows()).toEqual([]);
        expect(h.page.columns()).toEqual([]);
        const legacy: boolean[] = [];
        h.page.legacy.subscribe((value) => legacy.push(value));
        failing = false;
        const checkAgain = requiredFixture(
          root.querySelector<HTMLElement>('[data-testid="link-check-again"]'),
          'Check again',
        );
        checkAgain.click();
        const retry = requiredFixture(
          h.automaticDiscovery.mock.results[1],
          'explicit discovery retry',
        );
        if (retry.type !== 'return')
          throw new Error('Retry did not return its operation.');
        await retry.value;
        await h.fixture.whenStable();
        expect(h.getCatalogTables).toHaveBeenCalledTimes(2);
        expect(legacy).toEqual([false]);
        expect(h.page.discoveryProblem()).toBeUndefined();
        expect(root.querySelector('[data-testid="link-problem"]')).toBeNull();
        expect(root.textContent).toContain('Read table');
        expect(h.protection).not.toHaveBeenCalled();
        expect(h.product.productTableContext).not.toHaveBeenCalled();
        expect(h.calls).toEqual([]);
        expect(h.page.rows()).toEqual([]);
        expect(h.page.columns()).toEqual([]);
      } finally {
        h.fixture.destroy();
      }
    },
  );

  it('clears a discovery problem on leave and refuses a late failure from a replaced source', async () => {
    const deferred = new Subject<unknown>();
    let hold = false;
    const h = await mount(() => (hold ? deferred : of(catalog())));
    try {
      hold = true;
      const old = h.page.discover();
      hold = false;
      await h.router.navigateByUrl(source('A').href);
      h.fixture.componentRef.setInput('source', source('A'));
      await h.fixture.whenStable();
      deferred.error(
        new HttpErrorResponse({
          status: 404,
          error: { error: 'private', code: 'NOT_FOUND', field: 'project' },
        }),
      );
      await old;
      await h.fixture.whenStable();
      expect(h.page.discoveryProblem()).toBeUndefined();
      expect(
        h.fixture.nativeElement.querySelector('[data-testid="link-problem"]'),
      ).toBeNull();
      expect(h.protection).not.toHaveBeenCalled();
      expect(h.calls).toEqual([]);
      h.getCatalogTables.mockImplementation(() =>
        throwError(() => new HttpErrorResponse({ status: 403 })),
      );
      await h.page.discover();
      await h.fixture.whenStable();
      expect(h.page.discoveryProblem()?.problem).toBe('access-denied');
      h.fixture.componentRef.setInput('active', false);
      await h.fixture.whenStable();
      expect(h.page.discoveryProblem()).toBeUndefined();
      expect(h.page.rows()).toEqual([]);
      expect(h.page.columns()).toEqual([]);
    } finally {
      h.fixture.destroy();
    }
  });

  it('discovers first, refuses B, then reads approved B absent from native list only on explicit Read, purges on revoke and freshly reads A', async () => {
    const h = await mount();
    const initialCall = requiredFixture(
      h.automaticDiscovery.mock.results[0],
      'automatic initial discovery call',
    );
    if (initialCall.type !== 'return')
      throw new Error('Automatic discovery did not return its operation.');
    await initialCall.value;
    await h.fixture.whenStable();
    expect(h.calls).toEqual([]);
    expect(h.fixture.nativeElement.textContent).toContain('Read table');
    await h.page.read();
    await h.fixture.whenStable();
    expect(h.calls).toEqual(['table/read']);
    expect(h.page.rows()).toEqual([]);
    h.approve();
    await h.fixture.whenStable();
    expect(h.calls).toHaveLength(1); // approval never replays.
    await h.page.read();
    await h.fixture.whenStable();
    expect(h.calls).toEqual(['table/read', 'table/read', 'resolve']);
    expect(h.fixture.nativeElement.textContent).toContain('9007199254740993');
    expect(h.page.columns()).toEqual(['id', 'name']);
    h.revoke();
    await h.page.read();
    await h.fixture.whenStable();
    expect(h.page.rows()).toEqual([]);
    expect(h.fixture.nativeElement.textContent).not.toContain(
      '9007199254740993',
    );
    await h.router.navigateByUrl(source('A').href);
    h.fixture.componentRef.setInput('source', source('A'));
    await h.fixture.whenStable();
    await h.page.read();
    await h.fixture.whenStable();
    expect(h.page.rows()[0][1]).toBe('A');
    expect(h.getCatalogTables).toHaveBeenLastCalledWith(
      source().ref,
      'local',
      'catalog',
    );
    h.fixture.destroy();
  });
  it('keeps present markers terminal with missing profile and verifies fresh protection against original witness', async () => {
    const h = await mount(undefined, false);
    await h.page.read();
    expect(h.calls).toEqual([]);
    expect(h.page.mode()).toBe('controlled');
    h.fixture.destroy();
    TestBed.resetTestingModule();
    const other = await mount();
    other.wrongFingerprint();
    await other.page.read();
    expect(other.calls).toEqual([]);
    expect(other.page.rows()).toEqual([]);
    other.fixture.destroy();
  });
  it('rejects a different supported hosted identity under the same tuple instead of replacing the expected native witness', async () => {
    const h = await mount();
    h.wrongHostedIdentity();
    await h.page.read();
    await h.fixture.whenStable();
    expect(h.protection).toHaveBeenCalledWith(
      { spaceID: 'S1', projectId: 'P1', connectionId: 'C1' },
      'C1',
      expect.any(AbortSignal),
    );
    expect(h.calls).toEqual([]);
    expect(h.page.rows()).toEqual([]);
    h.fixture.destroy();
  });

  it('does not convert a late missing marker to legacy and cancels deferred discovery on leave', async () => {
    let value: unknown = catalog();
    const h = await mount(() => of(value));
    value = { tables: [], views: [] };
    await h.page.discover();
    expect(h.page.mode()).toBe('controlled');
    expect(h.calls).toEqual([]);
    h.fixture.destroy();
    TestBed.resetTestingModule();
    const pending = new Subject<unknown>();
    const late = await mount(() => pending);
    late.fixture.componentRef.setInput('active', false);
    late.fixture.detectChanges();
    pending.next({ tables: [], views: [] });
    await late.fixture.whenStable();
    expect(late.page.mode()).not.toBe('legacy');
    expect(late.calls).toEqual([]);
    late.fixture.destroy();
  });
  it.each(['source', 'actor', 'native', 'product', 'leave', 'visit'] as const)(
    'does not transfer an explicit A click through deferred discovery to a replacement %s',
    async (boundary) => {
      let defer = false;
      const discoveries: Subject<unknown>[] = [];
      const h = await mount(() => {
        if (!defer) return of(catalog());
        const pending = new Subject<unknown>();
        discoveries.push(pending);
        return pending;
      });
      await h.router.navigateByUrl(source('A').href);
      h.fixture.componentRef.setInput('source', source('A'));
      await h.fixture.whenStable();
      defer = true;
      const read = vi.spyOn(h.page, 'read');
      const clickRead = () => {
        const buttons = Array.from(
          h.fixture.nativeElement.querySelectorAll('ion-button'),
        ) as HTMLElement[];
        const button = buttons.find(
          (value) => value.textContent?.trim() === 'Read table',
        );
        if (!button)
          throw new Error('The actual Read table control is missing.');
        button.click();
        const result = read.mock.results.at(-1);
        if (!result) throw new Error('The explicit read was not dispatched.');
        return result.value as Promise<void>;
      };
      const original = clickRead();
      expect(read).toHaveBeenCalledTimes(1);
      expect(discoveries).toHaveLength(1);
      if (boundary === 'source') {
        await h.router.navigateByUrl(source('B').href);
        h.fixture.componentRef.setInput('source', source('B'));
      } else if (boundary === 'actor') {
        h.auth.next({ status: 'authenticated', user: { uid: 'replacement' } });
      } else if (boundary === 'native') {
        h.info.set({ securityContextId: 'replacement-native' });
      } else if (boundary === 'product') {
        h.revision.update((value) => value + 1);
      } else {
        h.fixture.componentRef.setInput('active', false);
        h.fixture.detectChanges();
        if (boundary === 'visit')
          h.fixture.componentRef.setInput('active', true);
      }
      h.fixture.detectChanges();
      // Finish the replacement discovery before the old click's continuation can run.
      // Every invocation has its own Subject; none shares the old A response.
      if (boundary !== 'leave') {
        const replacement = discoveries[1];
        if (!replacement)
          throw new Error(
            'Replacement context did not start its own discovery.',
          );
        replacement.next(catalog());
        replacement.complete();
      }
      const pending = discoveries[0];
      if (!pending)
        throw new Error('Original explicit A discovery is missing.');
      pending.next(catalog());
      pending.complete();
      await original;
      await h.fixture.whenStable();
      expect(h.protection).not.toHaveBeenCalled();
      expect(h.product.productTableContext).not.toHaveBeenCalled();
      expect(h.calls).toEqual([]);
      expect(h.page.rows()).toEqual([]);
      // A genuinely NEW click belongs to the current context and can read exactly once.
      defer = false;
      h.approve();
      if (boundary === 'leave') {
        h.fixture.componentRef.setInput('active', true);
        await h.fixture.whenStable();
      }
      await clickRead();
      await h.fixture.whenStable();
      expect(h.protection).toHaveBeenCalledTimes(1);
      expect(h.product.productTableContext).toHaveBeenCalledTimes(1);
      expect(h.calls).toEqual(['table/read', 'resolve']);
      expect(h.page.rows()[0][1]).toBe(boundary === 'source' ? 'B' : 'A');
      h.fixture.destroy();
    },
  );

  it('allows an unchanged explicit A intent through its own discovery ticket without self-cancelling', async () => {
    const h = await mount();
    await h.router.navigateByUrl(source('A').href);
    h.fixture.componentRef.setInput('source', source('A'));
    await h.fixture.whenStable();
    await h.page.read();
    await h.fixture.whenStable();
    expect(h.protection).toHaveBeenCalledTimes(1);
    expect(h.calls).toEqual(['table/read', 'resolve']);
    expect(h.page.rows()[0][1]).toBe('A');
    h.fixture.destroy();
  });

  it('purges accepted rows on raw same-UID refresh and never auto-reads under the replacement actor or product revision', async () => {
    const h = await mount();
    h.approve();
    await h.page.read();
    expect(h.page.rows()).toHaveLength(1);
    const count = h.calls.length;
    h.auth.next({ status: 'authenticated', user: { uid: 'native' } });
    await h.fixture.whenStable();
    expect(h.page.rows()).toEqual([]);
    expect(h.calls).toHaveLength(count);
    h.info.set({ securityContextId: 'native-2' });
    h.revision.update((value) => value + 1);
    await h.fixture.whenStable();
    expect(h.calls).toHaveLength(count);
    h.fixture.destroy();
  });
});
