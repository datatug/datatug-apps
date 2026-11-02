import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertController } from '@ionic/angular';
import type { ProjectCard } from '@datatug/board-models';
import type { WalkthroughActivity } from '@datatug/product-profiles/tab-runtime';
import type { TypedValue } from '@sneat/datatug-semantic';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { CardPageComponent } from './card-page.component';
import type { ParameterLookupPick } from '../components/parameters/parameter-lookup-button.component';
import { configureCardsPage, demoRef } from './cards-test-harness.spec-helper';
import { ProductActivityService } from '../services/product-activity.service';
import { GITHUB_AUTHORITY_CHANGED_EVENT } from '../services/repo/github/github-user-token';
import { coercePreviewValue } from './card-model';
import { QueriesService } from '../queries/queries.service';
import { convertToParamMap } from '@angular/router';
import type { IProjectRef } from '../core/project-context';

const otherRef: IProjectRef = {
  storeId: 'localhost:8989',
  projectId: 'other',
};

const saved: ProjectCard = {
  id: 'customer',
  title: 'Customer',
  parameters: [
    { id: 'customerId', type: 'string', isRequired: true },
    { id: 'limit', type: 'integer' },
    { id: 'active', type: 'boolean' },
    { id: 'bitActive', type: 'bit', defaultValue: 0 },
    { id: 'payload', type: 'record' },
  ],
  widget: {
    name: 'tabs',
    data: {
      tabs: [
        {
          id: 'main',
          title: 'Main',
          widgets: [{ name: 'text', data: { markdown: 'Hello' } }],
        },
      ],
    },
  },
};

interface CardActivityProbe {
  readonly previewCard: WritableSignal<ProjectCard | undefined>;
  previewValues(): Record<string, unknown>;
  onJson(text: string): void;
  previewValuesEntered(values: Record<string, unknown>): void;
  previewLookupPicked(id: string, pick: ParameterLookupPick): void;
  setPreviewText(id: string, text: string, commit?: boolean): void;
  ionViewWillEnter(): void;
  ionViewWillLeave(): void;
}

interface TestAuthState {
  readonly status: string;
  readonly user?: { readonly uid?: string };
}

/** The actual accepted no-detail event a replaced/forgotten/refused GitHub credential announces. */
function replaceGithubAuthority(): void {
  globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
}

