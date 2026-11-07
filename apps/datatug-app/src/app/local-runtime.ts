import localApiRequirement from '../local-api-requirement.json';

/**
 * Local mode: the app is served by `datatug serve --web-ui` from the same origin as the agent (spec: datatug/backstage
 * `local-frontend-distribution`). The CLI injects `<meta name="datatug-runtime" content="{…}">` into index.html; on
 * datatug.app there is no such tag and nothing here changes behaviour. The tag grants nothing: the agent decides every
 * permission per request.
 */
export interface LocalRuntime {
  readonly mode: 'local';
  /** The agent API path on this origin, `/datatug`. */
  readonly agentPath: string;
  /** The agent's local API contract version, `major.minor`. */
  readonly localApi: string;
  readonly cliVersion?: string;
  readonly webUiVersion?: string;
}

/** The range of agent local API versions this build works with; the packager writes the same into manifest.json. */
export const REQUIRED_LOCAL_API: string = localApiRequirement.localApi;

/** Reads and validates the runtime tag; anything malformed is treated as "not local". */
export function readLocalRuntime(
  doc: Pick<Document, 'querySelector'>,
): LocalRuntime | undefined {
  const content = doc
    .querySelector('meta[name="datatug-runtime"]')
    ?.getAttribute('content');
  if (!content) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  if (
    v['mode'] !== 'local' ||
    typeof v['agentPath'] !== 'string' ||
    !/^\/[a-z0-9-]+$/.test(v['agentPath']) ||
    typeof v['localApi'] !== 'string'
  ) {
    return undefined;
  }
  return {
    mode: 'local',
    agentPath: v['agentPath'],
    localApi: v['localApi'],
    cliVersion:
      typeof v['cliVersion'] === 'string' ? v['cliVersion'] : undefined,
    webUiVersion:
      typeof v['webUiVersion'] === 'string' ? v['webUiVersion'] : undefined,
  };
}

let cached: { value: LocalRuntime | undefined } | undefined;

/** The page's local runtime, read once. */
export function localRuntime(): LocalRuntime | undefined {
  cached ??= {
    value:
      typeof document === 'undefined' ? undefined : readLocalRuntime(document),
  };
  return cached.value;
}

/** Test seam. */
export function resetLocalRuntimeForTests(value?: LocalRuntime): void {
  cached = value === undefined ? undefined : { value };
}

/** Whether `origin` is the agent that served this page (local mode only). */
export function isLocalAgentOrigin(origin: string): boolean {
  return localRuntime() !== undefined && origin === location.origin;
}

/** The agent API base of local mode, `<origin>/datatug`, or none. */
export function localAgentBaseUrl(): string | undefined {
  const rt = localRuntime();
  return rt ? location.origin + rt.agentPath : undefined;
}

type ApiVersion = readonly [number, number];

function parseApiVersion(s: string): ApiVersion | undefined {
  const m = /^(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?$/.exec(s);
  return m ? [Number(m[1]), Number(m[2] ?? 0)] : undefined;
}

function cmp(a: ApiVersion, b: ApiVersion): number {
  return a[0] !== b[0] ? Math.sign(a[0] - b[0]) : Math.sign(a[1] - b[1]);
}

/**
 * Whether `version` (major.minor) satisfies `range` (space-separated `>=`, `<=`, `>`, `<`, `=` comparators, all of
 * which must hold) — the same grammar the CLI's pkg/webui reads.
 */
export function apiVersionSatisfies(range: string, version: string): boolean {
  const v = parseApiVersion(version);
  const parts = range.trim().split(/\s+/).filter(Boolean);
  if (!v || parts.length === 0) return false;
  return parts.every((part) => {
    const m = /^(>=|<=|>|<|=)(.+)$/.exec(part);
    const bound = m ? parseApiVersion(m[2]) : undefined;
    if (!m || !bound) return false;
    const d = cmp(v, bound);
    switch (m[1]) {
      case '>=':
        return d >= 0;
      case '<=':
        return d <= 0;
      case '>':
        return d > 0;
      case '<':
        return d < 0;
      default:
        return d === 0;
    }
  });
}

/** Why this build cannot run against the agent that served it, or undefined when it can. */
export function localApiMismatch(
  rt: LocalRuntime | undefined = localRuntime(),
): string | undefined {
  if (!rt || apiVersionSatisfies(REQUIRED_LOCAL_API, rt.localApi))
    return undefined;
  return (
    `This DataTug web UI${rt.webUiVersion ? ' ' + rt.webUiVersion : ''} needs local API ${REQUIRED_LOCAL_API}, ` +
    `but this DataTug CLI${rt.cliVersion ? ' ' + rt.cliVersion : ''} serves ${rt.localApi}. ` +
    'Run `datatug web-ui list` to see installed versions, and install one that matches this CLI.'
  );
}
