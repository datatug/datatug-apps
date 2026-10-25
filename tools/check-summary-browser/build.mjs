import { build } from 'vite';
import angular from '@analogjs/vite-plugin-angular';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const directory = path.resolve('tools/check-summary-browser');
const output = path.resolve('dist/tools/check-summary-browser');
const forbidden =
  /(?:ag[-_](?:grid|charts)|@datatug\/(?:ag-grid|charts)|libs\/datatug\/(?:ag-grid|charts))/i;
const modules = new Set();
let audited = false;
await build({
  configFile: false,
  root: directory,
  resolve: {
    // Private leaf aliases avoid importing the full app/library barrel into this reference-only build.
    alias: [
      {
        find: '@sneat/datatug-main/check-summary-link',
        replacement: path.resolve(
          'libs/datatug/main/src/lib/check-summary/check-summary-link.component.ts',
        ),
      },
      {
        find: '@sneat/datatug-main/check-summary-contract',
        replacement: path.resolve(
          'libs/datatug/main/src/lib/check-summary/check-summary-contract.ts',
        ),
      },
      {
        find: '@sneat/datatug-main/project-page-href',
        replacement: path.resolve(
          'libs/datatug/main/src/lib/nav/project-page-href.ts',
        ),
      },
    ],
    tsconfigPaths: true,
    dedupe: ['@angular/core', '@angular/common', '@angular/router', 'rxjs'],
  },
  plugins: [
    angular({ jit: true, tsconfig: path.join(directory, 'tsconfig.json') }),
    {
      name: 'check-summary-no-ag-closure',
      generateBundle(_options, bundle) {
        for (const id of this.getModuleIds()) {
          if (forbidden.test(id))
            throw new Error(
              'Restricted dependency in reference harness module graph: ' + id,
            );
          modules.add(id);
          if (this.getModuleInfo(id)?.isExternal)
            throw new Error('Unaudited external dependency: ' + id);
        }
        for (const [name, entry] of Object.entries(bundle)) {
          const content =
            entry.type === 'chunk' ? entry.code : String(entry.source);
          if (forbidden.test(name) || forbidden.test(content))
            throw new Error('Restricted name or bytes in output: ' + name);
        }
        audited = true;
      },
    },
  ],
  build: {
    outDir: output,
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
    target: 'es2022',
    manifest: true,
  },
});
if (!audited || !modules.size) throw new Error('No complete bundle audit ran');
async function collect(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await collect(target)));
    else files.push(target);
  }
  return files;
}
const files = [];
for (const file of await collect(output)) {
  const bytes = await readFile(file);
  if (
    forbidden.test(file.slice(output.length)) ||
    forbidden.test(bytes.toString())
  )
    throw new Error('Restricted emitted asset: ' + file);
  files.push({
    path: path.relative(output, file),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
  });
}
await mkdir('coverage/check-summary-browser', { recursive: true });
await writeFile(
  path.join(output, 'ag-free-audit.json'),
  JSON.stringify(
    {
      schemaVersion: 1,
      purpose: 'Check summary reference harness only',
      modules: [...modules].sort(),
      files,
      auditedAt: new Date().toISOString(),
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    built: true,
    modulesAudited: modules.size,
    filesAudited: files.length,
    output,
  }),
);
