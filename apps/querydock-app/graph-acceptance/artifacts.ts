import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { extname, isAbsolute, join, resolve, sep } from 'node:path';
import type { BrowserContext } from '@playwright/test';
import { installFakeGithub } from '@sneat/core/testing/fake-github';

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
const sha256 = (data: Buffer | string) =>
  createHash('sha256').update(data).digest('hex');

async function receiverArtifact(): Promise<{ root: string; policies: string }> {
  const suppliedRoot = process.env['QUERY_GRAPH_RECEIVER_ARTIFACT'];
  const expected = process.env['QUERY_GRAPH_RECEIVER_ARTIFACT_SHA256'];
  if (
    !suppliedRoot ||
    !isAbsolute(suppliedRoot) ||
    !expected ||
    !/^[a-f0-9]{64}$/.test(expected)
  )
    throw new Error(
      'Graph acceptance requires an absolute QUERY_GRAPH_RECEIVER_ARTIFACT and its QUERY_GRAPH_RECEIVER_ARTIFACT_SHA256 tree digest.',
    );
  const root = resolve(suppliedRoot);
  const files: string[] = [];
  async function visit(relative = ''): Promise<void> {
    for (const item of await readdir(join(root ?? '', relative), {
      withFileTypes: true,
    })) {
      const path = relative ? `${relative}/${item.name}` : item.name;
      if (item.isSymbolicLink())
        throw new Error('Receiver artifact symlinks are forbidden.');
      if (item.isDirectory()) await visit(path);
      else if (item.isFile()) files.push(path);
      if (files.length > 10_000)
        throw new Error('Receiver artifact contains too many files.');
    }
  }
  await visit();
  let bytes = 0;
  const digest = createHash('sha256');
  for (const path of files.sort()) {
    const data = await readFile(join(root, path));
    bytes += data.length;
    if (data.length > 25 * 1024 ** 2 || bytes > 256 * 1024 ** 2)
      throw new Error('Receiver artifact exceeds bounded static-asset limits.');
    digest.update(`${path}\0${sha256(data)}\n`);
  }
  if (digest.digest('hex') !== expected)
    throw new Error(
      'Receiver artifact identity does not match its expected tree digest.',
    );
  if (!files.includes('index.html') || !files.includes('_headers'))
    throw new Error(
      'Receiver artifact must contain index.html and its emitted _headers.',
    );
  return { root, policies: await readFile(join(root, '_headers'), 'utf8') };
}

function headersFor(path: string, policies: string): Record<string, string> {
  let match = false;
  const headers: Record<string, string> = {};
  for (const line of policies.split(/\r?\n/)) {
    if (!line || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      match =
        line === path ||
        (line.endsWith('*') && path.startsWith(line.slice(0, -1)));
      continue;
    }
    const header = /^\s+([^:]+):\s*(.*)$/.exec(line);
    if (match && header) headers[header[1].toLowerCase()] = header[2];
  }
  return headers;
}

