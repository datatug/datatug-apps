/** Manifest-only first-party reconstruction. No origin fetch, tee, or whole-file buffers. */
/** @typedef {{path:string,length:number,sha256:string}} Chunk */
/** @typedef {{url:string,length:number,sha256:string,chunks:Chunk[]}} Asset */
/** @typedef {{version:number,assets:Asset[]}} Manifest */
const HEX = /^[a-f0-9]{64}$/;
/** @param {Manifest} manifest */
export function validateManifest(manifest) {
  if (
    manifest?.version !== 1 ||
    !Array.isArray(manifest.assets) ||
    manifest.assets.length > 16
  )
    throw new Error('Invalid asset manifest');
  const seen = new Set();
  for (const asset of manifest.assets) {
    if (
      !/^\/_querydock\/[a-zA-Z0-9/_\-.]+$/.test(asset.url) ||
      asset.url.includes('..') ||
      seen.has(asset.url) ||
      !HEX.test(asset.sha256) ||
      !Number.isSafeInteger(asset.length) ||
      asset.length <= 0 ||
      asset.length > 1024 ** 3 ||
      !Array.isArray(asset.chunks) ||
      !asset.chunks.length ||
      asset.chunks.length > 128 ||
      asset.chunks.reduce((n, chunk) => n + chunk.length, 0) !== asset.length
    )
      throw new Error('Invalid asset entry');
    seen.add(asset.url);
    for (const chunk of asset.chunks)
      if (
        !HEX.test(chunk.sha256) ||
        chunk.path !== `/_querydock/_chunks/${chunk.sha256}.bin` ||
        !Number.isSafeInteger(chunk.length) ||
        chunk.length <= 0 ||
        chunk.length > 8 * 1024 ** 2
      )
        throw new Error('Invalid asset chunk');
  }
  return manifest;
}
/** @param {ArrayBuffer} buffer */
const hex = (buffer) =>
  [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
function digest() {
  const stream = new crypto.DigestStream('SHA-256');
  // Observe rejection immediately, including cancellation before digest is awaited.
  void stream.digest.catch(() => undefined);
  return { stream, writer: stream.getWriter() };
}
/**
 * @param {Asset} asset
 * @param {Env} env
 * @param {WritableStreamDefaultWriter<ArrayBuffer | ArrayBufferView>} output
 * @param {AbortSignal} signal
 */
async function reconstruct(asset, env, output, signal) {
  const all = digest();
  /** @type {ReadableStreamDefaultReader<Uint8Array> | undefined} */
  let reader;
  /** @type {ReturnType<typeof digest> | undefined} */
  let part;
  /** @type {Uint8Array | undefined} */
  let tail;
  const abort = () => {
    void reader?.cancel('Request cancelled').catch(() => undefined);
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    for (const chunk of asset.chunks) {
      if (signal.aborted) throw new Error('Request cancelled');
      // Never forward client Range/conditional headers to individual chunks.
      const response = await env.ASSETS.fetch(
        new Request(`https://assets.invalid${chunk.path}`),
      );
      if (
        response.status !== 200 ||
        !response.body ||
        (response.headers.has('Content-Encoding') &&
          response.headers.get('Content-Encoding') !== 'identity') ||
        (response.headers.has('Content-Length') &&
          Number(response.headers.get('Content-Length')) !== chunk.length)
      ) {
        await response.body?.cancel();
        throw new Error('Asset chunk unavailable');
      }
      reader = response.body.getReader();
      part = digest();
      let length = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (signal.aborted) throw new Error('Request cancelled');
        if (done) break;
        length += value.byteLength;
        if (length > chunk.length) throw new Error('Asset chunk too long');
        // Each write is bounded and awaited: downstream controls upstream reads.
        for (let offset = 0; offset < value.byteLength; offset += 65536) {
          const bytes = value.subarray(offset, offset + 65536);
          await part.writer.write(bytes);
          await all.writer.write(bytes);
          if (tail) await output.write(tail);
          if (bytes.length > 1) await output.write(bytes.subarray(0, -1));
          tail = bytes.slice(-1); // Copy one byte; do not retain an input buffer.
        }
      }
      reader.releaseLock();
      reader = undefined;
      await part.writer.close();
      if (
        length !== chunk.length ||
        hex(await part.stream.digest) !== chunk.sha256
      )
        throw new Error('Asset chunk integrity failure');
      part = undefined;
    }
    await all.writer.close();
    if (hex(await all.stream.digest) !== asset.sha256)
      throw new Error('Asset integrity failure');
    if (signal.aborted) throw new Error('Request cancelled');
    if (!tail) throw new Error('Empty asset');
    await output.write(tail);
    await output.close();
  } catch (error) {
    await reader?.cancel(error).catch(() => undefined);
    await part?.writer.abort(error).catch(() => undefined);
    await all.writer.abort(error).catch(() => undefined);
    await output.abort(error).catch(() => undefined);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
/** @param {Manifest} value @returns {ExportedHandler<Env>} */
export function createHandler(value) {
  const manifest = validateManifest(value);
  const assets = new Map(manifest.assets.map((asset) => [asset.url, asset]));
  return {
    async fetch(request, env, ctx) {
      if (!['GET', 'HEAD'].includes(request.method))
        return new Response(null, {
          status: 405,
          headers: { Allow: 'GET, HEAD' },
        });
      const url = new URL(request.url);
      if (url.pathname.startsWith('/_querydock/_chunks/'))
        return new Response(null, { status: 404 });
      const asset = assets.get(url.pathname);
      if (asset) {
        const etag = `"sha256-${asset.sha256}"`;
        const headers = new Headers({
          'Content-Type': asset.url.endsWith('.wasm')
            ? 'application/wasm'
            : 'application/octet-stream',
          'Content-Length': String(asset.length),
          ETag: etag,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        });
        /** @param {string} name @param {boolean} weak */
        const matches = (name, weak) =>
          request.headers
            .get(name)
            ?.split(',')
            .some((tag) => {
              tag = tag.trim();
              return (
                tag === '*' || (weak ? tag.replace(/^W\//, '') : tag) === etag
              );
            });
        if (request.headers.has('If-Match') && !matches('If-Match', false))
          return new Response(null, { status: 412, headers: { ETag: etag } });
        if (matches('If-None-Match', true)) {
          headers.delete('Content-Length');
          return new Response(null, { status: 304, headers });
        }
        if (request.method === 'HEAD') return new Response(null, { headers });
        const stream = new FixedLengthStream(asset.length);
        const writer = stream.writable.getWriter();
        ctx.waitUntil(reconstruct(asset, env, writer, request.signal));
        return new Response(stream.readable, { headers });
      }
      // App-only SPA routes; missing engine assets must never become HTML.
      if (
        url.pathname === '/sql' ||
        url.pathname === '/sql/' ||
        (url.pathname.startsWith('/sql/') &&
          !(url.pathname.split('/').at(-1) ?? '').includes('.'))
      ) {
        url.pathname = '/sql/index.html';
        return env.ASSETS.fetch(new Request(url, request));
      }
      if (!url.pathname.startsWith('/_querydock/'))
        return new Response(null, { status: 404 });
      return env.ASSETS.fetch(request);
    },
  };
}
