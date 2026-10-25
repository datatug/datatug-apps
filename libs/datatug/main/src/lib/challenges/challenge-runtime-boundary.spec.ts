import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import initSqlJs from 'sql.js';
import { executeBrowserSqlite } from '../queries/browser-sqlite-query.worker';
import { CHALLENGE_ENGINE, CHALLENGE_LIMITS } from './challenge-limits';

function workspaceRoot(): string {
  let current = process.cwd();
  for (;;) {
    if (existsSync(join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = dirname(current);
    if (parent === current) throw new Error('the pnpm workspace root could not be located');
    current = parent;
  }
}

const CHALLENGE_DIRECTORY = join(workspaceRoot(), 'libs/datatug/main/src/lib/challenges');
const ROOT_PACKAGE = JSON.parse(
  readFileSync(join(workspaceRoot(), 'package.json'), 'utf8'),
) as { readonly dependencies: Readonly<Record<string, string>> };

function productionSources(): { readonly name: string; readonly text: string }[] {
  return readdirSync(CHALLENGE_DIRECTORY)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.spec-helper.ts'))
    .map((name) => ({ name, text: readFileSync(join(CHALLENGE_DIRECTORY, name), 'utf8') }));
}

const FORBIDDEN = [
  /\bfetch\s*\(/u,
  /XMLHttpRequest/u,
  /WebSocket/u,
  /Authorization/u,
  /credentials/u,
  /localStorage/u,
  /sessionStorage/u,
  /indexedDB/u,
  /installOpfsSAHPoolVfs/u,
  /openvaultdb/iu,
  /query-dispatch/u,
  /federated-query/u,
  /browser-sqlite-query/u,
  /http-credential/u,
  /connector/iu,
];

/** The one approved federated-result contract import: the type only, never an executor. */
const APPROVED_TYPE_ONLY_FEDERATED_IMPORT =
  /^import\s+type\s+\{\s*FederatedQueryResult\s*\}\s+from\s+['"][^'"]*federated-query-executor['"];?$/mu;

function boundaryViolations(name: string, text: string): string[] {
  // Remove only that exact declaration, then apply the original forbidden
  // patterns to everything that remains. A mixed file that adds
  // `import { FederatedQueryService } ...` therefore stays visible instead of
  // hiding behind the allowed type import elsewhere in the file.
  const remainder = text.replace(APPROVED_TYPE_ONLY_FEDERATED_IMPORT, '');
  const violations: string[] = [];
  for (const pattern of FORBIDDEN) {
    if (!pattern.test(remainder)) continue;
    const key = String(pattern);
    if (key === String(/sessionStorage/u) && name === 'challenge-attempt-store.ts')
      continue;
    if (key === String(/federated-query/u)) {
      violations.push(
        name === 'challenge-page-coordinator.ts'
          ? 'federated-query execution import'
          : key,
      );
      continue;
    }
    violations.push(key);
  }
  return violations;
}

describe('challenge runtime boundary', () => {
  it('pins the approved limits exactly', () => {
    expect(CHALLENGE_LIMITS).toEqual({
      fixtureBytes: 10 * 1024 * 1024,
      sqlBytes: 64 * 1024,
      fixtureTimeMs: 10_000,
      submissionTimeMs: 60_000,
      resultRows: 1000,
      resultColumns: 40,
      resultBytes: 1024 * 1024,
      wasmMemoryBytes: 128 * 1024 * 1024,
      wasmInitialMemoryBytes: 8 * 1024 * 1024,
    });
  });

  it('pins the engine package version used by the runtime', () => {
    expect(CHALLENGE_ENGINE).toMatchObject({
      package: '@sqlite.org/sqlite-wasm',
      packageVersion: '3.54.1-build1',
      sqliteVersion: '3.54.1',
    });
    expect(ROOT_PACKAGE.dependencies[CHALLENGE_ENGINE.package]).toBe(CHALLENGE_ENGINE.packageVersion);
  });

  it('builds the disposable engine only on an in-memory, WASM-capped module', () => {
    const sources = productionSources();
    const engine = sources.find((source) => source.name === 'challenge-sqlite-engine.ts');
    expect(engine).toBeDefined();
    expect(engine?.text).toContain("':memory:'");
    expect(engine?.text).toContain('wasmMemory');
    expect(engine?.text).toContain('WebAssembly.Memory');
    expect(engine?.text).not.toContain('installOpfsSAHPoolVfs');
  });

  it('has no network, credential, connector or browser-persistence path in the challenge runtime', () => {
    const sources = productionSources();
    for (const source of sources) {
      const violations = boundaryViolations(source.name, source.text);
      expect({ file: source.name, violations }).toEqual({
        file: source.name,
        violations: [],
      });
    }
  });

  it('keeps the boundary allowlist to the owning capability, not whole files', () => {
    // The one approved tab store owns sessionStorage.
    expect(boundaryViolations('challenge-attempt-store.ts', "globalThis.sessionStorage")).toEqual([]);
    // The coordinator may name the federated result only as a TYPE, never execute it.
    expect(
      boundaryViolations(
        'challenge-page-coordinator.ts',
        "import type { FederatedQueryResult } from '../queries/federated-query-executor';",
      ),
    ).toEqual([]);
    expect(
      boundaryViolations(
        'challenge-page-coordinator.ts',
        "import { executeFederatedQuery } from '../queries/federated-query-executor';",
      ),
    ).toContain('federated-query execution import');
    // A mixed file cannot hide a value/service import behind an allowed type
    // import elsewhere in the same source.
    expect(
      boundaryViolations(
        'challenge-page-coordinator.ts',
        "import type { FederatedQueryResult } from '../queries/federated-query-executor';\nimport { FederatedQueryService } from '../queries/federated-query.service';",
      ),
    ).toContain('federated-query execution import');
    // Any other file mentioning session storage is still forbidden.
    expect(
      boundaryViolations('challenge-guided-panel.component.ts', 'sessionStorage.getItem(k)'),
    ).toContain('/sessionStorage/u');
    // A storage adapter may not smuggle in production query dispatch.
    expect(
      boundaryViolations(
        'challenge-attempt-store.ts',
        "import { QueryDispatchService } from '../queries/query-dispatch.service';",
      ),
    ).toContain('/query-dispatch/u');
  });

  it('leaves the production browser SQLite worker read-only', async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    try {
      db.run('CREATE TABLE t (id INTEGER)');
      db.run('INSERT INTO t VALUES (1)');
      const fixture = db.export();
      await expect(executeBrowserSqlite({ sql: 'DELETE FROM t', fixture, bindings: [] }, async () => SQL))
        .rejects.toThrow(/read-only SELECT/u);
    } finally {
      db.close();
    }
  });
});
