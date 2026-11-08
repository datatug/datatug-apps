import { localizedDocument } from './documents.mjs';
import { packageOffline } from './offline.mjs';
import { parse } from 'parse5';
import { createHash } from 'node:crypto';
import {
  mkdir,
  readdir,
  copyFile,
  readFile,
  writeFile,
  stat,
  rm,
} from 'node:fs/promises';
import { resolve, join, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CAP = 25 * 1024 ** 2;
export async function* files(root, prefix = '') {
  for (const entry of (
    await readdir(join(root, prefix), { withFileTypes: true })
  ).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const path = join(prefix, entry.name);
    if (entry.isSymbolicLink())
      throw new Error('Symlinks are not deploy assets');
    if (entry.isDirectory()) yield* files(root, path);
    else if (entry.isFile()) yield path;
  }
}
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const OMIT = 'engines/duckdb/1.33.1-dev57.0/duckdb-eh.wasm';
const PIN = '3abdec74989dcc54d2f2ea5621f611f3c45db1e7dff2f408476014d82beb2029';
export function* inlineScriptBodies(node) {
  if (
    node.tagName === 'script' &&
    !node.attrs.some((attribute) => attribute.name === 'src')
  ) {
    yield node.childNodes.map((child) => child.value ?? '').join('');
  }
  for (const child of node.childNodes ?? []) yield* inlineScriptBodies(child);
}
export async function packageApp(input, output) {
  input = resolve(input);
  output = resolve(output);
  if (
    output === input ||
    output.startsWith(input + sep) ||
    input.startsWith(output + sep)
  )
    throw new Error(
      'Deployment output must be separate from the original build',
    );
  const wasm = await readFile(join(input, OMIT));
  if (wasm.length !== 35913747 || hash(wasm) !== PIN)
    throw new Error('Pinned local DuckDB WASM fixture mismatch');
  await rm(output, { recursive: true, force: true });
  for await (const relative of files(input)) {
    if (relative === OMIT) continue;
    const source = join(input, relative);
    if ((await stat(source)).size >= CAP)
      throw new Error(`Oversized static asset: ${relative}`);
    const target = join(output, 'assets/_querydock', relative);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
    if (relative === 'index.html') {
      await mkdir(join(output, 'assets/sql'), { recursive: true });
      await copyFile(source, join(output, 'assets/sql/index.html'));
    }
  }
  await copyFile(
    new URL('./serve.mjs', import.meta.url),
    join(output, 'serve.mjs'),
  );
  // Angular's production critical-CSS loader is an inline script. Authorize
  // the text parsed by the browser rather than allowing arbitrary inline scripts.
  const html = await readFile(join(input, 'index.html'), 'utf8');
  await writeFile(
    join(output, 'assets/index.html'),
    localizedDocument(html, 'en'),
  );
  for (const locale of ['en', 'ru']) {
    for (const [kind, engine] of [
      ['home', ''],
      ['examples', ''],
      ...['postgres', 'sqlite', 'duckdb'].map((engine) => ['engine', engine]),
    ]) {
      const route =
        kind === 'home'
          ? locale
          : kind === 'examples'
            ? `${locale}/examples`
            : `${locale}/sql/${engine}/run`;
      const directory = join(output, 'assets', route);
      await mkdir(directory, { recursive: true });
      await writeFile(
        join(directory, 'index.html'),
        localizedDocument(html, locale, kind, engine),
      );
    }
  }
  const scriptHashes = [];
  const rememberScripts = (markup) => {
    for (const body of inlineScriptBodies(parse(markup))) {
      const digest = `sha256-${createHash('sha256').update(body).digest('base64')}`;
      if (!scriptHashes.includes(digest)) scriptHashes.push(digest);
    }
  };
  // Home JSON-LD is an inline data block. Authorize its exact bytes so a
  // hash-based script policy cannot hide it from a rendering crawler.
  rememberScripts(html);
  rememberScripts(await readFile(join(output, 'assets/index.html'), 'utf8'));
  rememberScripts(await readFile(join(output, 'assets/ru/index.html'), 'utf8'));
  await writeFile(
    join(output, 'worker.mjs'),
    `import { createHandler } from './serve.mjs';\nexport default createHandler(${JSON.stringify(scriptHashes)});\n`,
  );
  await packageOffline(output, [
    ...(await Array.fromAsync(files(join(output, 'assets')))),
  ]);
  await verifyApp(input, output);
  return { omitted: OMIT, sha256: PIN };
}
export async function verifyApp(input, output) {
  for await (const relative of files(join(output, 'assets')))
    if ((await stat(join(output, 'assets', relative))).size >= CAP)
      throw new Error(`Oversized static asset: ${relative}`);
  for await (const relative of files(input)) {
    const target = join(output, 'assets/_querydock', relative);
    if (relative === OMIT) {
      try {
        await stat(target);
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      throw new Error('Deployment must omit CDN WASM');
    }
    if (
      hash(await readFile(join(input, relative))) !==
      hash(await readFile(target))
    )
      throw new Error(`Static asset mismatch: ${relative}`);
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(
    await packageApp(
      process.argv[2] ?? 'dist/apps/querydock-app/browser',
      process.argv[3] ?? 'dist/apps/querydock-deploy',
    ),
  );
