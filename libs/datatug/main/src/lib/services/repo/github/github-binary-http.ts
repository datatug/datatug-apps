// One bounded GET of exact bytes from a host a GitHub project is read from: `raw.githubusercontent.com`, the pinned
// jsDelivr mirror, or `api.github.com` (the Contents API, for a signed-in user's private repository). The text reader
// (`github-http.ts`) decodes UTF-8 and caps a project file at `MAX_PROJECT_FILE_BYTES`; a binary asset must not be
// decoded, reserialized or held to that text limit, so it gets its own transport with its own hard ceiling (10 MiB)
// and an explicit streamed byte count. Pure: `fetch`, the timer and the caller's signal are passed in.
//
// Credentials: only `api.github.com` may receive the signed-in user's `Authorization: Bearer` header. The two file
// hosts (`raw.githubusercontent.com`, `cdn.jsdelivr.net`) never do: a token sent there would leak it to infrastructure
// that does not authenticate a user and is not part of GitHub's Contents API contract. Cookies are always omitted and
// redirects are never followed, on every host.

import {
  GITHUB_API_HOST,
  GITHUB_MIRROR_HOST,
  GITHUB_RAW_HOST,
  isAllowedGithubUrl,
} from './github-http';
import { GITHUB_REQUEST_TIMEOUT_MS } from './github-read-limits';
import { usableGithubToken } from './github-user-token';
import type { GithubFetch } from './github-http';
import type { GithubSetTimer } from './github-file-store-api';
import { setGithubTimer } from './github-file-store-api';

/**
 * Every host a binary asset may be read from. `api.github.com` is used only for an authenticated Contents API read
 * (see {@link IGithubBinaryGetOptions.token}); the two file hosts are used for anonymous reads.
 */
const BINARY_HOSTS: ReadonlySet<string> = new Set([
  GITHUB_API_HOST,
  GITHUB_RAW_HOST,
  GITHUB_MIRROR_HOST,
]);

/** Whether `url` is an `https` address, without a user name or password, on one of the allowed binary hosts. */
export function isAllowedGithubBinaryUrl(url: string): boolean {
  if (!isAllowedGithubUrl(url)) {
    return false;
  }
  return BINARY_HOSTS.has(new URL(url).hostname);
}

/** What one bounded binary GET came to. Never throws. */
export type GithubBinaryOutcome =
  | { readonly kind: 'ok'; readonly bytes: Uint8Array }
  /**
   * 401: the host refused the request as unauthorised. On `api.github.com` this means the token was refused; the
   * file hosts are never sent one.
   */
  | { readonly kind: 'unauthorised'; readonly status: 401 }
  /** 403 (a block or a limit). */
  | { readonly kind: 'refused'; readonly status: number }
  /** 429: rate limited. */
  | { readonly kind: 'rate-limited'; readonly status: 429 }
  /** 404, 409 (an empty repository), 410, 422. */
  | { readonly kind: 'missing'; readonly status: number }
  /** A redirect, any other status, or a network failure. */
  | { readonly kind: 'down'; readonly status?: number }
  /** More bytes than the cap: from `Content-Length`, or counted as the body arrived. The transfer is cancelled. */
  | { readonly kind: 'too-large'; readonly limitBytes: number }
  /** A 2xx response with no bytes. Never a successful asset. */
  | { readonly kind: 'empty' }
  /** A malformed response: no body stream, or a `Content-Length` that is not a non-negative integer. */
  | { readonly kind: 'corrupt'; readonly detail: string }
  /** The request deadline passed; the transfer was cancelled. */
  | { readonly kind: 'timeout' }
  /** The caller's signal aborted; the transfer was cancelled. */
  | { readonly kind: 'cancelled' };

export interface IGithubBinaryGetOptions {
  /** The most bytes of body to accept; the transfer is cancelled past it. Must be a positive integer. */
  readonly maxBytes: number;
  readonly timeoutMs?: number;
  /** The caller's cancellation. Never a credential. */
  readonly signal?: AbortSignal;
  /** Starts a timer; injected so a test fires the deadline by hand. */
  readonly setTimer?: GithubSetTimer;
  /**
   * The signed-in user's GitHub token. Sent as `Authorization: Bearer` to `api.github.com` only; ignored on the file
   * hosts, which never authenticate a user token.
   */
  readonly token?: string;
  /** The `Accept` media type. Used on `api.github.com` only (e.g. `application/vnd.github.raw+json`). */
  readonly accept?: string;
}

/**
 * One `GET` of exact bytes, as {@link GithubBinaryOutcome}. Never sends cookies, never follows a redirect, never reads
 * a header as truth about the body: the streamed count is what the cap is enforced on, before a single oversized
 * buffer is kept. The token, when given, goes to `api.github.com` only.
 */
