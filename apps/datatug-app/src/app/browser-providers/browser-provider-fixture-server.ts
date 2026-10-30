import { createServer, type IncomingHttpHeaders } from 'node:http';

export interface FixtureRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

export interface FixtureResponse {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

const CORS_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers':
    'authorization, apikey, content-type, accept, accept-profile, content-profile',
  'access-control-expose-headers': 'content-type',
});

export type FixtureHandler = (
  request: FixtureRequest,
) => FixtureResponse | undefined;


export interface FixtureServer {
  readonly origin: string;
  readonly requests: readonly FixtureRequest[];
  close(): Promise<void>;
}

/**
 * A real loopback HTTP fixture for adapter/factory unit contracts. It records
 * every request so a test can prove which headers and provider endpoints the
 * merged adapter sent; it is deliberately not a browser proof.
 */
export async function startFixtureServer(
  handler: FixtureHandler,
  pathPrefix = '',
): Promise<FixtureServer> {
  const requests: FixtureRequest[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const recorded: FixtureRequest = {
      method: request.method ?? 'GET',
      path: request.url ?? '/',
      headers: request.headers,
      body: Buffer.concat(chunks).toString('utf8'),
    };
    requests.push(recorded);
    if (recorded.method === 'OPTIONS') {
      response.writeHead(204, CORS_HEADERS);
      response.end();
      return;
    }
    const path = recorded.path;
    if (pathPrefix && !path.startsWith(pathPrefix)) {
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'outside fixture prefix' }));
      return;
    }
    const result = handler(recorded) ?? { status: 404, body: { error: 'not found' } };
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...CORS_HEADERS,
      ...result.headers,
    };
    response.writeHead(result.status ?? 200, headers);
    response.end(
      typeof result.body === 'string'
        ? result.body
        : result.body === undefined
          ? ''
          : JSON.stringify(result.body),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('The loopback fixture server did not bind a TCP port.');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

export function base64Url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}