/** Reuses already owned producer servers; never starts a daemon/build or falls back to production. */
export async function attachGraphCandidates(
  context: BrowserContext,
  dataTug = false,
) {
  const artifact = await receiverArtifact();
  let brokenEmbed = false,
    brokenHits = 0;
  for (const [origin, key] of [
    ['https://querydock.run', 'QUERY_GRAPH_QUERYDOCK_ORIGIN'],
    ['https://datatug.app', 'QUERY_GRAPH_DATATUG_ORIGIN'],
  ] as const) {
    const base = process.env[key];
    if (!base || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]*$/.test(base))
      throw new Error(
        `Graph acceptance requires the owned loopback producer ${key}.`,
      );
    await context.route(`${origin}/**`, async (route) => {
      const url = new URL(route.request().url());
      if (!['GET', 'HEAD'].includes(route.request().method()))
        throw new Error(
          'Candidate graph journeys must not write to a producer.',
        );
      const response = await context.request.get(
        base + url.pathname + url.search,
        { failOnStatusCode: false },
      );
      await route.fulfill({ response, headers: response.headers() });
    });
  }
  await context.route('https://codegrapher.dev/**', async (route) => {
    const url = new URL(route.request().url());
    if (!['GET', 'HEAD'].includes(route.request().method()))
      throw new Error('Graph acceptance must not write to the receiver.');
    if (brokenEmbed && url.pathname.startsWith('/query-graph/embed')) {
      brokenHits++;
      await route.fulfill({
        status: 404,
        body: 'Candidate receiver deliberately unavailable.',
      });
      return;
    }
    const relative = /^\/query-graph\/(?:embed|open)\/?$/.test(url.pathname)
      ? 'index.html'
      : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const path = resolve(artifact.root, relative);
    if (!path.startsWith(artifact.root + sep)) {
      await route.fulfill({ status: 403 });
      return;
    }
    try {
      await route.fulfill({
        status: 200,
        body: await readFile(path),
        headers: {
          'content-type': mime[extname(path)] ?? 'application/octet-stream',
          ...headersFor(url.pathname, artifact.policies),
        },
      });
    } catch {
      await route.fulfill({
        status: 404,
        body: 'Missing candidate receiver asset.',
      });
    }
  });
  if (dataTug) {
    const repository = process.env['DATATUG_E2E_GITHUB_FAKE'];
    if (!repository || !isAbsolute(repository))
      throw new Error(
        'DataTug graph acceptance requires its existing pinned DATATUG_E2E_GITHUB_FAKE checkout.',
      );
    await installFakeGithub(context, [
      { fullName: 'datatug/datatug-demo-project', dir: repository },
    ]);
  }
  await context.addInitScript(() => {
    const observation = {
      graphTexts: [] as string[],
      engineRequests: 0,
      terminatedWorkers: 0,
      dropLifecycle: false,
      workers: [] as { id: number; url: string; terminated: boolean }[],
    };
    Object.assign(window, { __queryGraphObservation: observation });
    const workerIds = new WeakMap<
      Worker,
      { id: number; url: string; terminated: boolean }
    >();
    const NativeWorker = Worker;
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args, newTarget) {
        const worker = Reflect.construct(target, args, newTarget) as Worker;
        if (args[1]?.name === 'query-relationship-analysis') {
          if (observation.workers.length >= 32)
            throw new Error('Graph worker witness bound exceeded');
          const record = {
            id: observation.workers.length + 1,
            url: new URL(String(args[0]), document.baseURI).href,
            terminated: false,
          };
          workerIds.set(worker, record);
          observation.workers.push(record);
        }
        return worker;
      },
    });
    const post = MessagePort.prototype.postMessage;
    Object.defineProperty(MessagePort.prototype, 'postMessage', {
      configurable: true,
      value: function (this: MessagePort, value: unknown, ...args: unknown[]) {
        const message = value as { type?: string; graphText?: string } | null;
        if (
          message?.type === 'codegrapher-query-graph' &&
          typeof message.graphText === 'string'
        )
          observation.graphTexts.push(message.graphText);
        if (
          observation.dropLifecycle &&
          (message?.type === 'codegrapher-query-heartbeat' ||
            message?.type === 'codegrapher-query-revoke')
        )
          return;
        return Reflect.apply(post, this, [value, ...args]);
      },
    });
    const workerPost = Worker.prototype.postMessage;
    Object.defineProperty(Worker.prototype, 'postMessage', {
      configurable: true,
      value: function (this: Worker, value: unknown, ...args: unknown[]) {
        const message = value as {
          type?: string;
          sql?: unknown;
          snapshot?: unknown;
        } | null;
        if (
          message &&
          (message.type === 'run' ||
            typeof message.sql === 'string' ||
            message.snapshot !== undefined)
        )
          observation.engineRequests++;
        return Reflect.apply(workerPost, this, [value, ...args]);
      },
    });
    const terminate = Worker.prototype.terminate;
    Object.defineProperty(Worker.prototype, 'terminate', {
      configurable: true,
      value: function (this: Worker) {
        observation.terminatedWorkers++;
        const result = Reflect.apply(terminate, this, []);
        const record = workerIds.get(this);
        if (record) record.terminated = true;
        return result;
      },
    });
  });
  return {
    breakEmbed: (value: boolean) => {
      brokenEmbed = value;
    },
    brokenHits: () => brokenHits,
  };
}
