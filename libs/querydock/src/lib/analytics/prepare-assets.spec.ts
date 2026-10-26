import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
it('prepares deterministic self-hosted assets from exact pins with verified hashes', async () => {
  const target = await mkdtemp(join(tmpdir(), 'querydock-analytics-assets-'));
  const root = resolve(import.meta.dirname, '../../../../..');
  const script = join(
    root,
    'libs/querydock/src/lib/analytics/prepare-assets.mjs',
  );
  try {
    execFileSync(process.execPath, [script, target], { cwd: root });
    const manifests: string[] = [];
    for (const [name, pin, module] of [
      ['duckdb', '1.33.1-dev57.0', 'duckdb-blocking.mjs'],
      ['pglite', '0.5.11', 'postgres-parser.mjs'],
    ]) {
      const folder = join(target, 'engines', name, pin);
      const text = await readFile(join(folder, 'manifest.json'), 'utf8');
      manifests.push(text);
      const manifest = JSON.parse(text) as {
        version: string;
        sha256: Record<string, string>;
      };
      expect(manifest.version).toBe(pin);
      for (const [file, digest] of Object.entries(manifest.sha256))
        expect(
          createHash('sha256')
            .update(await readFile(join(folder, file)))
            .digest('hex'),
        ).toBe(digest);
      expect(
        (await readFile(join(folder, module), 'utf8')).length,
      ).toBeGreaterThan(1000);
    }
    execFileSync(process.execPath, [script, target], { cwd: root });
    expect(
      await readFile(
        join(target, 'engines/duckdb/1.33.1-dev57.0/manifest.json'),
        'utf8',
      ),
    ).toBe(manifests[0]);
    expect(
      await readFile(
        join(target, 'engines/pglite/0.5.11/manifest.json'),
        'utf8',
      ),
    ).toBe(manifests[1]);
  } finally {
    await rm(target, { recursive: true, force: true });
  }
}, 30_000);
