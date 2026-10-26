/** Wrangler's temporary workerd belongs to this foreground command and exits with it. */
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const temporary = await mkdtemp(join(tmpdir(), 'querydock-worker-types-'));
function run(args) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`Worker typecheck command failed: ${result.status}`);
}
try {
  run([
    'node_modules/wrangler/bin/wrangler.js',
    'types',
    join(temporary, 'worker.d.ts'),
    '--config',
    'apps/querydock-app/wrangler.jsonc',
  ]);
  await writeFile(
    join(temporary, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        allowJs: true,
        checkJs: true,
        noEmit: true,
        strict: true,
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        skipLibCheck: true,
        types: [],
        lib: ['ES2022'],
      },
      files: [
        join(temporary, 'worker.d.ts'),
        resolve('apps/querydock-app/deploy/serve.mjs'),
      ],
    }),
  );
  run([
    'node_modules/typescript/bin/tsc',
    '-p',
    join(temporary, 'tsconfig.json'),
  ]);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
