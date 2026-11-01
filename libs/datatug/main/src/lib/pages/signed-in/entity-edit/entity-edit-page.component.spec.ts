import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { SneatAuthStateService } from '@sneat/auth-core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { PopoverController } from '@ionic/angular';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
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
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

describe('EntityEditPage create form (real template)', () => {
  const project: IProjectContext = {
    ref: { projectId: 'p1', storeId: 'localhost:8989' },
  };
  let createEntity: ReturnType<typeof vi.fn>;
  let getAllEntities: ReturnType<typeof vi.fn>;
  let goEntity: ReturnType<typeof vi.fn>;
  let popover: { create: ReturnType<typeof vi.fn> };
  let dismissal: { role?: string; data?: unknown };
  let projects: BehaviorSubject<IProjectContext | undefined>;
  let security: ReturnType<typeof signal<string>>;
  let account: BehaviorSubject<{ status: string; user?: { uid: string } }>;

  function replaceIntent(kind: 'agent' | 'account' | 'status'): void {
    if (kind === 'agent') security.set('agent-b');
    else
      account.next({
        status: kind === 'status' ? 'pending' : 'authenticated',
        user: { uid: kind === 'account' ? 'bob' : 'alice' },
      });
  }

  async function mount(
    entityId: string | null = null,
    selected: IProjectContext | undefined = project,
  ) {
    security = signal('agent-a');
    account = new BehaviorSubject<{ status: string; user?: { uid: string } }>({
      status: 'authenticated',
      user: { uid: 'alice' },
    });
    createEntity = vi.fn();
    getAllEntities = vi.fn(() => of([]));
    goEntity = vi.fn();
    dismissal = { role: 'cancel' };
    projects = new BehaviorSubject<IProjectContext | undefined>(selected);
    popover = {
      create: vi.fn(() =>
        Promise.resolve({
          present: () => Promise.resolve(),
          onDidDismiss: () => Promise.resolve(dismissal),
        }),
      ),
    };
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
        { provide: SneatAuthStateService, useValue: { authState: account } },
        {
          provide: AgentContextService,
          useValue: { contextFor: () => ({ securityContextId: security }) },
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: { get: () => entityId } } },
        },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: projects },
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
  const el = (f: ComponentFixture<unknown>) => f.nativeElement as HTMLElement;
  const createButton = (f: ComponentFixture<unknown>) =>
    el(f).querySelector('[data-testid="create-entity"]') as HTMLElement & {
      disabled: boolean;
    };
  async function typeName(f: ComponentFixture<unknown>, value: string) {
    const input = el(f).querySelector(
      'ion-input[label="Name"]',
    ) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new CustomEvent('ionInput'));
    await f.whenStable();
    f.detectChanges();
  }

  it('shows the name error only after the field was left, and keeps Create disabled while the name is empty', async () => {
    const f = await mount();
    expect(createButton(f).disabled).toBe(true);
    expect(el(f).querySelector('[role="alert"]')).toBeNull();
    el(f)
      .querySelector('ion-input[label="Name"]')
      ?.dispatchEvent(new CustomEvent('ionBlur'));
    f.detectChanges();
    expect(el(f).innerHTML).toContain('Enter a name.');
    createButton(f).click();
    expect(createEntity).not.toHaveBeenCalled();
    await typeName(f, 'Customer');
    expect(el(f).querySelector('[role="alert"]')).toBeNull();
    expect(createButton(f).disabled).toBe(false);
  });

  it('has a solid block Create button directly under the properties card, and the cards have divider headers', async () => {
    const f = await mount();
    const button = createButton(f);
    expect(button.getAttribute('expand')).toBe('block');
    expect(button.getAttribute('fill')).toBeNull();
    const cards = Array.from(el(f).querySelectorAll('ion-card'));
    expect(cards).toHaveLength(2);
    for (const card of cards)
      expect(card.firstElementChild?.tagName).toBe('ION-ITEM-DIVIDER');
    expect(cards[1].nextElementSibling?.contains(button)).toBe(true);
  });

  it('creates once while in flight, with an ID derived from the name, then opens the entity', async () => {
    const f = await mount();
    const response = new Subject<{ id: string; dbo: { title: string } }>();
    createEntity.mockReturnValue(response);
    await typeName(f, 'Customer orders');
    createButton(f).click();
    createButton(f).click();
    f.detectChanges();
    expect(createEntity).toHaveBeenCalledOnce();
    expect(createEntity).toHaveBeenCalledWith(project.ref, {
      fields: [],
      id: 'CustomerOrders',
      title: 'Customer orders',
    });
    expect(createButton(f).disabled).toBe(true);
    expect(createButton(f).querySelector('ion-spinner')).not.toBeNull();
    response.next({ id: 'CustomerOrders', dbo: { title: 'Customer orders' } });
    expect(goEntity).toHaveBeenCalledWith(project, {
      id: 'CustomerOrders',
      title: 'Customer orders',
    });
  });

  it.each(['agent', 'account', 'status'] as const)(
    'does not send a prior %s intent when its forced discovery arrives after replacement',
    async (kind) => {
      const f = await mount();
      const discovery = new Subject<{ id: string }[]>();
      getAllEntities.mockReturnValue(discovery);
      await typeName(f, 'Preserved draft');
      const draft = f.componentInstance.entity();
      createButton(f).click();
      expect(getAllEntities).toHaveBeenLastCalledWith(project.ref, true);
      expect(f.componentInstance.creating()).toBe(true);

      replaceIntent(kind);
      discovery.next([]);
      await f.whenStable();

      expect(createEntity).not.toHaveBeenCalled();
      expect(goEntity).not.toHaveBeenCalled();
      expect(f.componentInstance.entity()).toBe(draft);
      expect(f.componentInstance.creating()).toBe(false);
      expect(
        el(f).querySelector('[data-testid="create-error"]')?.textContent,
      ).toContain('access changed');
      expect(
        el(f).querySelector('[data-testid="create-error"]')?.textContent,
      ).toContain('Nothing was sent');
      expect(getAllEntities).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['agent', 'success'],
    ['account', 'success'],
    ['status', 'success'],
    ['agent', 'error'],
    ['account', 'error'],
  ] as const)(
    'does not apply or replay a stale %s %s acknowledgement',
    async (kind, outcome) => {
      const f = await mount();
      const response = new Subject<{ id: string; dbo: { title: string } }>();
      createEntity.mockReturnValue(response);
      await typeName(f, 'Preserved draft');
      const draft = f.componentInstance.entity();
      createButton(f).click();
      expect(createEntity).toHaveBeenCalledOnce();

      replaceIntent(kind);
      if (outcome === 'success')
        response.next({
          id: 'PreservedDraft',
          dbo: { title: 'Earlier actor response' },
        });
      else response.error(new Error('Earlier actor response'));
      await f.whenStable();

      expect(goEntity).not.toHaveBeenCalled();
      expect(createEntity).toHaveBeenCalledOnce();
      expect(f.componentInstance.entity()).toBe(draft);
      expect(f.componentInstance.creating()).toBe(false);
      const error = el(f).querySelector(
        '[data-testid="create-error"]',
      )?.textContent;
      expect(error).toContain('access changed while creating');
      expect(error).toContain('Check the original project');
      expect(error).not.toContain('Nothing was sent');
      expect(el(f).textContent).not.toContain('Earlier actor response');
    },
  );

  it.each(['logout-login', 'actor-roundtrip'] as const)(
    'rejects the pending read intent after a synchronous %s ABA transition',
    async (kind) => {
      const f = await mount();
      const discovery = new Subject<{ id: string }[]>();
      getAllEntities.mockReturnValue(discovery);
      await typeName(f, 'Preserved draft');
      const draft = f.componentInstance.entity();
      createButton(f).click();

      account.next(
        kind === 'logout-login'
          ? { status: 'notAuthenticated' }
          : { status: 'authenticated', user: { uid: 'bob' } },
      );
      account.next({ status: 'authenticated', user: { uid: 'alice' } });
      discovery.next([]);
      await f.whenStable();

      expect(createEntity).not.toHaveBeenCalled();
      expect(goEntity).not.toHaveBeenCalled();
      expect(f.componentInstance.entity()).toBe(draft);
      expect(f.componentInstance.creating()).toBe(false);
      expect(
        el(f).querySelector('[data-testid="create-error"]')?.textContent,
      ).toContain('Nothing was sent');
    },
  );

  it.each(['logout-login', 'actor-roundtrip'] as const)(
    'rejects a stale acknowledgement after a synchronous %s ABA transition',
    async (kind) => {
      const f = await mount();
      const response = new Subject<{ id: string; dbo: { title: string } }>();
      createEntity.mockReturnValue(response);
      await typeName(f, 'Preserved draft');
      const draft = f.componentInstance.entity();
      createButton(f).click();

      account.next(
        kind === 'logout-login'
          ? { status: 'notAuthenticated' }
          : { status: 'authenticated', user: { uid: 'bob' } },
      );
      account.next({ status: 'authenticated', user: { uid: 'alice' } });
      response.next({
        id: 'PreservedDraft',
        dbo: { title: 'Earlier actor response' },
      });
      await f.whenStable();

      expect(createEntity).toHaveBeenCalledOnce();
      expect(goEntity).not.toHaveBeenCalled();
      expect(f.componentInstance.entity()).toBe(draft);
      expect(f.componentInstance.creating()).toBe(false);
      expect(
        el(f).querySelector('[data-testid="create-error"]')?.textContent,
      ).toContain('Check the original project');
    },
  );

  it('keeps a current explicit intent across repeated auth emissions with unchanged status and UID', async () => {
    const f = await mount();
    const discovery = new Subject<{ id: string }[]>();
    const response = new Subject<{ id: string; dbo: { title: string } }>();
    getAllEntities.mockReturnValue(discovery);
    createEntity.mockReturnValue(response);
    await typeName(f, 'Current draft');
    createButton(f).click();

    account.next({ status: 'authenticated', user: { uid: 'alice' } });
    discovery.next([]);
    expect(createEntity).toHaveBeenCalledOnce();
    account.next({ status: 'authenticated', user: { uid: 'alice' } });
    response.next({ id: 'CurrentDraft', dbo: { title: 'Current draft' } });
    await f.whenStable();

    expect(goEntity).toHaveBeenCalledWith(project, {
      id: 'CurrentDraft',
      title: 'Current draft',
    });
    expect(f.componentInstance.createError()).toBeUndefined();
  });

  it('shows a failed create next to the button and lets the user try again', async () => {
    const f = await mount();
    createEntity.mockReturnValue(throwError(() => new Error('offline')));
    await typeName(f, 'Customer');
    createButton(f).click();
    await f.whenStable();
    f.detectChanges();
    expect(
      el(f).querySelector('[data-testid="create-error"]')?.outerHTML,
    ).toContain('could not be created');
    expect(createButton(f).disabled).toBe(false);
    expect(goEntity).not.toHaveBeenCalled();
  });

  it('shows the ID derived from the name under the field', async () => {
    const f = await mount();
    expect(el(f).querySelector('[data-testid="entity-id"]')).toBeNull();
    await typeName(f, 'Customer orders');
    expect(
      el(f).querySelector('[data-testid="entity-id"]')?.outerHTML,
    ).toContain('ID: CustomerOrders');
  });

  it.each([
    ['Order', 'order'],
    ['CustomerOrders', 'Customer orders'],
    ['CustomerOrders', 'customer-orders'],
  ])(
    'refuses to overwrite the existing entity %s by creating "%s"',
    async (existingId, typed) => {
      const f = await mount();
      getAllEntities.mockReturnValue(of([{ id: existingId, dbo: {} }]));
      await typeName(f, typed);
      createButton(f).click();
      await f.whenStable();
      f.detectChanges();
      expect(getAllEntities).toHaveBeenLastCalledWith(project.ref, true);
      expect(createEntity).not.toHaveBeenCalled();
      expect(
        el(f).querySelector('[data-testid="name-error"]')?.outerHTML,
      ).toContain(`An entity with ID ${existingId} already exists`);
      expect(createButton(f).disabled).toBe(true);
      // another name is fine again
      await typeName(f, 'Invoice');
      expect(createButton(f).disabled).toBe(false);
    },
  );

  it('reads the entity IDs again at create time, so an entity added since the page opened is found', async () => {
    const f = await mount();
    await typeName(f, 'Order');
    getAllEntities.mockReturnValue(of([{ id: 'ORDER', dbo: {} }]));
    createButton(f).click();
    await f.whenStable();
    f.detectChanges();
    expect(createEntity).not.toHaveBeenCalled();
    expect(
      el(f).querySelector('[data-testid="name-error"]')?.outerHTML,
    ).toContain('ID ORDER already exists');
  });

  it('creates nothing when the existing entities cannot be read', async () => {
    const f = await mount();
    await typeName(f, 'Order');
    getAllEntities.mockReturnValue(throwError(() => new Error('offline')));
    createButton(f).click();
    await f.whenStable();
    f.detectChanges();
    expect(createEntity).not.toHaveBeenCalled();
    expect(
      el(f).querySelector('[data-testid="create-error"]')?.outerHTML,
    ).toContain('nothing was created');
    expect(createButton(f).disabled).toBe(false);
  });

  it('caps the name at 128 characters and rejects a name whose ID would be longer', async () => {
    const f = await mount();
    expect(
      el(f).querySelector('ion-input[label="Name"]')?.getAttribute('maxlength'),
    ).toBe('128');
    await typeName(f, 'a'.repeat(129));
    el(f)
      .querySelector('ion-input[label="Name"]')
      ?.dispatchEvent(new CustomEvent('ionBlur'));
    f.detectChanges();
    expect(f.componentInstance.entityId().length).toBeGreaterThan(128);
    expect(
      el(f).querySelector('[data-testid="name-error"]')?.outerHTML,
    ).toContain('too long');
    expect(createButton(f).disabled).toBe(true);
  });

  it('keeps Create disabled until the project is known', async () => {
    const f = await mount();
    await typeName(f, 'Customer');
    expect(createButton(f).disabled).toBe(false);
    f.componentInstance.project.set(undefined);
    f.detectChanges();
    expect(createButton(f).disabled).toBe(true);
  });

  it('tells a 400 from the agent apart from a connection failure', async () => {
    const f = await mount();
    createEntity.mockReturnValue(
      throwError(() => ({
        status: 400,
        error: { message: 'entity ID is not valid' },
      })),
    );
    await typeName(f, 'Customer');
    createButton(f).click();
    await f.whenStable();
    f.detectChanges();
    const message =
      el(f).querySelector('[data-testid="create-error"]')?.outerHTML ?? '';
    expect(message).toContain(
      'did not accept this entity: entity ID is not valid',
    );
    expect(message).not.toContain('connection');
  });

  it('offers no Save for an existing entity, since saving is not implemented', async () => {
    const f = await mount('Customer');
    expect(el(f).innerHTML).not.toContain('Save');
    expect(createButton(f)).toBeNull();
    expect(
      Array.from(el(f).querySelectorAll('ion-button')).map((b) =>
        b.innerHTML.trim(),
      ),
    ).not.toContain('Save changes');
    expect(
      el(f).querySelector('[data-testid="entity-create-unavailable"]')
        ?.textContent,
    ).toContain('Editing entity files is not available');
    f.componentInstance.createEntity();
    expect(getAllEntities).not.toHaveBeenCalled();
    expect(createEntity).not.toHaveBeenCalled();
  });

  it.each([
    { storeId: 'firestore', projectId: 'p' },
    { storeId: 'firestore', projectId: 'p', spaceID: 'space' },
    { storeId: 'localhost:8989', projectId: 'p', branch: 'main' },
    {
      storeId: 'localhost:8989',
      projectId: 'p',
      branch: 'main',
      projectApi: 'local' as const,
    },
    { storeId: 'github.com', projectId: 'repo@owner@folder' },
    {
      storeId: 'github.com',
      projectId: 'repo@owner@folder',
      branch: 'main',
      projectApi: 'cloud' as const,
    },
    { storeId: 'unknown', projectId: 'p' },
  ])(
    'refuses an unsupported creation connection before discovery or write: %o',
    async (ref) => {
      const f = await mount(null, { ref });
      expect(
        el(f).querySelector('[data-testid="entity-create-unavailable"]')
          ?.textContent,
      ).toContain('not available');
      expect(
        (
          el(f).querySelector('ion-input') as HTMLElement & {
            disabled: boolean;
          }
        ).disabled,
      ).toBe(true);
      expect(createButton(f).disabled).toBe(true);
      // A stale event or a caller invoking the method directly cannot bypass the template.
      f.componentInstance.entity.set({
        id: 'Customer',
        title: 'Customers',
        fields: [],
      });
      f.componentInstance.createEntity();
      await f.componentInstance.addProperty(new Event('click'));
      expect(getAllEntities).not.toHaveBeenCalled();
      expect(createEntity).not.toHaveBeenCalled();
      expect(goEntity).not.toHaveBeenCalled();
      expect(popover.create).not.toHaveBeenCalled();
    },
  );

  it('does not dispatch a pending legacy create after selection changes to a branch-qualified project', async () => {
    const f = await mount();
    const discovery = new Subject<
      { id: string; dbo: Record<string, never> }[]
    >();
    getAllEntities.mockReturnValue(discovery);
    await typeName(f, 'Customer');
    f.componentInstance.createEntity();
    expect(createEntity).not.toHaveBeenCalled();
    projects.next({
      ref: { ...project.ref, branch: 'main', projectApi: 'local' },
    });
    discovery.next([]);
    await f.whenStable();
    expect(createEntity).not.toHaveBeenCalled();
    expect(goEntity).not.toHaveBeenCalled();
    expect(f.componentInstance.creating()).toBe(false);
    expect(
      el(f).querySelector('[data-testid="entity-create-unavailable"]')
        ?.textContent,
    ).toContain('not available');
  });
  it.each(['leave', 'destroy'])(
    'does not dispatch a pending local discovery after %s, including a later cached return',
    async (action) => {
      const f = await mount();
      const discovery = new Subject<
        { id: string; dbo: Record<string, never> }[]
      >();
      getAllEntities.mockReturnValue(discovery);
      await typeName(f, 'Customer');
      f.componentInstance.createEntity();
      if (action === 'destroy') f.destroy();
      else {
        f.componentInstance.ionViewWillLeave();
        f.componentInstance.ionViewWillEnter();
      }
      discovery.next([]);
      expect(createEntity).not.toHaveBeenCalled();
      expect(goEntity).not.toHaveBeenCalled();
    },
  );
  it('does not navigate from an old local receipt after a cached leave and return', async () => {
    const f = await mount();
    const receipt = new Subject<{ id: string; dbo: { title: string } }>();
    createEntity.mockReturnValue(receipt);
    await typeName(f, 'Customer');
    f.componentInstance.createEntity();
    expect(createEntity).toHaveBeenCalledOnce();
    f.componentInstance.ionViewWillLeave();
    f.componentInstance.ionViewWillEnter();
    receipt.next({ id: 'Customer', dbo: { title: 'Customers' } });
    expect(goEntity).not.toHaveBeenCalled();
    expect(f.componentInstance.entity().title).toBe('Customer');
  });
  it.each(['leave', 'destroy', 'foreign-project'])(
    'removes only its unpresented popover when the factory resolves after %s',
    async (transition) => {
      const f = await mount();
      const owned = {
        present: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn(),
        onDidDismiss: vi.fn().mockResolvedValue({
          role: 'save',
          data: { id: 'OldField', type: 'string' },
        }),
      };
      let resolveFactory: (value: typeof owned) => void = () => undefined;
      popover.create.mockReturnValue(
        new Promise<typeof owned>((resolve) => {
          resolveFactory = resolve;
        }),
      );
      const draft = f.componentInstance.entity();
      const opening = f.componentInstance.addProperty(new Event('click'));
      if (transition === 'destroy') f.destroy();
      else if (transition === 'leave') {
        f.componentInstance.ionViewWillLeave();
        f.componentInstance.ionViewWillEnter();
      } else projects.next({ ref: { ...project.ref, projectId: 'other' } });
      resolveFactory(owned);
      await opening;
      expect(owned.present).not.toHaveBeenCalled();
      expect(owned.onDidDismiss).not.toHaveBeenCalled();
      expect(owned.remove).toHaveBeenCalledOnce();
      expect(f.componentInstance.entity()).toBe(draft);
      expect(createEntity).not.toHaveBeenCalled();
      expect(goEntity).not.toHaveBeenCalled();
    },
  );
  it('presents a deferred popover for the same current visit and retains its ordinary saved field', async () => {
    const f = await mount();
    const field = { id: 'Code', type: 'string' as const };
    const owned = {
      present: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn(),
      onDidDismiss: vi.fn().mockResolvedValue({ role: 'save', data: field }),
    };
    let resolveFactory: (value: typeof owned) => void = () => undefined;
    popover.create.mockReturnValue(
      new Promise<typeof owned>((resolve) => {
        resolveFactory = resolve;
      }),
    );
    const opening = f.componentInstance.addProperty(new Event('click'));
    resolveFactory(owned);
    await opening;
    expect(owned.present).toHaveBeenCalledOnce();
    expect(owned.remove).not.toHaveBeenCalled();
    expect(f.componentInstance.entity().fields).toEqual([field]);
  });
  it('keeps an actual property-dialog pattern in the draft and refuses it before discovery or write', async () => {
    const f = await mount();
    await typeName(f, 'Customer');
    dismissal = {
      role: 'save',
      data: { id: 'Name', type: 'string', namePattern: { regexp: '^name$' } },
    };
    await f.componentInstance.addProperty(new Event('click'));
    await f.whenStable();
    const draft = f.componentInstance.entity();
    getAllEntities.mockClear();
    expect(
      el(f).querySelector('[data-testid="entity-metadata-unavailable"]')
        ?.textContent,
    ).toContain('draft is retained');
    expect(createButton(f).disabled).toBe(true);
    f.componentInstance.createEntity();
    expect(getAllEntities).not.toHaveBeenCalled();
    expect(createEntity).not.toHaveBeenCalled();
    expect(f.componentInstance.entity()).toBe(draft);
    expect(draft.fields[0].namePattern).toEqual({ regexp: '^name$' });
    f.componentInstance.deleteField('Name');
    await f.whenStable();
    expect(f.componentInstance.draftMetadataError()).toBeUndefined();
    expect(createButton(f).disabled).toBe(false);
  });
  it.each([
    { extends: { def: 'https://example.test/entity' } },
    {
      options: {
        sources: [
          {
            url: 'https://example.test/data',
            source: 'original',
            contentType: 'json' as const,
            mapping: {},
          },
        ],
      },
    },
    { customDeclaration: false },
    {
      fields: [
        {
          id: 'Name',
          type: 'string' as const,
          checks: [{ type: 'regexp' as const, value: '^name$' }],
        },
      ],
    },
    {
      fields: [
        {
          id: 'Name',
          type: 'string' as const,
          mappings: [
            {
              source: 'db',
              collection: 'Customer',
              column: 'Name',
              customMeaning: 'retained',
            },
          ],
        },
      ],
    },
    {
      fields: [
        {
          id: 'Name',
          type: 'string' as const,
          namePatterns: [
            { type: 'exact', value: 'Name', customMeaning: 'retained' },
          ],
        },
      ],
    },
  ])(
    'does not silently discard unknown nondefault metadata from a local draft: %o',
    async (metadata) => {
      const f = await mount();
      await typeName(f, 'Customer');
      const draft = { ...f.componentInstance.entity(), ...metadata };
      f.componentInstance.entity.set(draft);
      getAllEntities.mockClear();
      f.componentInstance.createEntity();
      await f.whenStable();
      expect(createEntity).not.toHaveBeenCalled();
      expect(getAllEntities).not.toHaveBeenCalled();
      expect(f.componentInstance.entity()).toBe(draft);
      expect(
        el(f).querySelector('[data-testid="entity-metadata-unavailable"]')
          ?.textContent,
      ).toContain('Nothing was sent');
    },
  );
  it('keeps representable canonical patterns and physical mappings unchanged in the existing local create body', async () => {
    const f = await mount();
    const draft = {
      title: 'Customer',
      fields: [
        {
          id: 'Name',
          type: 'string' as const,
          isKeyField: true,
          namePatterns: [
            { type: 'exact', value: 'Name', caseSensitive: false },
          ],
          mappings: [{ source: 'db', collection: 'Customer', column: 'Name' }],
        },
      ],
    };
    f.componentInstance.entity.set(draft);
    createEntity.mockReturnValue(
      of({ id: 'Customer', dbo: { title: 'Customer' } }),
    );
    expect(f.componentInstance.draftMetadataError()).toBeUndefined();
    f.componentInstance.createEntity();
    expect(createEntity).toHaveBeenCalledWith(project.ref, {
      ...draft,
      id: 'Customer',
    });
    expect(f.componentInstance.entity()).toBe(draft);
  });

  describe('adding a property', () => {
    const addButton = (f: ComponentFixture<unknown>) =>
      Array.from(el(f).querySelectorAll('ion-item-divider ion-button')).find(
        (b) => b.innerHTML.includes('Add'),
      ) as HTMLElement;
    const properties = (f: ComponentFixture<unknown>) =>
      Array.from(el(f).querySelectorAll('ion-list ion-item')).map(
        (i) => i.innerHTML,
      );

    it('adds nothing when the dialog is cancelled or dismissed', async () => {
      const f = await mount();
      for (const role of ['cancel', 'backdrop']) {
        dismissal = { role, data: undefined };
        addButton(f).click();
        await f.whenStable();
        f.detectChanges();
      }
      expect(popover.create).toHaveBeenCalledTimes(2);
      expect(f.componentInstance.entity().fields).toEqual([]);
      expect(properties(f)).toHaveLength(1);
      expect(properties(f)[0]).toContain('No properties defined yet');
    });

    it('adds the saved property and can remove it again', async () => {
      const f = await mount();
      dismissal = { role: 'save', data: { id: 'Name', type: 'string' } };
      addButton(f).click();
      await f.whenStable();
      f.detectChanges();
      expect(f.componentInstance.entity().fields).toEqual([
        { id: 'Name', type: 'string' },
      ]);
      expect(properties(f)[0]).toContain('Name');
      (
        el(f).querySelector('ion-list ion-buttons ion-button') as HTMLElement
      ).click();
      f.detectChanges();
      expect(f.componentInstance.entity().fields).toEqual([]);
    });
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
