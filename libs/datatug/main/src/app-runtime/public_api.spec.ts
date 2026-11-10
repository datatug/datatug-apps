import { describe, expect, it, vi } from 'vitest';
import { PUBLIC_SQLITE_COMPARE_WASM_PIN } from '../lib/queries/public-sqlite-comparison-pin.token';

const { evaluated, targets } = vi.hoisted(() => ({
  evaluated: [] as string[],
  targets: {
    routing: class Routing {},
    menu: class Menu {},
    header: class Header {},
    walkthrough: class Walkthrough {},
    sqlite: class Sqlite {},
    ovdb: class Ovdb {},
    logs: class Logs {},
    tryTugql: class TryTugql {},
    notFound: class NotFound {},
  },
}));

// Sentinels observe module evaluation without importing every real feature into
// one unit-test worker. Any admission through the old barrel is a failure.
vi.mock('../public_api', () => {
  throw new Error('The app runtime must not admit the primary feature barrel');
});
vi.mock('../lib/routes/datatug-routing.module', () => {
  evaluated.push('routing');
  return { DatatugRoutingModule: targets.routing };
});
vi.mock('../lib/menu/datatug-menu.component', () => {
  evaluated.push('menu');
  return { DatatugMenuComponent: targets.menu };
});
vi.mock('../lib/menu/datatug-header-auth.component', () => {
  evaluated.push('header');
  return { DatatugHeaderAuthComponent: targets.header };
});
vi.mock('../lib/walkthroughs/walkthrough-session-host.component', () => {
  evaluated.push('walkthrough');
  return { WalkthroughSessionHostComponent: targets.walkthrough };
});
vi.mock('../lib/pages/demo-sqlite/demo-sqlite-page.component', () => {
  evaluated.push('sqlite');
  return { DemoSqlitePageComponent: targets.sqlite };
});
vi.mock('../lib/pages/demo-ovdb/demo-ovdb-page.component', () => {
  evaluated.push('ovdb');
  return { DemoOvdbPageComponent: targets.ovdb };
});
vi.mock('../lib/pages/demo-logs/demo-logs-page.component', () => {
  evaluated.push('logs');
  return { DemoLogsPageComponent: targets.logs };
});
vi.mock('../lib/pages/try-tugql/try-tugql-page.component', () => {
  evaluated.push('tryTugql');
  return { TryTugqlPageComponent: targets.tryTugql };
});
vi.mock('../lib/routes/project-not-found-page.component', () => {
  evaluated.push('notFound');
  return { ProjectNotFoundPageComponent: targets.notFound };
});

describe('app runtime public entrypoint', () => {
  it('admits only the requested target and preserves the original token and target identities', async () => {
    expect(evaluated).toEqual([]);
    const runtime = await import('./public_api');
    expect(evaluated).toEqual([]);
    expect(runtime.PUBLIC_SQLITE_COMPARE_WASM_PIN).toBe(
      PUBLIC_SQLITE_COMPARE_WASM_PIN,
    );

    const cases = [
      ['routing', runtime.loadDatatugRoutingModule],
      ['menu', runtime.loadDatatugMenu],
      ['header', runtime.loadDatatugHeaderAuth],
      ['walkthrough', runtime.loadWalkthroughSessionHost],
      ['sqlite', runtime.loadDemoSqlitePage],
      ['ovdb', runtime.loadDemoOvdbPage],
      ['logs', runtime.loadDemoLogsPage],
      ['tryTugql', runtime.loadTryTugqlPage],
      ['notFound', runtime.loadNotFoundPage],
    ] as const;
    const admitted: string[] = [];
    for (const [name, load] of cases) {
      expect(await load()).toBe(targets[name]);
      admitted.push(name);
      expect(evaluated).toEqual(admitted);
      // Repeated route admission must return the same class, without another
      // module evaluation or an entrypoint-specific wrapper component.
      expect(await load()).toBe(targets[name]);
      expect(evaluated).toEqual(admitted);
    }
  });
});