export async function githubGetBinary(
  fetchFn: GithubFetch,
  url: string,
  options: IGithubBinaryGetOptions,
): Promise<GithubBinaryOutcome> {
  if (!isAllowedGithubBinaryUrl(url)) {
    return { kind: 'down' };
  }
  if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes <= 0) {
    return { kind: 'corrupt', detail: 'invalid byte limit' };
  }
  if (options.signal?.aborted) {
    return { kind: 'cancelled' };
  }
  const parsed = new URL(url);
  const api = parsed.hostname === GITHUB_API_HOST;
  // An API read is the authenticated one: without a usable token there is nothing to ask it for.
  const token = api ? usableGithubToken(options.token) : undefined;
  if (api && !token) {
    return { kind: 'down' };
  }
  // No header on the file hosts: a token must never be sent there, and a media type is the API's contract only.
  const headers: Record<string, string> = api
    ? {
        ...(options.accept ? { Accept: options.accept } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      }
    : {};
  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = false;
  const onCallerAbort = (): void => {
    callerAborted = true;
    controller.abort();
  };
  options.signal?.addEventListener('abort', onCallerAbort, { once: true });
  const cancelTimer = (options.setTimer ?? setGithubTimer)(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? GITHUB_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchFn(parsed.href, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
      ...(Object.keys(headers).length ? { headers } : {}),
    });
    if (timedOut) {
      cancelBody(response);
      return { kind: 'timeout' };
    }
    if (callerAborted || options.signal?.aborted) {
      cancelBody(response);
      return { kind: 'cancelled' };
    }
    const { status } = response;
    if (status === 401) {
      cancelBody(response);
      return { kind: 'unauthorised', status };
    }
    if (status === 403) {
      cancelBody(response);
      return { kind: 'refused', status };
    }
    if (status === 429) {
      cancelBody(response);
      return { kind: 'rate-limited', status };
    }
    if (status === 404 || status === 409 || status === 410 || status === 422) {
      cancelBody(response);
      return { kind: 'missing', status };
    }
    if (status < 200 || status >= 300) {
      cancelBody(response);
      return { kind: 'down', status };
    }
    const declared = response.headers.get('content-length');
    if (declared !== null) {
      const text = declared.trim();
      if (!/^\d+$/.test(text)) {
        cancelBody(response);
        return {
          kind: 'corrupt',
          detail: `invalid Content-Length: ${JSON.stringify(declared)}`,
        };
      }
      const encoding =
        response.headers.get('content-encoding')?.trim().toLowerCase() ?? null;
      // Content-Length counts transfer octets, before Fetch removes Content-Encoding. It is a decoded-byte bound only
      // when the headers prove identity. CORS exposes Content-Length by default but may hide Content-Encoding, so an
      // absent encoding on response.type === 'cors' is ambiguous; the streamed count below must decide.
      const lengthCountsDecodedBytes =
        encoding === 'identity' ||
        (encoding === null && response.type !== 'cors');
      if (lengthCountsDecodedBytes && Number(text) > options.maxBytes) {
        cancelBody(response);
        return { kind: 'too-large', limitBytes: options.maxBytes };
      }
    }
    if (!response.body) {
      return { kind: 'corrupt', detail: 'response has no body stream' };
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const read = await readOrAbort(reader, controller.signal);
      if (read === 'aborted') {
        // Do not wait for a stream that may never answer: cancel and report the deadline/cancellation.
        cancelReader(reader);
        return timedOut ? { kind: 'timeout' } : { kind: 'cancelled' };
      }
      if (read.done) {
        break;
      }
      const chunk = read.value;
      if (!chunk || chunk.byteLength === 0) {
        continue;
      }
      total += chunk.byteLength;
      if (total > options.maxBytes) {
        cancelReader(reader);
        return { kind: 'too-large', limitBytes: options.maxBytes };
      }
      chunks.push(chunk);
    }
    if (total === 0) {
      return { kind: 'empty' };
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { kind: 'ok', bytes };
  } catch {
    if (timedOut) {
      return { kind: 'timeout' };
    }
    if (callerAborted || controller.signal.aborted) {
      return { kind: 'cancelled' };
    }
    return { kind: 'down' };
  } finally {
    options.signal?.removeEventListener('abort', onCallerAbort);
    cancelTimer();
  }
}

/**
 * Release a response body we are not going to read. Best-effort and deliberately not awaited: a `cancel()` that never
 * settles (a broken transport, a locked stream) must not hold a read past its deadline. Any rejection is swallowed.
 */
function cancelBody(response: Response): void {
  const body = response.body;
  if (!body) {
    return;
  }
  try {
    void body.cancel().catch(() => undefined);
  } catch {
    // Best effort: a broken body must not turn the status/cap answer into a transport failure.
  }
}

/** Release a reader after the deadline, a cancellation or an overflow, without waiting on a hung `cancel()`. */
function cancelReader(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    void reader.cancel().catch(() => undefined);
  } catch {
    // Best effort: the read has already failed; cleanup must not change that.
  }
}

/**
 * The next stream read, or `'aborted'` as soon as the signal aborts. The pending read is not left as an unhandled
 * rejection when the abort wins (the caller cancels the reader right after).
 */
function readOrAbort(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array> | 'aborted'> {
  if (signal.aborted) {
    return Promise.resolve('aborted');
  }
  let listener: (() => void) | undefined;
  const aborted = new Promise<'aborted'>((resolve) => {
    listener = () => resolve('aborted');
    signal.addEventListener('abort', listener, { once: true });
  });
  const pending = reader.read();
  void pending.catch(() => undefined);
  return Promise.race([pending, aborted]).finally(() => {
    if (listener) {
      signal.removeEventListener('abort', listener);
    }
  });
}
