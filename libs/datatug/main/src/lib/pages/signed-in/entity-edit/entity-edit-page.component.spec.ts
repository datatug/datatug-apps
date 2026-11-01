import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { SneatAuthStateService } from '@sneat/auth-core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { PopoverController } from '@ionic/angular';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { ProjectAssetsReadService } from '../../../services/project/project-assets-read.service';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { DatatugServicesStoreModule } from '../../../services/repo/datatug-services-store.module';
import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';

import { EntityEditPageComponent } from './entity-edit-page.component';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { EntityService } from '../../../services/unsorted/entity.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { IProjectContext } from '../../../nav/nav-models';
import { IEntity } from '../../../models/definition/metapedia/entity';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

describe('Legacy entity-file form is unavailable for this share cut', () => {
  const project: IProjectContext = {
    ref: { projectId: 'p1', storeId: 'localhost:8989' },
  };
  const scopes: readonly [string, IProjectContext | undefined][] = [
    ['unqualified local', project],
    [
      'explicit loopback',
      { ref: { projectId: 'p1', storeId: 'http-127.0.0.1:8989' } },
    ],
    ['qualified local branch', { ref: { ...project.ref, branch: 'main' } }],
    [
      'qualified local API',
      { ref: { ...project.ref, projectApi: 'local', branch: 'main' } },
    ],
    ['Cloud', { ref: { projectId: 'p1', storeId: 'firestore' } }],
    [
      'Space',
      { ref: { projectId: 'p1', storeId: 'firestore', spaceID: 'space' } },
    ],
    ['GitHub', { ref: { projectId: 'r@o@d', storeId: 'github.com' } }],
    [
      'registered GitHub',
      {
        ref: {
          projectId: 'r@o@d',
          storeId: 'github.com',
          projectApi: 'cloud',
          branch: 'main',
        },
      },
    ],
    [
      'remote agent',
      { ref: { projectId: 'p1', storeId: 'https-agent.example.test' } },
    ],
    ['project not loaded', undefined],
  ];
  let createEntity: ReturnType<typeof vi.fn>;
  let getAllEntities: ReturnType<typeof vi.fn>;
  let goEntity: ReturnType<typeof vi.fn>;
  let popover: { create: ReturnType<typeof vi.fn> };
  let projects: BehaviorSubject<IProjectContext | undefined>;
  let account: BehaviorSubject<{ status: string; user?: { uid: string } }>;
  let security: ReturnType<typeof signal<string>>;

  async function mount(
    entityId: string | null = null,
    selection?: { selected: IProjectContext | undefined },
  ) {
    const selected = selection ? selection.selected : project;
    createEntity = vi.fn();
    getAllEntities = vi.fn(() => of([]));
    goEntity = vi.fn();
    popover = { create: vi.fn() };
    projects = new BehaviorSubject<IProjectContext | undefined>(selected);
    account = new BehaviorSubject<{ status: string; user?: { uid: string } }>({
      status: 'authenticated',
      user: { uid: 'alice' },
    });
    security = signal('agent-a');
    TestBed.overrideComponent(EntityEditPageComponent, {
      remove: {
        imports: [DatatugServicesStoreModule, DatatugServicesUnsortedModule],
      },
    });
    await TestBed.configureTestingModule({
      imports: [EntityEditPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: { get: () => entityId } } },
        },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: projects },
        },
        { provide: SneatAuthStateService, useValue: { authState: account } },
        {
          provide: AgentContextService,
          useValue: { contextFor: () => ({ securityContextId: security }) },
        },
        { provide: EntityService, useValue: { createEntity, getAllEntities } },
        { provide: DatatugNavService, useValue: { goEntity } },
        { provide: PopoverController, useValue: popover },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(EntityEditPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }
  const element = (f: ComponentFixture<unknown>): HTMLElement =>
    f.nativeElement;
  const button = (f: ComponentFixture<unknown>) =>
    element(f).querySelector('[data-testid="create-entity"]') as
      (HTMLElement & { disabled: boolean }) | null;
  const draft = (): IEntity => ({
    title: 'Retained draft',
    fields: [
      { id: 'Code', type: 'string', namePattern: { regexp: '^[A-Z]+$' } },
    ],
    extends: { def: 'https://example.test/entity.json' },
  });

  describe.each([null, 'ExistingEntity'])('entry entityId=%s', (entityId) => {
    it.each(scopes)(
      'renders an honest unavailable state for %s and never dispatches a programmatic submit',
      async (_name, selected) => {
        const f = await mount(entityId, { selected });
        const retained = draft();
        f.componentInstance.entity.set(retained);
        await f.whenStable();
        expect(
          element(f).querySelector('[data-testid="entity-create-unavailable"]')
            ?.textContent,
        ).toContain('Creating and editing entity files is not available');
        expect(
          element(f).querySelector('[data-testid="entity-create-unavailable"]')
            ?.textContent,
        ).toContain('Existing definitions remain readable');
        expect(
          (
            element(f).querySelector(
              'ion-input[label="Name"]',
            ) as HTMLInputElement
          ).disabled,
        ).toBe(true);
        if (entityId) expect(button(f)).toBeNull();
        else {
          expect(button(f)?.disabled).toBe(true);
          button(f)?.click();
        }
        f.componentInstance.createEntity();
        expect(f.componentInstance.canCreate()).toBe(false);
        expect(getAllEntities).not.toHaveBeenCalled();
        expect(createEntity).not.toHaveBeenCalled();
        expect(goEntity).not.toHaveBeenCalled();
        expect(f.componentInstance.entity()).toBe(retained);
        expect(element(f).textContent).not.toContain('Enter a name.');
      },
    );
  });

  it('blocks private preflight and save entry points before discovery or mutation', async () => {
    const f = await mount();
    const then = vi.fn(),
      failed = vi.fn();
    f.componentInstance.entity.set({ title: 'Retained draft', fields: [] });
    f.componentInstance['readExistingIds'](project, true, then, failed);
    f.componentInstance['save'](
      project,
      'RetainedDraft',
      'Retained draft',
      f.componentInstance['intentIdentity'](),
    );
    expect(getAllEntities).not.toHaveBeenCalled();
    expect(createEntity).not.toHaveBeenCalled();
    expect(then).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    expect(goEntity).not.toHaveBeenCalled();
  });

  it.each(['account', 'status', 'agent', 'account-roundtrip'] as const)(
    'keeps the draft and dispatches nothing after idle %s replacement and cached re-entry',
    async (transition) => {
      const f = await mount();
      const retained = draft();
      f.componentInstance.entity.set(retained);
      f.componentInstance['existingEntityIds'].set(['RetainedDraft']);
      f.componentInstance.nameTouched.set(true);
      f.componentInstance.ionViewWillLeave();
      if (transition === 'agent') security.set('agent-b');
      else
        account.next({
          status: transition === 'status' ? 'pending' : 'authenticated',
          user: { uid: 'bob' },
        });
      if (transition === 'account-roundtrip')
        account.next({ status: 'authenticated', user: { uid: 'alice' } });
      f.componentInstance.ionViewWillEnter();
      f.componentInstance.createEntity();
      await f.whenStable();
      expect(f.componentInstance.entity()).toBe(retained);
      expect(f.componentInstance.nameError()).toBeUndefined();
      expect(element(f).textContent).not.toContain('already exists');
      expect(button(f)?.disabled).toBe(true);
      expect(getAllEntities).not.toHaveBeenCalled();
      expect(createEntity).not.toHaveBeenCalled();
      expect(goEntity).not.toHaveBeenCalled();
    },
  );

  it('keeps property controls read-only and never opens a dialog or changes retained metadata', async () => {
    const f = await mount();
    const retained = draft();
    f.componentInstance.entity.set(retained);
    await f.whenStable();
    for (const property of element(f).querySelectorAll('ion-card ion-button'))
      expect((property as HTMLElement & { disabled: boolean }).disabled).toBe(
        true,
      );
    await f.componentInstance.addProperty(new Event('click'));
    f.componentInstance.deleteField('Code');
    f.componentInstance['updateEntityTitle']('Changed');
    expect(popover.create).not.toHaveBeenCalled();
    expect(f.componentInstance.entity()).toBe(retained);
    expect(f.componentInstance.entity().fields[0].namePattern).toEqual({
      regexp: '^[A-Z]+$',
    });
    expect(getAllEntities).not.toHaveBeenCalled();
    expect(createEntity).not.toHaveBeenCalled();
  });

  it('retains ordinary divider headers and the disabled block submit below the last field', async () => {
    const f = await mount();
    const cards = Array.from(element(f).querySelectorAll('ion-card'));
    expect(cards).toHaveLength(2);
    for (const card of cards)
      expect(card.firstElementChild?.tagName).toBe('ION-ITEM-DIVIDER');
    expect(button(f)?.getAttribute('expand')).toBe('block');
    expect(button(f)?.getAttribute('fill')).toBeNull();
    expect(cards[1].nextElementSibling?.contains(button(f))).toBe(true);
  });

  // Model an already-dispatched legacy request only. This override is test-local:
  // every current product entry above remains unavailable, including local.
  it.each(['success', 'error'] as const)(
    'ignores a simulated prior legacy %s acknowledgement once the unavailable guard is restored',
    async (outcome) => {
      const f = await mount();
      const response = new Subject<{ id: string; dbo: { title: string } }>();
      createEntity.mockReturnValue(response);
      const retained: IEntity = { title: 'Retained draft', fields: [] };
      f.componentInstance.entity.set(retained);
      const priorAvailability = vi
        .spyOn(f.componentInstance, 'unavailableReason')
        .mockReturnValue(undefined);
      try {
        f.componentInstance['save'](
          project,
          'RetainedDraft',
          'Retained draft',
          f.componentInstance['intentIdentity'](),
        );
        expect(createEntity).toHaveBeenCalledOnce();
      } finally {
        priorAvailability.mockRestore();
      }
      f.componentInstance.ionViewWillLeave();
      f.componentInstance.ionViewWillEnter();
      security.set('agent-b');
      account.next({ status: 'authenticated', user: { uid: 'bob' } });
      if (outcome === 'success')
        response.next({
          id: 'RetainedDraft',
          dbo: { title: 'Prior response' },
        });
      else response.error(new Error('Prior response'));
      await f.whenStable();
      expect(goEntity).not.toHaveBeenCalled();
      expect(createEntity).toHaveBeenCalledOnce();
      expect(f.componentInstance.entity()).toBe(retained);
      expect(element(f).textContent).not.toContain('Prior response');
    },
  );

  it('does not apply a simulated pending discovery after the unavailable guard closes', async () => {
    const f = await mount();
    const discovery = new Subject<{ id: string }[]>();
    getAllEntities.mockReturnValue(discovery);
    const then = vi.fn();
    const priorAvailability = vi
      .spyOn(f.componentInstance, 'unavailableReason')
      .mockReturnValue(undefined);
    try {
      f.componentInstance['readExistingIds'](project, true, then);
    } finally {
      priorAvailability.mockRestore();
    }
    discovery.next([{ id: 'PriorActorEntity' }]);
    await f.whenStable();
    expect(then).not.toHaveBeenCalled();
    expect(f.componentInstance['existingEntityIds']()).toBeUndefined();
    expect(createEntity).not.toHaveBeenCalled();
    expect(goEntity).not.toHaveBeenCalled();
  });
});
describe('EntityEditPage provides its own services', () => {
  it('opens without an ancestor providing EntityService (the page imports the service modules)', async () => {
    await TestBed.configureTestingModule({
      imports: [EntityEditPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        provideHttpClient(),
        provideHttpClientTesting(),
        // The app supplies auth and Firestore; the page itself must supply EntityService and what it needs.
        { provide: ProjectAssetsReadService, useValue: {} },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: { get: () => null } } },
        },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: of(undefined) },
        },
        { provide: DatatugNavService, useValue: { goEntity: vi.fn() } },
        { provide: PopoverController, useValue: { create: vi.fn() } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(EntityEditPageComponent);
    expect(() => fixture.detectChanges()).not.toThrow();
    expect(fixture.debugElement.injector.get(EntityService)).toBeInstanceOf(
      EntityService,
    );
  });
});

