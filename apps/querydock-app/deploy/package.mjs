import { createHash } from 'node:crypto';
import {
  open,
  mkdir,
  readdir,
  copyFile,
  readFile,
  writeFile,
  stat,
  rm,
} from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from './serve.mjs';
export const CAP = 25 * 1024 ** 2;
export const CHUNK = 8 * 1024 ** 2;
const sourceDir = dirname(fileURLToPath(import.meta.url));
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
async function hashFile(path, hash = createHash('sha256')) {
  const handle = await open(path);
  try {
    for await (const bytes of handle.createReadStream()) hash.update(bytes);
  } finally {
    await handle.close();
  }
  return hash;
}
export async function packageApp(input, output) {
  input = resolve(input);
  output = resolve(output);
  if (
    input === output ||
    output.startsWith(input + '/') ||
    input.startsWith(output + '/')
  )
    throw new Error('Deploy directory must be separate');
  await rm(output, { recursive: true, force: true });
  await mkdir(join(output, 'assets/_querydock/_chunks'), { recursive: true });
  const manifest = { version: 1, assets: [] };
  for await (const relative of files(input)) {
    const src = join(input, relative),
      length = (await stat(src)).size;
    const url = '/_querydock/' + relative.split('\\').join('/');
    if (length < CAP) {
      const dest = join(
        output,
        'assets',
        relative === 'index.html' ? 'sql/index.html' : url,
      );
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(src, dest);
      continue;
    }
    const asset = { url, length, sha256: '', chunks: [] },
      full = createHash('sha256');
    const handle = await open(src);
    try {
      for (let offset = 0; offset < length; offset += CHUNK) {
        const bytes = Buffer.alloc(Math.min(CHUNK, length - offset));
        let read = 0;
        while (read < bytes.length) {
          const next = await handle.read(
            bytes,
            read,
            bytes.length - read,
            offset + read,
          );
          if (!next.bytesRead)
            throw new Error('Source changed during packaging');
          read += next.bytesRead;
        }
        full.update(bytes);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const path = `/_querydock/_chunks/${sha256}.bin`;
        await writeFile(join(output, 'assets', path), bytes);
        asset.chunks.push({ path, length: bytes.length, sha256 });
      }
    } finally {
      await handle.close();
    }
    asset.sha256 = full.digest('hex');
    manifest.assets.push(asset);
  }
  validateManifest(manifest);
  const json = JSON.stringify(manifest, null, 2) + '\n';
  if (Buffer.byteLength(json) > 128 * 1024)
    throw new Error('Manifest too large');
  await writeFile(join(output, 'manifest.json'), json);
  await copyFile(join(sourceDir, 'serve.mjs'), join(output, 'serve.mjs'));
  await writeFile(
    join(output, 'worker.mjs'),
    `import { createHandler } from './serve.mjs';\nexport default createHandler(${json.trim()});\n`,
  );
  await verifyApp(input, output);
  return manifest;
}
export async function verifyApp(input, output) {
  const manifest = validateManifest(
    JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8')),
  );
  const entries = new Map(manifest.assets.map((a) => [a.url, a]));
  for await (const path of files(output))
    if ((await stat(join(output, path))).size >= CAP)
      throw new Error(`Oversized deploy file: ${path}`);
  for await (const relative of files(input)) {
    const src = join(input, relative),
      url = '/_querydock/' + relative.split('\\').join('/');
    const asset = entries.get(url),
      expected = (await hashFile(src)).digest('hex');
    if (!asset) {
      const dest = join(
        output,
        'assets',
        relative === 'index.html' ? 'sql/index.html' : url,
      );
      if ((await hashFile(dest)).digest('hex') !== expected)
        throw new Error('Copy mismatch');
    } else {
      const full = createHash('sha256');
      let length = 0;
      for (const chunk of asset.chunks) {
        const path = join(output, 'assets', chunk.path);
        if (
          (await stat(path)).size !== chunk.length ||
          (await hashFile(path)).digest('hex') !== chunk.sha256
        )
          throw new Error('Chunk mismatch');
        length += chunk.length;
        await hashFile(path, full);
      }
      if (
        length !== asset.length ||
        asset.sha256 !== expected ||
        full.digest('hex') !== expected
      )
        throw new Error('Reconstruction mismatch');
    }
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const manifest = await packageApp(
    process.argv[2] ?? 'dist/apps/querydock-app/browser',
    process.argv[3] ?? 'dist/apps/querydock-deploy',
  );
  console.log(JSON.stringify(manifest, null, 2));
}
