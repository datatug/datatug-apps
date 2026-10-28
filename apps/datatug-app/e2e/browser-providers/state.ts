import { createServer } from 'node:net';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

/** This lane's own app origin. Never the shared local-stack ports. */
export const APP_ORIGIN = `http://127.0.0.1:${process.env['DATATUG_E2E_PORT'] || '19200'}`;

export const runtimeDir = (): string =>
  join(__dirname, '../../../../tmp/browser-providers');

export const statePath = (): string => join(runtimeDir(), 'state.json');

export interface BrowserProviderFixtureState {
  readonly runId: string;
  readonly appOrigin: string;
  readonly couch: {
    readonly container: string;
    readonly adminPassword: string;
    readonly user: string;
    readonly password: string;
    readonly database: string;
    readonly proxyUrl: string;
    readonly directUrl: string;
  };
  readonly postgrest: {
    readonly composeProject: string;
    readonly proxyUrl: string;
    readonly directUrl: string;
    readonly bearer: string;
    readonly expiredBearer: string;
    readonly apiKey: string;
  };
  readonly proxies: readonly { readonly pid: number; readonly log: string }[];
  readonly logs: readonly string[];
}

export function readFixtureState(): BrowserProviderFixtureState {
  return JSON.parse(readFileSync(statePath(), 'utf8')) as BrowserProviderFixtureState;
}

/** Reserves a currently free loopback port; the caller starts the owner immediately. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('No loopback port was assigned.')));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

/** Refuses to use a port another process already owns; never takes it over. */
export function assertFreePort(port: number, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () =>
      reject(new Error(`${what} port ${port} is already in use; this lane never reuses another owner's server.`)),
    );
    server.listen(port, '127.0.0.1', () => server.close(() => resolve()));
  });
}
