import type { GithubFetch } from '../services/repo/github/github-http';
import {
  readWalkthroughTrainingDeclarationBytes,
  sha256Bytes,
} from './walkthrough-parity.spec-helper';

export const STORY_ID = 'incident-replay';
export const STORY_REVISION = '1';
export const WALKTHROUGH_ID = 'training-demo';
export const CHAPTER_ID = 'find';
export const COMMIT = 'a'.repeat(40);
export const ORG = 'datatug';
export const REPO = 'datatug-demo-project';
export const FOLDER = 'demo-project-1';
export const PROJECT_URL = `/project/github.com/${ORG}/${REPO}/${FOLDER}?ref=${COMMIT}`;

/** The checked-in, real /2 declaration corpus bytes (not a test-only schema). */
export const DECLARATION_BYTES =
  readWalkthroughTrainingDeclarationBytes(
    'declarations-v2/v2-ordinary-fields.json',
  );
export const DECLARATION_SHA = sha256Bytes(DECLARATION_BYTES);

export const REGISTRY_JSON = JSON.stringify({
  storyId: STORY_ID,
  revision: 1,
  projectUrl: PROJECT_URL,
  walkthroughId: WALKTHROUGH_ID,
  contentPin: { kind: 'git', commit: COMMIT },
  declarationSha256: DECLARATION_SHA,
});

export function storyRegistryBytes(
  overrides: Record<string, unknown> = {},
): Uint8Array {
  const base = JSON.parse(REGISTRY_JSON) as Record<string, unknown>;
  return new TextEncoder().encode(JSON.stringify({ ...base, ...overrides }));
}

export const SEEDED_REGISTRY: readonly Uint8Array[] = Object.freeze([
  storyRegistryBytes(),
]);

export const METADATA_URL = `https://api.github.com/repos/${ORG}/${REPO}`;
export const RAW_URL = `https://raw.githubusercontent.com/${ORG}/${REPO}/${COMMIT}/${FOLDER}/walkthroughs/${WALKTHROUGH_ID}/walkthrough.json`;
export const CANONICAL_CHAPTER_URL = `/project/github.com/${ORG}/${REPO}/${FOLDER}/-/walkthrough/${WALKTHROUGH_ID}/${CHAPTER_ID}?ref=${COMMIT}`;
export const GUIDED_CHAPTER_URL = `${CANONICAL_CHAPTER_URL}&mode=guided`;
export const EXPLORE_CHAPTER_URL = `${CANONICAL_CHAPTER_URL}&mode=explore`;

export function metadataBody(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name: REPO,
    owner: { login: ORG },
    private: false,
    ...overrides,
  };
}

export function metadataResponse(
  overrides: Record<string, unknown> = {},
): Response {
  return new Response(JSON.stringify(metadataBody(overrides)), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

export function declarationResponse(): Response {
  return new Response(DECLARATION_BYTES.slice(), { status: 200 });
}

export interface RecordedRequest {
  readonly url: string;
  readonly init: RequestInit;
}

export interface StoryTransport {
  readonly fetch: GithubFetch;
  readonly requests: RecordedRequest[];
}

type Answer = Response | Promise<Response>;

export interface StoryTransportAnswers {
  readonly metadata?: (url: string, init: RequestInit) => Answer;
  readonly declaration?: (url: string, init: RequestInit) => Answer;
}

/** A real `GithubFetch` that records every request and answers from the test. */
export function storyTransport(
  answers: StoryTransportAnswers = {},
): StoryTransport {
  const requests: RecordedRequest[] = [];
  const fetchFn: GithubFetch = async (url, init) => {
    requests.push({ url, init });
    if (url.startsWith(`https://api.github.com/repos/`)) {
      return answers.metadata ? answers.metadata(url, init) : metadataResponse();
    }
    if (url.startsWith('https://raw.githubusercontent.com/')) {
      return answers.declaration
        ? answers.declaration(url, init)
        : declarationResponse();
    }
    return new Response(null, { status: 404 });
  };
  return { fetch: fetchFn, requests };
}

export function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function headerOf(
  init: RequestInit,
  name: string,
): string | undefined {
  const headers = init.headers;
  if (headers === undefined) return undefined;
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  if (Array.isArray(headers)) {
    const found = headers.find(
      ([key]) => key.toLowerCase() === name.toLowerCase(),
    );
    return found?.[1];
  }
  const found = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === name.toLowerCase(),
  );
  return found?.[1];
}
