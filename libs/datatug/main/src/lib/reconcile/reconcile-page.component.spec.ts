import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ProjectService } from '../services/project/project.service';
import { QueriesService } from '../queries/queries.service';
import { ReconcileClientService } from './reconcile-client.service';
import { RECONCILE_FIXTURES } from './reconcile-fixtures';
import { ReconcilePageComponent } from './reconcile-page.component';
import type { ReconcileResponse } from './reconcile.models';

const ref = { storeId: 'localhost:8989', projectId: 'factories' };

const projectFull = {
  id: 'factories',
  title: 'Factories',
  access: 'private',
  dbDrivers: [
    {
      id: 'sqlite3',
      servers: [
        {
          id: 'local',
          server: { driver: 'sqlite3', host: '' },
          catalogs: ['a', 'b', 'c'].map((x) => ({
            id: `factory_${x}`,
            dbModel: 'factory',
            tenants: [`factory-${x}`],
          })),
        },
      ],
    },
  ],
  environments: ['a', 'b', 'c'].map((x) => ({
    id: `factory-${x}-prod`,
    title: `factory-${x}-prod`,
    kind: 'production',
    dbServers: [
      { id: 'l', driver: 'sqlite3', host: '', catalogs: [`factory_${x}`] },
    ],
  })),
};

