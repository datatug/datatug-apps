import type { IProjectRef } from '../core/project-context';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import type { WalkthroughResolvedTarget } from './walkthrough-condition-evaluator';
import { walkthroughTargetRoute } from './walkthrough-target-route';

const PROJECT: IProjectRef = {
  storeId: 'local-agent',
  projectId: 'demo-tour',
  projectApi: 'local',
  branch: 'main',
};

function route(target: WalkthroughResolvedTarget) {
  return walkthroughTargetRoute(target, {
    project: PROJECT,
    walkthroughId: 'tour',
  });
}

describe('walkthroughTargetRoute', () => {
  it.each<WalkthroughResolvedTarget>([
    { kind: 'query', queryId: '..', parameters: [] },
    { kind: 'board', boardId: '..', parameters: [], tutorial: false },
    { kind: 'card', cardId: '..', parameters: [] },
    { kind: 'check', checkId: '..' },
    {
      kind: 'incident',
      incident: { storeId: 'incident-store', incidentId: '..' },
    },
  ])('refuses an unrepresentable $kind target without navigating home', (target) => {
    expect(route(target)).toMatchObject({ kind: 'unavailable' });
  });

  it('opens a saved query through its native page and id, preserving qualifiers', () => {
    const result = route({ kind: 'query', queryId: 'carrier/booking', parameters: [] });
    expect(result.kind).toBe('href');
    if (result.kind !== 'href') return;
    expect(result.href).toBe(
      withQuery(
        projectPageHref(PROJECT, ['query', 'carrier/booking']),
        'id=carrier%2Fbooking',
      ),
    );
    expect(result.href).toContain('projectApi=local');
    expect(result.href).toContain('branch=main');
  });

  it('refuses a query with authored parameters instead of dropping them', () => {
    const result = route({
      kind: 'query',
      queryId: 'carrier-booking',
      parameters: [{ name: 'request_id', value: { kind: 'string', value: 'r-1' } }],
    });
    expect(result).toMatchObject({
      kind: 'unavailable',
      target: 'query "carrier-booking"',
    });
  });

  it('opens a board and adds the tutorial query only when declared', () => {
    const plain = route({
      kind: 'board',
      boardId: 'orders-at-risk',
      parameters: [],
      tutorial: false,
    });
    expect(plain).toEqual({
      kind: 'href',
      href: projectPageHref(PROJECT, ['board', 'orders-at-risk']),
    });

    const tutorial = route({
      kind: 'board',
      boardId: 'orders-at-risk',
      parameters: [],
      tutorial: true,
    });
    expect(tutorial).toEqual({
      kind: 'href',
      href: withQuery(
        projectPageHref(PROJECT, ['board', 'orders-at-risk']),
        'mode=tutorial&walkthrough=tour',
      ),
    });
  });

  it('opens an incident list or one native incident page', () => {
    expect(route({ kind: 'incident', incident: null })).toEqual({
      kind: 'href',
      href: projectPageHref(PROJECT, ['incidents']),
    });
    expect(
      route({
        kind: 'incident',
        incident: { storeId: 'incident-store', incidentId: 'inc-1' },
      }),
    ).toEqual({
      kind: 'href',
      href: projectPageHref(PROJECT, ['incidents', 'incident-store', 'inc-1']),
    });
  });

  it('opens a Check at its native address and an unkeyed table', () => {
    expect(route({ kind: 'check', checkId: 'orders-check' })).toEqual({
      kind: 'href',
      href: projectPageHref(PROJECT, ['checks', 'orders-check']),
    });
    expect(
      route({
        kind: 'table-record',
        source: 'northwind',
        table: 'orders',
        key: [],
      }),
    ).toEqual({
      kind: 'href',
      href: projectPageHref(PROJECT, ['browser-db', 'northwind', 'orders']),
    });
  });

  it('keeps keyed records, related panels, logs and providers explicitly unavailable', () => {
    expect(
      route({
        kind: 'table-record',
        source: 'northwind',
        table: 'orders',
        key: [{ name: 'id', value: { kind: 'number', lexeme: '11045' } }],
      }).kind,
    ).toBe('unavailable');
    expect(
      route({
        kind: 'related',
        source: 'northwind',
        table: 'orders',
        key: [{ name: 'id', value: { kind: 'number', lexeme: '11045' } }],
      }).kind,
    ).toBe('unavailable');
    expect(
      route({ kind: 'log-source', source: 'shipping-logs', filter: [] }).kind,
    ).toBe('unavailable');
    expect(
      route({ kind: 'public-data-provider', provider: 'ecb' }).kind,
    ).toBe('unavailable');
  });

  it('has no navigation for a none target', () => {
    expect(route({ kind: 'none' })).toEqual({ kind: 'none' });
  });
});
