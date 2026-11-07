import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import type { ProjectCardBrief } from '@datatug/board-models';
import { ErrorStateComponent } from '../components/error-state/error-state.component';
import { CardsPageComponent } from './cards-page.component';
import { allText, configureCardsPage, CardsHarness } from './cards-test-harness.spec-helper';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import { convertToParamMap } from '@angular/router';

const customer: ProjectCardBrief = {
  id: 'customer',
  title: 'Customer',
  description: 'One customer with the latest orders',
  display: 'tooltip',
  parameters: [
    {
      id: 'customerId',
      type: 'string',
      isRequired: true,
      match: [{ entity: 'Customer', field: 'CustomerID' }],
    },
  ],
};

describe('CardsPageComponent', () => {
  let fixture: ComponentFixture<CardsPageComponent>;
  let harness: CardsHarness;
  const text = () => allText(fixture.nativeElement);

  async function create(options: Parameters<typeof configureCardsPage>[1] = {}) {
    harness = configureCardsPage(CardsPageComponent, options);
    await TestBed.compileComponents();
    fixture = TestBed.createComponent(CardsPageComponent);
    fixture.detectChanges();
  }
  const settle = async () => {
    await fixture.whenStable();
  };

  it('shows loading, then the cards with parameter chips and display mode (no manual detectChanges after the emit)', async () => {
    const list = new Subject<ProjectCardBrief[]>();
    await create({ service: { listCards: vi.fn(() => list) } });
    expect(fixture.nativeElement.querySelector('[aria-label="Loading cards"]')).not.toBeNull();
    list.next([customer, { id: 'plain', title: 'Plain' }]);
    await settle();
    const rows = fixture.nativeElement.querySelectorAll('ion-item');
    expect(rows).toHaveLength(2);
    expect(text()).toContain('Customer');
    expect(text()).toContain('One customer with the latest orders');
    expect(text()).toContain('customerId ← Customer.CustomerID');
    const badges = [...fixture.nativeElement.querySelectorAll('ion-badge')].map((b) =>
      (b as HTMLElement).textContent?.trim(),
    );
    expect(badges).toEqual(expect.arrayContaining(['Tooltip', 'Panel']));
    expect(fixture.nativeElement.querySelector('ion-chip[outline]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('[aria-label="Loading cards"]')).toBeNull();
  });

  it('links each card to its page and offers New card', async () => {
    await create({ service: { listCards: vi.fn(() => of([customer])) } });
    await settle();
    expect(harness.router.parseUrl).toHaveBeenCalledWith(
      expect.stringContaining('/card/customer'),
    );
    expect(harness.router.parseUrl).toHaveBeenCalledWith(
      expect.stringContaining('/cards/new'),
    );
    expect(text()).toContain('New card');
  });
  it('keeps a card title link separate from its reference-aware Manage action', async () => {
    const manage = vi.fn().mockResolvedValue(undefined);
    await create({query: {environment: 'prod'}, extraProviders: [{provide: ProjectLifecycleService, useValue: {manage}}], service: {listCards: vi.fn(() => of([customer]))}});
    await settle();
    const link = fixture.nativeElement.querySelector('a.card-link');
    const button = fixture.nativeElement.querySelector('ion-button[title="Manage card"]');
    expect(link).not.toBeNull(); expect(button).not.toBeNull();
    expect(button.closest('a')).toBeNull();
    button.click(); await settle();
    expect(manage).toHaveBeenCalledWith(expect.anything(), {kind: 'card', id: 'customer'}, 'Customer', expect.objectContaining({environment: 'prod', scopeCurrent: expect.any(Function)}));
    expect(harness.service['deleteCard']).not.toHaveBeenCalled();
  });
  it.each(['project', 'environment', 'invented row'] as const)('refuses a stale card list selection after %s before effects', async kind => {
    const manage = vi.fn();
    await create({query: {environment: 'prod'}, extraProviders: [{provide: ProjectLifecycleService, useValue: {manage}}], service: {listCards: vi.fn(() => of([customer]))}});
    await settle();
    if (kind === 'project') harness.project.next({ref: {storeId: 'localhost:8989', projectId: 'other'}});
    if (kind === 'environment') harness.route.queryParamMap.next(convertToParamMap({environment: 'test'}));
    await (fixture.componentInstance as unknown as {manageCard(card: ProjectCardBrief): Promise<void>}).manageCard(kind === 'invented row' ? {...customer} : customer);
    expect(manage).not.toHaveBeenCalled();
  });
  it.each(['account', 'agent session'] as const)('requires a list read under the current %s before management', async kind => {
    const manage = vi.fn(), security = signal('session-a');
    const account = new BehaviorSubject({status: 'authenticated', user: {uid: 'actor-a'}});
    await create({extraProviders: [
      {provide: ProjectLifecycleService, useValue: {manage}},
      {provide: SneatAuthStateService, useValue: {authState: account}},
      {provide: AgentContextService, useValue: {contextFor: () => ({securityContextId: security})}},
    ], service: {listCards: vi.fn(() => of([customer]))}});
    await settle();
    if (kind === 'account') account.next({status: 'authenticated', user: {uid: 'actor-b'}});
    else security.set('session-b');
    await (fixture.componentInstance as unknown as {manageCard(card: ProjectCardBrief): Promise<void>}).manageCard(customer);
    expect(manage).not.toHaveBeenCalled();
  });

  it('explains cards in the empty state and offers New card', async () => {
    await create({ service: { listCards: vi.fn(() => of([])) } });
    await settle();
    expect(text()).toContain('No cards yet');
    expect(text()).toContain('A card shows one thing about a record');
    expect(fixture.nativeElement.querySelector('sneat-datatug-list-card')).not.toBeNull();
    const buttons = [...fixture.nativeElement.querySelectorAll('ion-button')].map(
      (b) => (b as HTMLElement).textContent?.trim(),
    );
    expect(buttons.filter((b) => b === 'New card').length).toBeGreaterThanOrEqual(1);
  });

  it('hides creating in a read-only project', async () => {
    await create({ canWrite: false, service: { listCards: vi.fn(() => of([])) } });
    await settle();
    expect(text()).not.toContain('New card');
    expect(text()).toContain('read-only');
    harness.service['listCards'].mockReturnValue(of([customer]));
  });

  it('keeps listing and says read-only for a project that cannot write', async () => {
    await create({ canWrite: false, service: { listCards: vi.fn(() => of([customer])) } });
    await settle();
    expect(text()).toContain('Customer');
    expect(text()).not.toContain('New card');
    expect(text()).toContain('read-only');
  });

  it('shows a load error with Retry that reloads past the cache', async () => {
    const listCards = vi
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('Agent unreachable')))
      .mockReturnValue(of([customer]));
    await create({ service: { listCards }, imports: [ErrorStateComponent] });
    await settle();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('sneat-datatug-error-state')).not.toBeNull();
    const retry = [...fixture.nativeElement.querySelectorAll('ion-button')].find(
      (b) => (b as HTMLElement).textContent?.trim() === 'Retry',
    ) as HTMLElement;
    retry.click();
    await settle();
    fixture.detectChanges();
    expect(listCards).toHaveBeenLastCalledWith(expect.anything(), undefined, true);
    expect(text()).toContain('Customer');
  });

  it('asks for an environment in a shared project', async () => {
    await create({
      ref: { storeId: 'firestore', spaceID: 'space', projectId: 'training' },
      service: { listCards: vi.fn(() => of([])) },
    });
    await settle();
    expect(
      fixture.nativeElement.querySelector('sneat-datatug-notice-card')?.getAttribute('cardTitle'),
    ).toBe('Choose an environment');
    expect(harness.service['listCards']).not.toHaveBeenCalled();
  });

  it('filters and sorts the list card, newest first with undated cards last', async () => {
    const many: ProjectCardBrief[] = [
      { id: 'b', title: 'Beta', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'a', title: 'Alpha' },
      { id: 'c', title: 'Gamma', createdAt: '2026-02-01T00:00:00Z' },
    ];
    await create({ service: { listCards: vi.fn(() => of(many)) } });
    await settle();
    const page = fixture.componentInstance as unknown as {
      filter: { set(v: string): void };
      sort: { set(v: string): void };
      direction: { set(v: string): void };
    };
    const titles = () =>
      [...fixture.nativeElement.querySelectorAll('ion-item h2')].map((e) => e.textContent?.trim());
    expect(titles()).toEqual(['Alpha', 'Beta', 'Gamma']);
    page.sort.set('newest');
    page.direction.set('desc');
    fixture.detectChanges();
    expect(titles()).toEqual(['Gamma', 'Beta', 'Alpha']);
    page.filter.set('gam');
    fixture.detectChanges();
    expect(titles()).toEqual(['Gamma']);
  });

  it('shows the cards as saved elsewhere when the page is entered again', async () => {
    const listCards = vi.fn(() => of([customer]));
    await create({ service: { listCards } });
    await settle();
    fixture.componentInstance.ionViewWillEnter();
    await settle();
    expect(listCards).toHaveBeenCalledTimes(2);
    expect(listCards).toHaveBeenLastCalledWith(expect.anything(), undefined, true);
  });
});