/**
 * Regression for the zoneless bug class this repo hit in
 * pages/signed-in/project/project-page.component.ts (PR #95) and is now
 * guarded fleet-wide by tools/check-zoneless-fields.mjs: `backUrl` used to
 * be a plain field, written from inside the `.subscribe()` callback in the
 * constructor. This app runs `provideZonelessChangeDetection()`
 * (apps/datatug-app/src/main.ts), so a plain-field write from an async
 * callback never schedules a repaint on its own — the back button would
 * keep pointing at "/" forever once the real project context arrived, with
 * no unrelated event around to accidentally mask the gap.
 *
 * Uses a `Subject`, not `of(...)`, so the project arrives strictly after the
 * initial render — matching real nav-context timing — and never calls
 * `fixture.detectChanges()` again afterwards, relying only on
 * `fixture.whenStable()` to prove the signal write alone re-renders the
 * back button with no manual intervention.
 */
describe('EntityEditPage re-targets the back button once the project arrives (zoneless)', () => {
  let fixture: ComponentFixture<EntityEditPageComponent>;
  let currentProject$: Subject<IProjectContext | undefined>;

  beforeEach(async () => {
    currentProject$ = new Subject<IProjectContext | undefined>();

    TestBed.overrideComponent(EntityEditPageComponent, {
      remove: {
        imports: [DatatugServicesStoreModule, DatatugServicesUnsortedModule],
      },
    });
    await TestBed.configureTestingModule({
      imports: [EntityEditPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null } },
          },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: currentProject$.asObservable(),
            currentEnv: of(undefined),
          },
        },
        {
          provide: EntityService,
          useValue: {
            createEntity: vi.fn(),
            getAllEntities: vi.fn(() => of([])),
          },
        },
        { provide: DatatugNavService, useValue: { goEntity: vi.fn() } },
        { provide: PopoverController, useValue: { create: vi.fn() } },
      ],
    })
      // The component imports a module that provides EntityService locally.
      // Override that provider too; keep the real Ionic template for this repaint regression.
      .overrideProvider(EntityService, { useValue: { createEntity: vi.fn() } })
      .compileComponents();

    fixture = TestBed.createComponent(EntityEditPageComponent);
  });

  function findBackButton(): HTMLElement & { defaultHref?: string } {
    return fixture.nativeElement.querySelector(
      'ion-back-button',
    ) as HTMLElement & { defaultHref?: string };
  }

  it('points the back button at the project entities list once it arrives, with no explicit detectChanges()', async () => {
    fixture.detectChanges(); // initial render — no project has arrived yet
    expect(findBackButton().defaultHref).toBe('/');

    const project: IProjectContext = {
      ref: { projectId: 'p1', storeId: 'firestore' },
    };

    // The project arrives strictly after the initial render — no
    // detectChanges() call between this and the assertion below; only
    // whenStable().
    currentProject$.next(project);
    await fixture.whenStable();

    expect(findBackButton().defaultHref).toBe(
      '/store/firestore/project/p1/meanings',
    );
  });

  // G-A1c: the address is the one `projectUrl()` writes, so a GitHub project goes back to its short address.
  it.each([
    [
      'an agent project',
      { projectId: 'datatug-demo-project', storeId: 'localhost:8989' },
      '/store/localhost:8989/project/datatug-demo-project/meanings',
    ],
    [
      'a GitHub project',
      { projectId: 'chinook-demo@datatug@', storeId: 'github.com' },
      '/project/github.com/datatug/chinook-demo/meanings',
    ],
    [
      'a GitHub project in a folder',
      { projectId: 'r@o@d', storeId: 'github.com' },
      '/project/github.com/o/r/d/-/meanings',
    ],
  ])(
    'points the back button at the entities list of %s',
    async (_name, ref, href) => {
      fixture.detectChanges();
      currentProject$.next({ ref } as IProjectContext);
      await fixture.whenStable();

      expect(findBackButton().defaultHref).toBe(href);
    },
  );
});
