import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { readFile, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
const require = createRequire(import.meta.url);
const output = resolve(process.argv[2] ?? 'dist/querydock-engine-assets');
const packages = [
  {
    name: '@duckdb/duckdb-wasm',
    pin: '1.33.1-dev57.0',
    entry: 'dist/duckdb-mvp.wasm',
    dir: 'duckdb',
    files: ['duckdb-eh.wasm'],
    source: 'duckdb-browser-blocking.mjs',
    bundle: 'duckdb-blocking.mjs',
  },
  {
    name: '@electric-sql/pglite',
    pin: '0.5.11',
    entry: '.',
    dir: 'pglite',
    files: ['pglite.wasm', 'initdb.wasm', 'pglite.data'],
  },
];
for (const pkg of packages) {
  const entry =
    pkg.entry === '.'
      ? require.resolve(pkg.name)
      : require.resolve(`${pkg.name}/${pkg.entry}`);
  const dist = dirname(entry),
    root = dirname(dist);
  const manifest = JSON.parse(
    await readFile(join(root, 'package.json'), 'utf8'),
  );
  if (manifest.version !== pkg.pin)
    throw new Error(`${pkg.name} must be exactly ${pkg.pin}`);
  const target = join(output, 'engines', pkg.dir, pkg.pin);
  await mkdir(target, { recursive: true });
  for (const file of pkg.files)
    await copyFile(join(dist, file), join(target, file));
  await copyFile(
    pkg.dir === 'duckdb'
      ? new URL('./licenses/duckdb-wasm.txt', import.meta.url)
      : join(root, 'LICENSE'),
    join(target, 'LICENSE'),
  );
  if (pkg.source)
    await build({
      entryPoints: [join(dist, pkg.source)],
      outfile: join(target, pkg.bundle),
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      logLevel: 'silent',
    });
  if (pkg.dir === 'pglite') {
    const parserRoot = dirname(require.resolve('@pgsql/parser/v18'));
    const parserManifest = JSON.parse(
      await readFile(join(dirname(parserRoot), 'package.json'), 'utf8'),
    );
    if (parserManifest.version !== '1.6.2')
      throw new Error('PostgreSQL parser must be exactly 1.6.2');
    await build({
      entryPoints: [join(parserRoot, 'v18/index.js')],
      plugins: [
        {
          name: 'parser-module-relative-wasm',
          setup(builder) {
            builder.onLoad({ filter: /libpg-query\.js$/ }, async ({ path }) => {
              const source = await readFile(path, 'utf8');
              const workerBase = '_scriptName=self.location.href';
              if (!source.includes(workerBase))
                throw new Error('Pinned parser worker asset locator changed.');
              // A module imported by a worker must resolve WASM beside this module,
              // rather than beside the top-level Angular worker bundle.
              return {
                contents:
                  source.replace(workerBase, '_scriptName=import.meta.url') +
                  '\nexport default PgQueryModule;\n',
                loader: 'js',
              };
            });
          },
        },
      ],
      define: { process: 'undefined' },
      external: ['node:fs', 'node:crypto'],
      outfile: join(target, 'postgres-parser.mjs'),
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      logLevel: 'silent',
    });
    await copyFile(
      join(parserRoot, 'v18/libpg-query.wasm'),
      join(target, 'libpg-query.wasm'),
    );
    await copyFile(
      join(dirname(parserRoot), 'LICENSE'),
      join(target, 'PARSER-LICENSE'),
    );
  }
  const assets = [
    ...pkg.files,
    'LICENSE',
    ...(pkg.bundle
      ? [pkg.bundle]
      : ['postgres-parser.mjs', 'libpg-query.wasm', 'PARSER-LICENSE']),
  ];
  const digests = {};
  for (const file of assets)
    digests[file] = createHash('sha256')
      .update(await readFile(join(target, file)))
      .digest('hex');
  await writeFile(
    join(target, 'manifest.json'),
    JSON.stringify(
      { package: pkg.name, version: pkg.pin, sha256: digests },
      null,
      2,
    ) + '\n',
  );
}
console.log(`Prepared pinned first-party engine assets at ${output}`);
