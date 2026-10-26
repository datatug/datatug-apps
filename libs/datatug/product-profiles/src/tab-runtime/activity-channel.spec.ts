import { describe, expect, it, vi } from 'vitest';
import {
  WALKTHROUGH_ACTIVITY_SIGNALS,
  WalkthroughActivityChannel,
  type BoardTutorialProgressActivity,
  type CheckCompletedActivity,
  type FilterAppliedActivity,
  type IncidentOpenedActivity,
  type PanelOpenedActivity,
  type QueryCompletedActivity,
  type RecordSelectedActivity,
  type RouteLoadedActivity,
  type WalkthroughActivity,
  type WalkthroughActivityProject,
} from './activity-channel';

const project: WalkthroughActivityProject = {
  storeId: 'github',
  projectId: 'demo-project',
  spaceID: 'space-1',
  projectApi: 'cloud',
  branch: 'main',
};

const scalar = { kind: 'string' as const, value: 'BOTTM' };

const activities: readonly WalkthroughActivity[] = [
  {
    signal: 'route.loaded',
    project,
    routeKind: 'query',
    assetIds: ['orders', 'countries'],
  },
  {
    signal: 'parameter.set',
    project,
    owner: 'query',
    ownerId: 'orders',
    name: 'CustomerID',
    value: scalar,
  },
  {
    signal: 'record.selected',
    project,
    asset: { kind: 'table', source: 'demodb', table: 'orders' },
    key: { OrderID: { kind: 'number', lexeme: '11045' } },
    row: { CustomerID: scalar },
  },
  {
    signal: 'query.completed',
    project,
    queryId: 'orders',
    ok: true,
    rowCount: 12,
  },
  {
    signal: 'panel.opened',
    project,
    panel: 'related',
    asset: { kind: 'query', queryId: 'orders' },
  },
  {
    signal: 'filter.applied',
    project,
    source: 'demodb',
    stream: 'orders',
    field: 'customer',
    value: scalar,
  },
  {
    signal: 'check.completed',
    project,
    checkId: 'check-1',
    outcome: 'pass',
  },
  {
    signal: 'incident.opened',
    project,
    incident: { storeId: 'incidents', incidentId: 'incident-1' },
  },
  {
    signal: 'board-tutorial.progress',
    project,
    boardId: 'orders-at-risk',
    complete: false,
    cards: ['orders'],
  },
];