async function setup(params: Record<string, string>) {
  const responses = new Subject<ReconcileResponse>();
  const reconcile = vi.fn(() => responses.asObservable());
  const query = convertToParamMap(params);
  await TestBed.configureTestingModule({
    imports: [ReconcilePageComponent],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { paramMap: convertToParamMap({}), queryParamMap: query },
          paramMap: of(convertToParamMap({})),
          queryParamMap: of(query),
        },
      },
      { provide: ReconcileClientService, useValue: { reconcile } },
      {
        provide: ProjectService,
        useValue: { getFull: vi.fn(() => of(projectFull)) },
      },
      {
        provide: QueriesService,
        useValue: {
          getLoadedQueriesFolder: vi.fn(() =>
            of({
              id: '~',
              items: [{ id: 'orders' }],
              folders: [{ id: 'reference', items: [{ id: 'countries' }] }],
            }),
          ),
        },
      },
      {
        provide: DatatugNavContextService,
        useValue: { currentProject: of({ ref }), currentEnv: of(undefined) },
      },
      {
        provide: SneatAuthStateService,
        useValue: {
          authState: new BehaviorSubject({
            status: 'authenticated',
            user: { uid: 'u' },
          }),
        },
      },
      {
        provide: AgentContextService,
        useValue: {
          contextFor: () => ({ securityContextId: signal('sc-1') }),
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(ReconcilePageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return {
    fixture,
    el: fixture.nativeElement as HTMLElement,
    reconcile,
    responses,
  };
}

describe('ReconcilePageComponent', () => {
  it('prefills from the address, runs on the agent and renders a late result', async () => {
    const { fixture, el, reconcile, responses } = await setup({
      family: 'factory',
      query: 'reference/countries',
      key: 'code',
    });
    expect(
      [...el.querySelectorAll('[data-environment]')].map((e) =>
        e.getAttribute('data-environment'),
      ),
    ).toEqual(['factory-a-prod', 'factory-b-prod', 'factory-c-prod']);
    expect(
      el.querySelector('[data-testid=reconcile-run-command]')?.textContent,
    ).toBe(
      'datatug reconcile --query reference/countries --key code --family factory',
    );

    el.querySelector<HTMLElement>('[data-testid=reconcile-run]')?.click();
    expect(reconcile).toHaveBeenCalledWith(
      {
        agentStoreId: 'localhost:8989',
        project: 'factories',
        securityContextId: 'sc-1',
      },
      {
        queryId: 'reference/countries',
        // The agent's reconcile.InstanceSelector object, never a list (datatug-cli reconcileapi).
        instances: { family: 'factory' },
        rules: { key: ['code'], mode: 'consensus' },
      },
    );
    // Zoneless: the response lands after the first render, with no manual detectChanges().
    responses.next(RECONCILE_FIXTURES['denied-instance']);
    await fixture.whenStable();
    expect(
      el.querySelector('[data-testid=reconcile-overall-status]')?.textContent,
    ).toContain('Inconclusive');
    expect(
      el.querySelector('[data-testid=reconcile-save-command]')?.textContent,
    ).toBe(
      'datatug reconcile save reference-countries --query reference/countries --key code --family factory',
    );
    expect(
      el.querySelector('[data-testid=reconcile-check-step]')?.textContent,
    ).toBe('{"kind":"reconcile","profile":"reference-countries"}');
  });

  it('does not call the agent while the form is incomplete', async () => {
    const { fixture, el, reconcile } = await setup({ family: 'factory' });
    el.querySelector<HTMLElement>('[data-testid=reconcile-run]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(reconcile).not.toHaveBeenCalled();
    const html = el.innerHTML;
    expect(html).toContain('Choose the saved query');
    expect(html).toContain('Name the columns that identify');
  });

  it('sends the remaining environments when an instance is left out', async () => {
    const { fixture, el, reconcile } = await setup({
      family: 'factory',
      query: 'reference/countries',
      key: 'code',
    });
    (
      fixture.componentInstance as unknown as {
        setIncluded(environment: string, included: boolean): void;
      }
    ).setIncluded('factory-b-prod', false);
    fixture.detectChanges();
    await fixture.whenStable();
    el.querySelector<HTMLElement>('[data-testid=reconcile-run]')?.click();
    expect(reconcile).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        instances: {
          family: 'factory',
          environments: ['factory-a-prod', 'factory-c-prod'],
        },
      }),
    );
  });

  it('refuses to run when every instance is unticked', async () => {
    const { fixture, el, reconcile } = await setup({
      family: 'factory',
      query: 'reference/countries',
      key: 'code',
    });
    const page = fixture.componentInstance as unknown as {
      setIncluded(environment: string, included: boolean): void;
    };
    for (const id of ['factory-a-prod', 'factory-b-prod', 'factory-c-prod'])
      page.setIncluded(id, false);
    fixture.detectChanges();
    await fixture.whenStable();
    el.querySelector<HTMLElement>('[data-testid=reconcile-run]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(reconcile).not.toHaveBeenCalled();
    expect(el.innerHTML).toContain('Tick at least two instances to compare.');
  });

  it('refuses to run when every requested environment is unticked', async () => {
    const { fixture, el, reconcile } = await setup({
      family: 'factory',
      env: 'factory-a-prod,factory-b-prod',
      query: 'reference/countries',
      key: 'code',
    });
    const page = fixture.componentInstance as unknown as {
      setIncluded(environment: string, included: boolean): void;
    };
    page.setIncluded('factory-a-prod', false);
    page.setIncluded('factory-b-prod', false);
    fixture.detectChanges();
    await fixture.whenStable();
    el.querySelector<HTMLElement>('[data-testid=reconcile-run]')?.click();
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('runs a saved profile by id', async () => {
    const { el, reconcile } = await setup({ profile: 'reference-countries' });
    el.querySelector<HTMLElement>('[data-testid=reconcile-run]')?.click();
    expect(reconcile).toHaveBeenCalledWith(expect.anything(), {
      profileId: 'reference-countries',
    });
  });

  it('marks the result as from an earlier run once the rule changes', async () => {
    const { fixture, el, responses } = await setup({
      family: 'factory',
      query: 'reference/countries',
      key: 'code',
    });
    el.querySelector<HTMLElement>('[data-testid=reconcile-run]')?.click();
    responses.next(RECONCILE_FIXTURES['denied-instance']);
    await fixture.whenStable();
    expect(el.querySelector('[data-testid=reconcile-stale]')).toBeNull();
    (
      fixture.componentInstance as unknown as {
        keyText: { set(v: string): void };
      }
    ).keyText.set('code, name');
    fixture.detectChanges();
    expect(
      el.querySelector('[data-testid=reconcile-stale]')?.textContent,
    ).toContain('From an earlier run');
  });

  it('labels the run button without a count when no database is selected', async () => {
    const none = await setup({ family: 'factory', tenant: 'nobody' });
    expect(
      none.el.querySelector('[data-testid=reconcile-run]')?.textContent?.trim(),
    ).toBe('Reconcile');
    TestBed.resetTestingModule();
    const some = await setup({ family: 'factory' });
    expect(
      some.el.querySelector('[data-testid=reconcile-run]')?.textContent?.trim(),
    ).toBe('Reconcile 3 databases');
  });
});
