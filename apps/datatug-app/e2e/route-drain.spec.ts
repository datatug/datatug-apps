import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { drainRoutes } from './helpers/drain-routes';

const barrier = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};

test('teardown drains real context fetches before removing page interception', async ({ browser }) => {
  const gates = [barrier(), barrier()];
  const entered = [barrier(), barrier()];
  const finished = [barrier(), barrier()];
  const errors: unknown[] = [];
  let fulfilled = 0;
  let fallbacks = 0;
  const server = createServer(async (request, response) => {
    const match = /^\/slow\/([01])$/.exec(request.url ?? '');
    if (match) {
      const id = Number(match[1]);
      entered[id].resolve();
      await gates[id].promise;
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      response.end(`real-response:${id}`);
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<!doctype html><title>Route lifecycle regression</title>');
    }
  });
  const context = await browser.newContext();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing owned loopback address');
    const page = await context.newPage();
    await page.route('**/*', async (route) => { fallbacks++; await route.fallback(); });
    await context.route('**/slow/*', async (route) => {
      const id = Number(new URL(route.request().url()).pathname.split('/').pop());
      try {
        const response = await route.fetch();
        expect(await response.text()).toBe(`real-response:${id}`);
        await route.fulfill({ response });
        fulfilled++;
      } catch (error) {
        errors.push(error);
      } finally {
        finished[id].resolve();
      }
    });
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.evaluate(() => {
      // Navigation intentionally cancels browser consumers; the actual upstream
      // route.fetch operations stay pending until their genuine responses arrive.
      for (const id of [0, 1]) void fetch(`/slow/${id}`).catch(() => undefined);
    });
    await Promise.all(entered.map((item) => item.promise));
    const drainStarted = barrier();
    const originalUnroute = context.unrouteAll.bind(context);
    context.unrouteAll = async (options) => {
      drainStarted.resolve();
      return originalUnroute(options);
    };
    let drained = false;
    const drain = drainRoutes(context).then(() => { drained = true; });
    await drainStarted.promise;
    expect(drained).toBe(false);
    expect(fulfilled).toBe(0);
    gates.forEach((item) => item.resolve());
    await drain;
    await Promise.all(finished.map((item) => item.promise));
    expect(errors).toEqual([]);
    expect(fulfilled).toBe(2);
    expect(fallbacks).toBe(3);
  } finally {
    gates.forEach((item) => item.resolve());
    await context.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