describe('WalkthroughActivityChannel', () => {
  it('models all nine ordinary signals and delivers each synchronously', () => {
    const channel = new WalkthroughActivityChannel();
    const received: WalkthroughActivity[] = [];
    channel.subscribe((activity) => received.push(activity));
    for (const activity of activities) channel.publish(activity);
    expect(received.map((activity) => activity.signal)).toEqual(
      WALKTHROUGH_ACTIVITY_SIGNALS,
    );
    expect(received[0]).toEqual(activities[0]);
    expect(received[8]).toEqual(activities[8]);
  });

  it('publishes with no listener without queueing or failing', () => {
    const channel = new WalkthroughActivityChannel();
    expect(channel.listenerCount).toBe(0);
    expect(channel.publish(activities[0])).toEqual({
      delivered: 0,
      failed: 0,
    });
    const received: WalkthroughActivity[] = [];
    channel.subscribe((activity) => received.push(activity));
    expect(received).toEqual([]);
  });

  it('delivers in subscription order and unsubscribes idempotently', () => {
    const channel = new WalkthroughActivityChannel();
    const order: string[] = [];
    const first = channel.subscribe(() => order.push('first'));
    channel.subscribe(() => order.push('second'));
    channel.publish(activities[0]);
    expect(order).toEqual(['first', 'second']);
    first.unsubscribe();
    first.unsubscribe();
    channel.publish(activities[0]);
    expect(order).toEqual(['first', 'second', 'second']);
    expect(channel.listenerCount).toBe(1);
  });

  it("does not let one listener's mutation change another listener's payload", () => {
    const channel = new WalkthroughActivityChannel();
    const route = activities[0] as RouteLoadedActivity;
    const seen: unknown[] = [];
    channel.subscribe((activity) => {
      expect(Object.isFrozen(activity)).toBe(true);
      expect(Object.isFrozen(activity.project)).toBe(true);
      expect(() => {
        (activity as unknown as { routeKind: string }).routeKind = 'mutated';
      }).toThrow(TypeError);
      seen.push(activity);
    });
    channel.subscribe((activity) => {
      seen.push(activity);
    });
    channel.publish(route);
    expect((seen[0] as RouteLoadedActivity).routeKind).toBe('query');
    expect((seen[1] as RouteLoadedActivity).routeKind).toBe('query');
    expect(
      (seen[1] as RouteLoadedActivity).assetIds,
    ).not.toBe((seen[0] as RouteLoadedActivity).assetIds);
  });

  it('snapshots the caller payload before delivery', () => {
    const channel = new WalkthroughActivityChannel();
    const route = activities[0] as RouteLoadedActivity;
    let received: RouteLoadedActivity | undefined;
    channel.subscribe((activity) => {
      received = activity as RouteLoadedActivity;
    });
    channel.publish(route);
    (route as unknown as { routeKind: string }).routeKind = 'changed';
    (route.assetIds as string[])[0] = 'changed';
    expect(received?.routeKind).toBe('query');
    expect(received?.assetIds).toEqual(['orders', 'countries']);
    channel.publish({ ...route, routeKind: 'card' });
    expect(received?.routeKind).toBe('card');
  });

  it('delivers to subscriptions created before a publication but not to one created during it', () => {
    const channel = new WalkthroughActivityChannel();
    const order: string[] = [];
    let lateSubscription: { unsubscribe(): void } | undefined;
    channel.subscribe(() => {
      order.push('first');
      lateSubscription = channel.subscribe(() => order.push('late'));
    });
    channel.subscribe(() => order.push('second'));
    channel.publish(activities[0]);
    expect(order).toEqual(['first', 'second']);
    channel.publish(activities[0]);
    expect(order).toEqual(['first', 'second', 'first', 'second', 'late']);
    lateSubscription?.unsubscribe();
  });

  it('skips a subscription removed before its turn but not one already called', () => {
    const channel = new WalkthroughActivityChannel();
    const order: string[] = [];
    const holder: { second?: { unsubscribe(): void } } = {};
    channel.subscribe(() => {
      order.push('first');
      holder.second?.unsubscribe();
    });
    holder.second = channel.subscribe(() => order.push('second'));
    channel.publish(activities[0]);
    expect(order).toEqual(['first']);
    expect(channel.listenerCount).toBe(1);
  });

  it('delivers a reentrant publication before the remaining outer listeners', () => {
    const channel = new WalkthroughActivityChannel();
    const order: string[] = [];
    channel.subscribe((activity) => {
      order.push(`outer-a:${activity.signal}`);
      if (activity.signal === 'route.loaded')
        channel.publish(activities[1]);
    });
    channel.subscribe((activity) => order.push(`outer-b:${activity.signal}`));
    channel.publish(activities[0]);
    expect(order).toEqual([
      'outer-a:route.loaded',
      'outer-a:parameter.set',
      'outer-b:parameter.set',
      'outer-b:route.loaded',
    ]);
  });

  it('contains listener errors, reports the failure count and keeps other listeners', () => {
    const channel = new WalkthroughActivityChannel();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const logWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const order: string[] = [];
    channel.subscribe(() => {
      order.push('first');
      throw new Error('listener failed');
    });
    channel.subscribe(() => order.push('second'));
    expect(channel.publish(activities[0])).toEqual({
      delivered: 1,
      failed: 1,
    });
    expect(order).toEqual(['first', 'second']);
    expect(log).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
    log.mockRestore();
    logWarn.mockRestore();
  });

  it('keeps different signal payloads and their nested maps independent', () => {
    const channel = new WalkthroughActivityChannel();
    const received: WalkthroughActivity[] = [];
    channel.subscribe((activity) => received.push(activity));
    channel.publish(activities[2]);
    channel.publish(activities[3]);
    const record = received[0] as RecordSelectedActivity;
    const query = received[1] as QueryCompletedActivity;
    expect(record.key).toEqual({
      OrderID: { kind: 'number', lexeme: '11045' },
    });
    expect(query).toEqual({
      signal: 'query.completed',
      project,
      queryId: 'orders',
      ok: true,
      rowCount: 12,
    });
    const events = [
      activities[4] as PanelOpenedActivity,
      activities[5] as FilterAppliedActivity,
      activities[6] as CheckCompletedActivity,
      activities[7] as IncidentOpenedActivity,
      activities[8] as BoardTutorialProgressActivity,
    ];
    for (const event of events) channel.publish(event);
    expect(received.slice(2).map((event) => event.signal)).toEqual([
      'panel.opened',
      'filter.applied',
      'check.completed',
      'incident.opened',
      'board-tutorial.progress',
    ]);
  });

  it('retains no delivery history across unsubscribes', () => {
    const channel = new WalkthroughActivityChannel();
    const listener = vi.fn();
    const subscription = channel.subscribe(listener);
    channel.publish(activities[0]);
    subscription.unsubscribe();
    channel.publish(activities[0]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(channel.listenerCount).toBe(0);
  });
});

describe('WalkthroughActivityChannel own-property maps', () => {
  const jsonRow = (): Record<string, unknown> =>
    JSON.parse(
      '{"__proto__":{"kind":"string","value":"proto-cell"},' +
        '"constructor":{"kind":"string","value":"constructor-cell"},' +
        '"prototype":{"kind":"string","value":"prototype-cell"},' +
        '"naïve 東京":{"kind":"string","value":"München 🙂"}}',
    ) as Record<string, unknown>;

  it('preserves own __proto__, constructor and prototype row columns as data', () => {
    const channel = new WalkthroughActivityChannel();
    let received: RecordSelectedActivity | undefined;
    channel.subscribe((activity) => {
      received = activity as RecordSelectedActivity;
    });
    const row = jsonRow();
    channel.publish({
      signal: 'record.selected',
      project,
      asset: { kind: 'query', queryId: 'orders' },
      key: {},
      row: row as RecordSelectedActivity['row'],
    });

    const delivered = received?.row as Record<string, unknown>;
    expect(Object.keys(delivered).sort()).toEqual(
      ['__proto__', 'constructor', 'naïve 東京', 'prototype'].sort(),
    );
    expect(Object.hasOwn(delivered, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(delivered)).toBe(Object.prototype);
    expect(delivered['__proto__']).toEqual({
      kind: 'string',
      value: 'proto-cell',
    });
    expect(delivered['constructor']).toEqual({
      kind: 'string',
      value: 'constructor-cell',
    });
    expect(delivered['prototype']).toEqual({
      kind: 'string',
      value: 'prototype-cell',
    });
    expect(Object.isFrozen(delivered)).toBe(true);
  });

  it('does not widen inherited input into row data', () => {
    const channel = new WalkthroughActivityChannel();
    let received: RecordSelectedActivity | undefined;
    channel.subscribe((activity) => {
      received = activity as RecordSelectedActivity;
    });
    const row = Object.assign(
      Object.create({ inherited: { kind: 'string', value: 'not-data' } }),
      { own: { kind: 'string', value: 'data' } },
    ) as RecordSelectedActivity['row'];
    channel.publish({
      signal: 'record.selected',
      project,
      asset: { kind: 'query', queryId: 'orders' },
      key: {},
      row,
    });
    const delivered = received?.row as Record<string, unknown>;
    expect(Object.keys(delivered)).toEqual(['own']);
    expect('inherited' in delivered).toBe(false);
    expect(Object.getPrototypeOf(delivered)).toBe(Object.prototype);
  });

  it('keeps __proto__ columns isolated from caller and listener mutation', () => {
    const channel = new WalkthroughActivityChannel();
    const seen: RecordSelectedActivity[] = [];
    channel.subscribe((activity) => {
      const record = activity as RecordSelectedActivity;
      seen.push(record);
      expect(() => {
        (record.row as Record<string, unknown>)['__proto__'] = {
          kind: 'string',
          value: 'listener',
        };
      }).toThrow(TypeError);
    });
    channel.subscribe((activity) => {
      seen.push(activity as RecordSelectedActivity);
    });
    const row = jsonRow();
    channel.publish({
      signal: 'record.selected',
      project,
      asset: { kind: 'query', queryId: 'orders' },
      key: {},
      row: row as RecordSelectedActivity['row'],
    });
    (row as Record<string, unknown>)['__proto__'] = {
      kind: 'string',
      value: 'caller',
    } as never;
    expect(row).toBeDefined();
    expect(
      (seen[1].row as Record<string, unknown>)['__proto__'],
    ).toEqual({ kind: 'string', value: 'proto-cell' });
    expect(seen[0].row).not.toBe(seen[1].row);
    expect(
      (seen[0].row as Record<string, unknown>)['__proto__'],
    ).not.toBe((seen[1].row as Record<string, unknown>)['__proto__']);
  });
});
