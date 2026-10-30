import { Component, inject, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  WALKTHROUGH_ACTIVITY_SIGNALS,
  type ParameterSetActivity,
  type WalkthroughActivity,
  type WalkthroughActivityProject,
} from '@datatug/product-profiles/tab-runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductActivityService } from './product-activity.service';

const project: WalkthroughActivityProject = {
  storeId: 'github.com',
  projectId: 'demo',
};

function parameterSet(): ParameterSetActivity {
  return {
    signal: 'parameter.set',
    project,
    owner: 'board',
    ownerId: 'board-1',
    name: 'customerId',
    value: { kind: 'number', lexeme: '42' },
  };
}

@Component({ selector: 'sneat-test-owner-a', template: '' })
class OwnerA {
  readonly activity = inject(ProductActivityService);
}

@Component({ selector: 'sneat-test-owner-b', template: '' })
class OwnerB {
  readonly activity = inject(ProductActivityService);
}

@Component({
  selector: 'sneat-test-owner-host',
  imports: [OwnerA, OwnerB],
  template: '<sneat-test-owner-a /><sneat-test-owner-b />',
})
class OwnerHost {}

describe('ProductActivityService', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is one app-root bus shared by separate owner component instances', async () => {
    await TestBed.configureTestingModule({
      imports: [OwnerHost],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    const fixture = TestBed.createComponent(OwnerHost);
    fixture.detectChanges();
    const owners = fixture.debugElement.children.map(
      (child) => child.componentInstance as OwnerA | OwnerB,
    );
    expect(owners).toHaveLength(2);
    const [a, b] = owners;
    expect(a.activity).toBe(b.activity);
    expect(a.activity).toBe(TestBed.inject(ProductActivityService));

    const seen: WalkthroughActivity[] = [];
    a.activity.subscribe((activity) => seen.push(activity));
    b.activity.publish(parameterSet());
    a.activity.publish({ ...parameterSet(), name: 'orderId' });

    expect(seen.map((activity) => activity.signal)).toEqual([
      'parameter.set',
      'parameter.set',
    ]);
    expect(seen[1]).toMatchObject({ signal: 'parameter.set', name: 'orderId' });
  });

  it('publishes with no listener without throwing or retaining the signal', () => {
    const activity = TestBed.inject(ProductActivityService);
    expect(() => activity.publish(parameterSet())).not.toThrow();
    const seen: WalkthroughActivity[] = [];
    const subscription = activity.subscribe((received) => seen.push(received));
    // The earlier no-listener signal is not replayed from any history.
    expect(seen).toEqual([]);
    subscription.unsubscribe();
  });

  it('delivers frozen defensive snapshots that survive caller and listener mutation', () => {
    const activity = TestBed.inject(ProductActivityService);
    const received: WalkthroughActivity[] = [];
    activity.subscribe((signal) => received.push(signal));

    const payload = parameterSet();
    activity.publish(payload);
    (payload as unknown as { name: string }).name = 'mutated-after-publish';

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ name: 'customerId' });
    expect(Object.isFrozen(received[0])).toBe(true);
    expect(Object.isFrozen(received[0].project)).toBe(true);
    expect(() => {
      (received[0] as { name: string }).name = 'listener-mutation';
    }).toThrow(TypeError);
    expect(received[0]).toMatchObject({ name: 'customerId' });
  });

  it('delivers to the listener in subscription order and contains a listener error', () => {
    const activity = TestBed.inject(ProductActivityService);
    const order: string[] = [];
    activity.subscribe(() => order.push('first'));
    activity.subscribe(() => {
      order.push('second');
      throw new Error('intentional listener failure');
    });
    activity.subscribe(() => order.push('third'));

    const result = activity.publish(parameterSet());

    expect(order).toEqual(['first', 'second', 'third']);
    expect(result).toEqual({ delivered: 2, failed: 1 });
  });

  it('never writes storage, calls the network or logs a payload', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const activity = TestBed.inject(ProductActivityService);
    activity.subscribe(() => {
      throw new Error('a listener failure must stay silent');
    });

    activity.publish(parameterSet());

    expect(setItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it('exposes the accepted nine signal discriminants unchanged', () => {
    expect([...WALKTHROUGH_ACTIVITY_SIGNALS]).toEqual([
      'route.loaded',
      'parameter.set',
      'record.selected',
      'query.completed',
      'panel.opened',
      'filter.applied',
      'check.completed',
      'incident.opened',
      'board-tutorial.progress',
    ]);
  });
});
