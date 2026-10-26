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
import {
  configureCardsPage,
  demoRef,
} from './cards-test-harness.spec-helper';
import { ProductActivityService } from '../services/product-activity.service';
import { QueriesService } from '../queries/queries.service';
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
  previewValuesEntered(values: Record<string, unknown>): void;
  previewLookupPicked(id: string, pick: ParameterLookupPick): void;
  setPreviewText(id: string, text: string, commit?: boolean): void;
  ionViewWillEnter(): void;
  ionViewWillLeave(): void;
}

interface TestAuthState {
  readonly status: string;
  readonly user?: { readonly uid?: string };
  readonly token?: string;
}

describe('CardPage product activity publications', () => {
  async function mount(options: {
    readonly getCard?: () => unknown;
    readonly authState?: BehaviorSubject<TestAuthState>;
  } = {}): Promise<{
    probe: CardActivityProbe;
    seen: WalkthroughActivity[];
    project: BehaviorSubject<unknown>;
    authState: BehaviorSubject<TestAuthState>;
    unmount: () => void;
  }> {
    const authState =
      options.authState ??
      new BehaviorSubject<TestAuthState>({
        status: 'authenticated',
        user: { uid: 'sarah' },
      });
    const harness = configureCardsPage(CardPageComponent, {
      params: { cardId: saved.id },
      service: { getCard: vi.fn(options.getCard ?? (() => of(saved))) },
      extraProviders: [
        {
          provide: QueriesService,
          useValue: { getQueriesFolder: vi.fn(() => of({ items: [] })) },
        },
        {
          provide: AlertController,
          useValue: { create: vi.fn(() => Promise.resolve({ present: vi.fn() })) },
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
    if (options.getCard === undefined) {
      // The preview follows the debounced form; the card is already valid.
      await vi.waitFor(() => expect(probe.previewCard()).toBeTruthy());
    }
    return {
      probe,
      seen,
      project: harness.project,
      authState,
      unmount: () => fixture.destroy(),
    };
  }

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

  it('publishes a valid manual commit with the exact native value and type', async () => {
    const { probe, seen } = await mount();
    seen.length = 0;

    // Adopting/hydrating the saved card never publishes an input.
    probe.setPreviewText('customerId', 'C-1');
    probe.setPreviewText('limit', '0');
    probe.setPreviewText('active', 'false');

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

  it('does not publish a clear, an unknown parameter, or malformed record JSON', async () => {
    const { probe, seen } = await mount();
    seen.length = 0;

    probe.setPreviewText('customerId', '');
    probe.setPreviewText('missing-parameter', 'x');
    probe.setPreviewText('payload', '{not json');
    probe.setPreviewText('payload', '{"a":1}');

    expect(seen).toEqual([]);
    expect(probe).toBeDefined();
  });

  it('counts a same-value manual change as a new commit', async () => {
    const { probe, seen } = await mount();
    seen.length = 0;

    probe.setPreviewText('customerId', 'C-1');
    probe.setPreviewText('customerId', 'C-1');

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
      (probe as unknown as { previewText(): Record<string, string> }).previewText()[
        'customerId'
      ],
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

  it('never publishes a pending card read after a same-UID credential replacement', async () => {
    const first = new Subject<ProjectCard>();
    const { authState, seen } = await mount({
      getCard: () => first.asObservable(),
    });
    authState.next({
      status: 'authenticated',
      user: { uid: 'sarah' },
      token: 'replaced',
    });
    first.next(saved);
    await Promise.resolve();
    expect(seen).toEqual([]);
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
});
