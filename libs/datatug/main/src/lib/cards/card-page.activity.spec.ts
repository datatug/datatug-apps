import type { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlertController } from '@ionic/angular';
import type { ProjectCard } from '@datatug/board-models';
import type { WalkthroughActivity } from '@datatug/product-profiles/tab-runtime';
import type { TypedValue } from '@sneat/datatug-semantic';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { CardPageComponent } from './card-page.component';
import type { ParameterLookupPick } from '../components/parameters/parameter-lookup-button.component';
import { configureCardsPage, demoRef } from './cards-test-harness.spec-helper';
import { ProductActivityService } from '../services/product-activity.service';
import { QueriesService } from '../queries/queries.service';

const saved: ProjectCard = {
  id: 'customer',
  title: 'Customer',
  parameters: [
    { id: 'customerId', type: 'string', isRequired: true },
    { id: 'limit', type: 'integer' },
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
}

describe('CardPage product activity publications', () => {
  async function mount(): Promise<{
    component: CardPageComponent;
    probe: CardActivityProbe;
    seen: WalkthroughActivity[];
  }> {
    configureCardsPage(CardPageComponent, {
      params: { cardId: saved.id },
      service: { getCard: vi.fn(() => of(saved)) },
      extraProviders: [
        {
          provide: QueriesService,
          useValue: { getQueriesFolder: vi.fn(() => of({ items: [] })) },
        },
        {
          provide: AlertController,
          useValue: { create: vi.fn(() => Promise.resolve({ present: vi.fn() })) },
        },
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
    // The preview follows the debounced form; the card is already valid.
    await vi.waitFor(() =>
      expect(
        (fixture.componentInstance as unknown as CardActivityProbe).previewCard(),
      ).toBeTruthy(),
    );
    return {
      component: fixture.componentInstance,
      probe: fixture.componentInstance as unknown as CardActivityProbe,
      seen,
    };
  }

  it('publishes route.loaded after the saved card data settles', async () => {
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

  it('publishes a filled preview form under the card owner ID', async () => {
    const { probe, seen } = await mount();
    seen.length = 0;

    probe.previewValuesEntered({ customerId: 'C-1', limit: 10 });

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
        value: { kind: 'number', lexeme: '10' },
      },
    ]);
  });

  it('publishes a native lookup pick and never a null or unsupported value', async () => {
    const { probe, seen } = await mount();
    seen.length = 0;

    probe.previewLookupPicked('customerId', {
      value: 42,
      key: { type: 'integer', value: '42' } as TypedValue,
    });
    probe.previewValuesEntered({ customerId: null, limit: { nested: true } });

    expect(seen).toEqual([
      {
        signal: 'parameter.set',
        project: demoRef,
        owner: 'card',
        ownerId: 'customer',
        name: 'customerId',
        value: { kind: 'number', lexeme: '42' },
      },
    ]);
  });
});