describe('CardPage product activity publications', () => {
  async function mount(
    options: {
      readonly getCard?: () => unknown;
      readonly isNew?: boolean;
      readonly authState?: BehaviorSubject<TestAuthState>;
    } = {},
  ): Promise<{
    probe: CardActivityProbe;
    seen: WalkthroughActivity[];
    project: BehaviorSubject<unknown>;
    authState: BehaviorSubject<TestAuthState>;
    route: {
      paramMap: BehaviorSubject<unknown>;
      queryParamMap: BehaviorSubject<unknown>;
    };
    fixture: ReturnType<typeof TestBed.createComponent<CardPageComponent>>;
    unmount: () => void;
  }> {
    const authState =
      options.authState ??
      new BehaviorSubject<TestAuthState>({
        status: 'authenticated',
        user: { uid: 'sarah' },
      });
    const harness = configureCardsPage(CardPageComponent, {
      params: options.isNew ? {} : { cardId: saved.id },
      data: { newCard: options.isNew === true },
      service: { getCard: vi.fn(options.getCard ?? (() => of(saved))) },
      extraProviders: [
        {
          provide: QueriesService,
          useValue: { getQueriesFolder: vi.fn(() => of({ items: [] })) },
        },
        {
          provide: AlertController,
          useValue: {
            create: vi.fn(() => Promise.resolve({ present: vi.fn() })),
          },
        },
        { provide: SneatAuthStateService, useValue: { authState } },
      ],
    });
    await TestBed.compileComponents();
    const fixture = TestBed.createComponent(CardPageComponent);
    const seen: WalkthroughActivity[] = [];
    TestBed.inject(ProductActivityService).subscribe((activity) =>
      seen.push(activity),
    );
    fixture.detectChanges();
    await fixture.whenStable();
    const probe = fixture.componentInstance as unknown as CardActivityProbe;
    if (options.getCard === undefined && !options.isNew) {
      // The preview follows the debounced form; the card is already valid.
      await vi.waitFor(() => expect(probe.previewCard()).toBeTruthy());
      // The debounce timer sets the preview signal before the zoneless
      // scheduler repaints the template: wait for Angular's own stability, then
      // prove the real preview controls this spec drives are actually mounted.
      await fixture.whenStable();
      for (const id of ['customerId', 'limit', 'active', 'payload'])
        expect(
          fixture.nativeElement.querySelector(`[data-preview="${id}"]`),
          `the mounted preview control ${id} is missing`,
        ).not.toBeNull();
    }
    return {
      probe,
      seen,
      project: harness.project,
      authState,
      route: harness.route,
      fixture,
      unmount: () => fixture.destroy(),
    };
  }

  it.each([
    ['boolean', 'credential'],
    ['bit', 'credential'],
    ['boolean', 'first-read'],
    ['bit', 'first-read'],
    ['boolean', 'draft-id'],
    ['bit', 'draft-id'],
  ])(
    'keeps fresh saved-route %s preview local after %s without saved activity',
    async (type, change) => {
      const card: ProjectCard = {
        ...saved,
        parameters: [
          {
            id: 'active',
            type,
            isRequired: true,
            defaultValue: type === 'bit' ? 1 : true,
          },
        ],
      };
      const pending = new Subject<ProjectCard>();
      const h = await mount({
        getCard: () => (change === 'first-read' ? pending : of(card)),
      });
      if (change === 'first-read') {
        h.authState.next({ status: 'authenticated', user: { uid: 'sarah' } });
        pending.next(card);
      }
      await vi.waitFor(() => expect(h.probe.previewCard()?.id).toBe(saved.id));
      await h.fixture.whenStable();
      if (change === 'credential') {
        const old = h.fixture.nativeElement.querySelector(
          'ion-select[data-preview="active"]',
        ) as HTMLElement & { value: unknown };
        old.dispatchEvent(new Event('pointerdown'));
        h.authState.next({ status: 'authenticated', user: { uid: 'sarah' } });
        await h.fixture.whenStable();
        expect(old.isConnected).toBe(false);
        old.value = 'false';
        old.dispatchEvent(
          new CustomEvent('ionChange', { detail: { value: 'false' } }),
        );
        expect(h.probe.previewValues()).not.toHaveProperty('active');
      } else if (change === 'draft-id') {
        h.probe.onJson(JSON.stringify({ ...card, id: 'editable-draft' }));
        await vi.waitFor(() =>
          expect(h.probe.previewCard()?.id).toBe('editable-draft'),
        );
        await h.fixture.whenStable();
      }
      h.seen.length = 0;
      const select = h.fixture.nativeElement.querySelector(
        'ion-select[data-preview="active"]',
      ) as HTMLElement & { value: unknown };
      expect(select.textContent).toContain(
        type === 'bit' ? 'Use default: 1' : 'Use default: true',
      );
      select.dispatchEvent(new Event('pointerdown'));
      select.dispatchEvent(
        new CustomEvent('ionChange', { detail: { value: 'false' } }),
      );
      await h.fixture.whenStable();
      expect(h.probe.previewValues()['active']).toBe(false);
      expect(select.value).toBe('false');
      expect(h.seen).toEqual([]);
      h.unmount();
    },
  );

  it.each(['actor', 'ref', 'route'])(
    'refuses a fresh Boolean gesture while its %s replacement read is unsettled',
    async (change) => {
      const card: ProjectCard = {
        ...saved,
        parameters: [
          {
            id: 'active',
            type: 'boolean',
            isRequired: true,
            defaultValue: true,
          },
        ],
      };
      const pending = new Subject<ProjectCard>();
      let settled = true;
      const h = await mount({ getCard: () => (settled ? of(card) : pending) });
      await vi.waitFor(() => expect(h.probe.previewCard()?.id).toBe(saved.id));
      await h.fixture.whenStable();
      settled = false;
      h.seen.length = 0;
      if (change === 'actor')
        h.authState.next({
          status: 'authenticated',
          user: { uid: 'other-actor' },
        });
      else if (change === 'ref') h.project.next({ ref: otherRef });
      else h.route.paramMap.next(convertToParamMap({ cardId: 'other-card' }));
      await h.fixture.whenStable();
      const fresh = h.fixture.nativeElement.querySelector(
        'ion-select[data-preview="active"]',
      ) as HTMLElement | null;
      if (fresh) {
        fresh.dispatchEvent(new Event('pointerdown'));
        fresh.dispatchEvent(
          new CustomEvent('ionChange', { detail: { value: 'false' } }),
        );
        await h.fixture.whenStable();
      }
      expect(h.probe.previewValues()).not.toHaveProperty('active');
      expect(h.seen).toEqual([]);
      h.unmount();
    },
  );

  it.each(['boolean', 'bit'])(
    'keeps unsaved new-card %s preview choices local and publishes no saved-card activity',
    async (type) => {
      const { probe, fixture, seen, route } = await mount({ isNew: true });
      expect(fixture.componentInstance.isNew).toBe(true);
      expect(
        (route.paramMap.value as { get(name: string): string | null }).get(
          'cardId',
        ),
      ).toBeNull();
      const idField = fixture.nativeElement.querySelector(
        '[data-field="id"]',
      ) as HTMLElement;
      idField.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: 'unsaved-choice' } }),
      );
      await fixture.whenStable();
      probe.onJson(
        JSON.stringify({
          ...saved,
          id: 'unsaved-choice',
          parameters: [{ id: 'active', type, isRequired: true }],
        }),
      );
      await vi.waitFor(() =>
        expect(
          fixture.nativeElement.querySelector(
            'ion-select[data-preview="active"]',
          ),
        ).not.toBeNull(),
      );
      await fixture.whenStable();
      const select = fixture.nativeElement.querySelector(
        'ion-select[data-preview="active"]',
      ) as HTMLElement;
      select.dispatchEvent(new Event('pointerdown'));
      select.dispatchEvent(
        new CustomEvent('ionChange', { detail: { value: 'false' } }),
      );
      await fixture.whenStable();
      expect(probe.previewValues()['active']).toBe(false);
      expect(seen).toEqual([]);
    },
  );
  it('publishes route.loaded once after the saved card data settles', async () => {
    const { seen } = await mount();
    expect(seen).toEqual([
      {
        signal: 'route.loaded',
        project: demoRef,
        routeKind: 'card',
        assetIds: ['customer'],
      },
    ]);
  });

  function control(
    fixture: ReturnType<typeof TestBed.createComponent<CardPageComponent>>,
    id: string,
  ): HTMLElement {
    const input = fixture.nativeElement.querySelector(`[data-preview="${id}"]`);
    if (!input) throw new Error(`The mounted preview control ${id} is missing`);
    return input as HTMLElement;
  }

  function fire(
    fixture: ReturnType<typeof TestBed.createComponent<CardPageComponent>>,
    id: string,
    type: 'ionInput' | 'ionChange',
    value: string,
  ): void {
    control(fixture, id).dispatchEvent(
      new CustomEvent(type, { detail: { value } }),
    );
  }

  async function draft(
    harness: Awaited<ReturnType<typeof mount>>,
    id: string,
    value: string,
  ): Promise<void> {
    fire(harness.fixture, id, 'ionInput', value);
    await harness.fixture.whenStable();
  }

  async function commit(
    harness: Awaited<ReturnType<typeof mount>>,
    id: string,
    value: string,
  ): Promise<void> {
    fire(harness.fixture, id, 'ionChange', value);
    await harness.fixture.whenStable();
  }

  it('publishes a valid manual commit from the real template with the exact native value and type', async () => {
    const harness = await mount();
    const { seen } = harness;
    seen.length = 0;

    // Several live drafts publish nothing and keep the ordinary preview state.
    await draft(harness, 'customerId', 'C');
    await draft(harness, 'customerId', 'C-');
    await draft(harness, 'customerId', 'C-1');
    await draft(harness, 'limit', '0');
    expect(seen).toEqual([]);
    expect(
      (
        harness.probe as unknown as { previewText(): Record<string, string> }
      ).previewText()['customerId'],
    ).toBe('C-1');

    const previewBefore = (
      harness.probe as unknown as {
        previewText(): Record<string, string>;
      }
    ).previewText();
    await commit(harness, 'customerId', 'C-1');
    await commit(harness, 'limit', '0');

    // Text inputs already applied their draft; ionChange only publishes it.
    expect(
      (
        harness.probe as unknown as { previewText(): Record<string, string> }
      ).previewText(),
    ).toBe(previewBefore);
    // A select has one native ionChange: apply its draft and commit it atomically.
    expect(control(harness.fixture, 'active').tagName).toBe('ION-SELECT');
    control(harness.fixture, 'active').dispatchEvent(new Event('pointerdown'));
    await commit(harness, 'active', 'false');
    expect(
      (
        harness.probe as unknown as { previewText(): Record<string, string> }
      ).previewText(),
    ).toEqual({ ...previewBefore, active: 'false' });
    expect(seen).toEqual([
      {
        signal: 'parameter.set',
        project: demoRef,
        owner: 'card',
        ownerId: 'customer',
        name: 'customerId',
        value: { kind: 'string', value: 'C-1' },
      },
      {
        signal: 'parameter.set',
        project: demoRef,
        owner: 'card',
        ownerId: 'customer',
        name: 'limit',
        value: { kind: 'number', lexeme: '0' },
      },
      {
        signal: 'parameter.set',
        project: demoRef,
        owner: 'card',
        ownerId: 'customer',
        name: 'active',
        value: { kind: 'boolean', value: false },
      },
    ]);
  });

  it.each(
    ['active', 'bitActive'].flatMap((id) =>
      ['pointerdown', 'keydown', 'click'].map((gesture) => ({ id, gesture })),
    ),
  )(
    'publishes one Boolean fact for $id from an atomic $gesture selection and rejects invalid or unsolicited changes',
    async ({ id, gesture }) => {
      const harness = await mount();
      harness.seen.length = 0;
      const node = control(harness.fixture, id);
      const text = () =>
        (
          harness.probe as unknown as { previewText(): Record<string, string> }
        ).previewText();
      const initial = text();
      await commit(harness, id, 'false');
      expect(text()).toBe(initial);
      expect(harness.seen).toEqual([]);
      for (const [value, expected] of [
        ['false', false],
        ['true', true],
      ] as const) {
        node.dispatchEvent(
          gesture === 'keydown'
            ? new KeyboardEvent('keydown', { key: 'Enter' })
            : new Event(gesture),
        );
        await commit(harness, id, value);
        expect(text()[id]).toBe(value);
        expect(harness.seen.at(-1)).toMatchObject({
          signal: 'parameter.set',
          name: id,
          value: { kind: 'boolean', value: expected },
        });
      }
      expect(harness.seen).toHaveLength(2);
      const applied = text();
      await commit(harness, id, 'false');
      expect(text()).toBe(applied);
      node.dispatchEvent(new Event('pointerdown'));
      await commit(harness, id, 'invalid');
      expect(text()).toBe(applied);
      for (const value of [undefined, null, false, 0, {}, ['false']]) {
        node.dispatchEvent(new Event('pointerdown'));
        node.dispatchEvent(new CustomEvent('ionChange', { detail: { value } }));
        await harness.fixture.whenStable();
        expect(text()).toBe(applied);
      }
      node.dispatchEvent(new Event('pointerdown'));
      node.dispatchEvent(new Event('ionCancel'));
      await commit(harness, id, 'false');
      expect(text()).toBe(applied);
      expect(harness.seen).toHaveLength(2);
    },
  );

  it.each([
    'reload',
    'project',
    'authority',
    'leave-reenter',
    'destroy',
    'old-node',
  ])(
    'rejects an old select overlay after %s before applying its draft',
    async (change) => {
      const harness = await mount();
      harness.seen.length = 0;
      const node = control(harness.fixture, 'active');
      node.dispatchEvent(new Event('pointerdown'));
      if (change === 'reload')
        (harness.probe as unknown as { adopt(card: ProjectCard): void }).adopt({
          ...saved,
        });
      if (change === 'project')
        harness.project.next({ ref: { ...demoRef, projectId: 'other' } });
      if (change === 'authority') replaceGithubAuthority();
      if (change === 'leave-reenter') {
        harness.probe.ionViewWillLeave();
        harness.probe.ionViewWillEnter();
      }
      if (change === 'destroy') harness.unmount();
      if (change === 'old-node')
        harness.route.paramMap.next(convertToParamMap({ cardId: 'other' }));
      if (change !== 'destroy') await harness.fixture.whenStable();
      const before = (
        harness.probe as unknown as { previewText(): Record<string, string> }
      ).previewText();
      // The click following the original opening gesture cannot restamp a new context.
      node.dispatchEvent(new Event('click'));
      node.dispatchEvent(
        new CustomEvent('ionChange', { detail: { value: 'false' } }),
      );
      if (change !== 'destroy') await harness.fixture.whenStable();
      expect(
        (
          harness.probe as unknown as { previewText(): Record<string, string> }
        ).previewText(),
      ).toBe(before);
      expect(harness.seen.filter((e) => e.signal === 'parameter.set')).toEqual(
        [],
      );
    },
  );

  it('does not publish invalid numeric/record input or a cleared value from the real template', async () => {
    const harness = await mount();
    const { seen } = harness;
    seen.length = 0;

    await draft(harness, 'customerId', '');
    await commit(harness, 'customerId', '');
    await draft(harness, 'limit', 'not-a-number');
    await commit(harness, 'limit', 'not-a-number');
    await draft(harness, 'payload', '{not json');
    await commit(harness, 'payload', '{not json');
    // A valid record JSON is also not a scalar fact.
    await draft(harness, 'payload', '{"a":1}');
    await commit(harness, 'payload', '{"a":1}');

    expect(seen).toEqual([]);
  });

  it('publishes the actual native JS-number value when native coercion rounds or underflows', async () => {
    const harness = await mount();
    const { seen } = harness;
    seen.length = 0;

    const cases = ['9007199254740993', '1e-400', '1e3', '-0', '0'];
    for (const raw of cases) {
      await draft(harness, 'limit', raw);
      await commit(harness, 'limit', raw);
    }

    const expected = cases.map((raw) => {
      const native = coercePreviewValue('integer', raw);
      return {
        kind: 'number',
        lexeme: Object.is(native, -0) ? '-0' : String(native),
      };
    });
    // The native value JavaScript actually holds, not the lossless-looking text.
    expect(String(coercePreviewValue('integer', '9007199254740993'))).toBe(
      '9007199254740992',
    );
    expect(expected.map((value) => value.lexeme)).toEqual([
      '9007199254740992',
      '0',
      '1000',
      '-0',
      '0',
    ]);
    expect(
      seen.map((activity) =>
        activity.signal === 'parameter.set' ? activity.value : activity.signal,
      ),
    ).toEqual(expected);
  });

  it('counts two genuine same-value commit events as two commits, but no commit without an event', async () => {
    const harness = await mount();
    const { seen } = harness;
    seen.length = 0;

    await draft(harness, 'customerId', 'C-1');
    await commit(harness, 'customerId', 'C-1');
    // Ionic emits no ionChange while the value is unchanged: a duplicate draft
    // with no actual change must not publish.
    await draft(harness, 'customerId', 'C-1');
    expect(seen).toHaveLength(1);

    // A second genuine native change event is a new commit.
    await commit(harness, 'customerId', 'C-1');
    expect(seen).toHaveLength(2);
  });

  it('applies a lookup pick natively (string parameter stays a string) without publishing its unproven origin', async () => {
    const { probe, seen } = await mount();
    seen.length = 0;

    probe.previewLookupPicked('customerId', {
      value: 42,
      key: { type: 'integer', value: '42' } as TypedValue,
    });

    expect(seen).toEqual([]);
    // Ordinary native application is unchanged: the preview text is the string.
    expect(
      (
        probe as unknown as { previewText(): Record<string, string> }
      ).previewText()['customerId'],
    ).toBe('42');
  });

  it('publishes typed form values and skips native null/clear/unsupported values', async () => {
    const { probe, seen } = await mount();
    seen.length = 0;

    probe.previewValuesEntered({
      customerId: null,
      limit: 0,
      active: false,
      payload: { nested: true },
    });

    expect(seen).toEqual([
      {
        signal: 'parameter.set',
        project: demoRef,
        owner: 'card',
        ownerId: 'customer',
        name: 'limit',
        value: { kind: 'number', lexeme: '0' },
      },
      {
        signal: 'parameter.set',
        project: demoRef,
        owner: 'card',
        ownerId: 'customer',
        name: 'active',
        value: { kind: 'boolean', value: false },
      },
    ]);
  });

  it('stops a multi-parameter batch when a listener changes the owner on the first event', async () => {
    const { probe, seen, project } = await mount();
    seen.length = 0;
    let changed = false;
    TestBed.inject(ProductActivityService).subscribe((activity) => {
      if (changed || activity.signal !== 'parameter.set') return;
      changed = true;
      project.next({ ref: otherRef });
    });

    probe.previewValuesEntered({ customerId: 'C-1', limit: 10, active: true });

    // The first event keeps its captured origin; the remainder never ships
    // under the new project.
    expect(seen).toEqual([
      {
        signal: 'parameter.set',
        project: demoRef,
        owner: 'card',
        ownerId: 'customer',
        name: 'customerId',
        value: { kind: 'string', value: 'C-1' },
      },
    ]);
  });

  it('stops a multi-parameter batch when a listener leaves and re-enters the page', async () => {
    const { probe, seen } = await mount();
    seen.length = 0;
    let changed = false;
    TestBed.inject(ProductActivityService).subscribe((activity) => {
      if (changed || activity.signal !== 'parameter.set') return;
      changed = true;
      probe.ionViewWillLeave();
      probe.ionViewWillEnter();
    });

    probe.previewValuesEntered({ customerId: 'C-1', limit: 10, active: true });

    expect(
      seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toHaveLength(1);
  });

  it('stops a multi-parameter batch when a listener switches to another card of the same project', async () => {
    const otherCard: ProjectCard = { ...saved, id: 'other' };
    let requestedCard = saved;
    const { probe, seen, route, fixture } = await mount({
      getCard: () => of(requestedCard),
    });
    seen.length = 0;
    await vi.waitFor(() => expect(probe.previewCard()).toBeTruthy());
    let changed = false;
    TestBed.inject(ProductActivityService).subscribe((activity) => {
      if (changed || activity.signal !== 'parameter.set') return;
      changed = true;
      requestedCard = otherCard;
      route.paramMap.next(convertToParamMap({ cardId: 'other' }));
    });

    probe.previewValuesEntered({ customerId: 'C-1', limit: 10, active: true });
    await fixture.whenStable();

    expect(
      seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toHaveLength(1);
  });

  it('stops a batch when the same card is loaded again as a new object', async () => {
    const { probe, seen, project, fixture } = await mount();
    seen.length = 0;
    let changed = false;
    TestBed.inject(ProductActivityService).subscribe((activity) => {
      if (changed || activity.signal !== 'parameter.set') return;
      changed = true;
      // The native owner reloads the same card id under the same project and
      // visit; only the admitted load object/generation is new.
      project.next({ ref: { ...demoRef } });
      fixture.detectChanges();
    });

    probe.previewValuesEntered({ customerId: 'C-1', limit: 10, active: true });

    expect(
      seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toHaveLength(1);
  });

  it('stops a multi-parameter batch when the page is destroyed on the first event', async () => {
    const { probe, seen, unmount } = await mount();
    seen.length = 0;
    let changed = false;
    TestBed.inject(ProductActivityService).subscribe((activity) => {
      if (changed || activity.signal !== 'parameter.set') return;
      changed = true;
      unmount();
    });

    probe.previewValuesEntered({ customerId: 'C-1', limit: 10, active: true });

    expect(
      seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toHaveLength(1);
  });

  it('never publishes a pending card read after the principal or credential changes', async () => {
    const first = new Subject<ProjectCard>();
    const { authState, seen } = await mount({
      getCard: () => first.asObservable(),
    });
    expect(seen).toEqual([]);
    authState.next({ status: 'authenticated', user: { uid: 'someone-else' } });
    first.next(saved);
    await Promise.resolve();
    expect(seen).toEqual([]);
  });

  it('never publishes a pending card read after the actual same-UID GitHub authority changes', async () => {
    const first = new Subject<ProjectCard>();
    const { seen, fixture } = await mount({
      getCard: () => first.asObservable(),
    });
    replaceGithubAuthority();
    first.next(saved);
    await fixture.whenStable();
    expect(seen).toEqual([]);
  });

  it('withholds old card facts and manual commits after the actual GitHub authority changes', async () => {
    const { probe, seen, fixture } = await mount();
    seen.length = 0;

    replaceGithubAuthority();
    probe.setPreviewText('limit', '5');
    expect(seen).toEqual([]);

    // A native reread under the new authority re-admits the card.
    probe.ionViewWillEnter();
    await vi.waitFor(() =>
      expect(
        seen.filter((activity) => activity.signal === 'route.loaded'),
      ).toHaveLength(1),
    );
    await fixture.whenStable();
    expect(
      seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toEqual([]);
  });

  it('emits once per genuine cached revisit after the card page was entered', async () => {
    const { probe, seen } = await mount();
    probe.ionViewWillEnter();
    expect(seen).toHaveLength(1);

    probe.ionViewWillLeave();
    probe.ionViewWillEnter();
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toEqual(seen[0]);
  });

  it('withholds a draft commit after the actual same-UID GitHub authority changes', async () => {
    const harness = await mount();
    harness.seen.length = 0;
    await draft(harness, 'limit', '5');

    replaceGithubAuthority();
    await commit(harness, 'limit', '5');

    expect(
      harness.seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toEqual([]);
  });

  it('withholds a draft commit after leave and re-enter', async () => {
    const harness = await mount();
    harness.seen.length = 0;
    await draft(harness, 'limit', '5');

    harness.probe.ionViewWillLeave();
    harness.probe.ionViewWillEnter();
    // The visit changed before the native draft could be committed.
    fire(harness.fixture, 'limit', 'ionChange', '5');
    await harness.fixture.whenStable();

    expect(
      harness.seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toEqual([]);
  });

  it('withholds a draft commit after the card is destroyed', async () => {
    const harness = await mount();
    harness.seen.length = 0;
    await draft(harness, 'limit', '5');
    harness.fixture.destroy();

    (
      harness.probe as unknown as {
        onPreviewCommit(id: string, text: string): void;
      }
    ).onPreviewCommit('limit', '5');

    expect(
      harness.seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toEqual([]);
  });

  it('withholds a draft commit after the same card is reloaded as a new object', async () => {
    const harness = await mount();
    harness.seen.length = 0;
    await draft(harness, 'limit', '5');

    // The native owner adopts a fresh card object/load generation.
    (harness.probe as unknown as { adopt(card: ProjectCard): void }).adopt({
      ...saved,
    });
    (
      harness.probe as unknown as {
        onPreviewCommit(id: string, text: string): void;
      }
    ).onPreviewCommit('limit', '5');
    await harness.fixture.whenStable();

    expect(
      harness.seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toEqual([]);
  });
});
