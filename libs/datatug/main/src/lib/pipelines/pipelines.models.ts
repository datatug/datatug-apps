/**
 * The HTTP contract of OpenFlange pipelines in `datatug serve` (datatug-cli `docs/pipelines-api.md`,
 * Go types in `pkg/pipelines/contract.go`). Keys this file does not name are ignored by the client.
 */

export type ProblemSeverity = 'error' | 'warning';

/** A finding of the engine: validation, a run error, or `details.problems` of an error envelope. */
export interface Problem {
  readonly code: string;
  readonly severity: ProblemSeverity;
  readonly message: string;
  readonly node?: string;
  readonly port?: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
  /** The place in the document, e.g. `nodes.mask.inputs.email.from`. */
  readonly path?: string;
  readonly hint?: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export type PortKind =
  | 'records'
  | 'values'
  | 'batches'
  | 'windows'
  | 'text'
  | 'binary';

export interface PortContract {
  readonly name: string;
  readonly kind: PortKind | string;
  readonly required: boolean;
  readonly variadic?: boolean;
  readonly description?: string;
  readonly mediaTypes?: readonly string[] | null;
  readonly schema?: unknown;
}

export type ParameterType =
  'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';

export interface ParameterContract {
  readonly name: string;
  readonly type: ParameterType | string;
  readonly required: boolean;
  readonly hasDefault?: boolean;
  readonly default?: unknown;
  readonly description?: string;
  readonly enum?: readonly unknown[] | null;
  readonly minimum?: number | null;
  readonly maximum?: number | null;
  readonly minLength?: number | null;
  readonly maxLength?: number | null;
  readonly pattern?: string;
}

export type PipeSource = 'std' | 'builtin' | 'project';

export interface PipeContract {
  readonly ref: string;
  readonly source: PipeSource | string;
  readonly id: string;
  readonly version?: string;
  readonly title?: string;
  readonly description?: string;
  readonly license?: string;
  readonly keywords?: readonly string[] | null;
  readonly maturity?: string;
  readonly kind: 'source' | 'pipe' | 'sink' | string;
  readonly cardinality?: string;
  readonly deterministic?: boolean;
  readonly inputs: readonly PortContract[];
  readonly outputs: readonly PortContract[];
  readonly parameters: readonly ParameterContract[];
  readonly implementation?: string;
  readonly language?: string;
  readonly location?: string;
  readonly permissions?: unknown;
  readonly supported: boolean;
  /** Why this host cannot run the pipe; set when `supported` is false. */
  readonly unsupported?: string;
  /** What the operator's allow-list names: `python`, `r`, `node`, or the implementation type. */
  readonly runtime?: string;
  /**
   * Whether a run on this host may use the pipe. An agent older than the allow-list does not say: read it with
   * {@link pipeAvailability}.
   */
  readonly runnable?: boolean;
  readonly notRunnable?: string;
  /** The flag of `datatug serve` that would allow it, e.g. `--allow-pipes=python`. */
  readonly allowWith?: string;
  readonly files?: readonly string[] | null;
  readonly documentation?: string;
  readonly problems?: readonly Problem[] | null;
}

export interface AdapterCapability {
  readonly adapter: string;
  readonly type: string;
  readonly language?: string;
  readonly location: string;
  readonly available: boolean;
  readonly detail?: string;
}

/** One entry of the operator's allow-list of pipes that may run with permissions (`--allow-pipes`, settings). */
export interface AllowedPipesEntry {
  /** In the syntax of the flag: `python`, `python:pipes/score`. */
  readonly entry: string;
  /** `--allow-pipes`, or a settings file and line. */
  readonly source: string;
  /** `all` (every served project) or `project` (this project's folder only). */
  readonly scope?: 'all' | 'project' | string;
}

export interface PipeLibrary {
  readonly std: readonly PipeContract[];
  readonly builtin: readonly PipeContract[];
  readonly project: readonly PipeContract[];
  readonly adapters: readonly AdapterCapability[];
  readonly features: Readonly<Record<string, boolean>>;
  readonly registry?: string;
  /** The allow-list in force for this project (empty: no pipe may run with permissions). */
  readonly allowPipes?: readonly AllowedPipesEntry[];
  readonly allowPipesEnforced?: boolean;
}

export interface RegistryPipe {
  readonly id: string;
  readonly title?: string;
  readonly description?: string;
  readonly license?: string;
  readonly keywords: readonly string[];
  readonly languages: readonly string[];
  readonly runtimes: readonly string[];
  readonly latest: string;
  readonly distribution?: string;
  readonly deprecated: boolean;
  readonly score?: number;
}

export interface RegistrySearch {
  readonly registry: string;
  readonly pipes: readonly RegistryPipe[];
  readonly warnings?: readonly string[];
}

export interface ImportResult {
  readonly pipe: PipeContract;
  readonly lockfile: string;
  readonly warnings?: readonly string[];
}

export interface PipelineSummary {
  readonly id: string;
  readonly title?: string;
  readonly description?: string;
  readonly hasManifest: boolean;
  readonly hasLayout: boolean;
  /** `-1` when the file cannot be parsed. */
  readonly nodes: number;
  readonly hash: string;
  /** Work in progress kept with its findings: it cannot be run until a strict save succeeds. */
  readonly draft?: boolean;
}

/** `{"$param": name}` and `{"$env": NAME}` (and `{"$expr": starlark}`) instead of a literal. */
export type ParameterBinding =
  | { readonly $param: string }
  | { readonly $env: string }
  | { readonly $expr: string };

export interface OutputControl {
  readonly discard?: boolean;
  readonly enabled?: boolean;
}

export interface NodeDocument {
  readonly id: string;
  readonly pipe: string;
  /** Port → its sources (`<node>.outputs.<port>` or `inputs.<name>`); more than one only on a variadic port. */
  readonly inputs?: Readonly<Record<string, readonly string[]>>;
  readonly outputs?: Readonly<Record<string, OutputControl>>;
  readonly parameters?: Readonly<Record<string, unknown>>;
  /** References only: the client never holds a secret value. */
  readonly secrets?: Readonly<Record<string, { readonly $secret: string }>>;
  readonly grants?: unknown;
}

export interface PipelineDocument {
  readonly parameters?: Readonly<Record<string, unknown>>;
  readonly nodes: readonly NodeDocument[];
  /** An output of the pipeline → its source. */
  readonly outputs?: Readonly<Record<string, string>>;
}

export type NodeLayout = Readonly<Record<string, number | string | boolean>>;

export interface PipelineLayout {
  readonly nodes?: Readonly<Record<string, NodeLayout>>;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

export interface Validation {
  readonly ok: boolean;
  readonly errors: readonly Problem[];
  readonly warnings: readonly Problem[];
  readonly plan?: unknown;
}

export interface Pipeline {
  readonly id: string;
  readonly yaml: string;
  /** `null` when the YAML cannot be parsed. */
  readonly document: PipelineDocument | null;
  readonly manifest?: string;
  readonly layout: PipelineLayout | null;
  readonly hash: string;
  readonly validation?: Validation;
  readonly draft?: boolean;
}

export interface SavePipelineRequest {
  readonly yaml?: string;
  readonly document?: PipelineDocument;
  readonly manifest?: string;
  readonly layout?: PipelineLayout;
  readonly ifHash?: string;
  /** Keep work in progress, valid or not. Without it a save succeeds only for a valid pipeline. */
  readonly draft?: boolean;
}

export interface ValidateRequest {
  readonly yaml?: string;
  readonly document?: PipelineDocument;
  readonly parameters?: Readonly<Record<string, unknown>>;
}

export type RunState =
  'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface PortStatus {
  readonly state: RunState | string;
  readonly records: number;
  readonly bytes: number;
  readonly preview: boolean;
}

export interface NodeStatus {
  readonly id: string;
  readonly pipe?: string;
  readonly adapter?: string;
  readonly location?: string;
  readonly state: RunState;
  readonly durationMs: number;
  readonly recordsIn: number;
  readonly recordsOut: number;
  readonly bytesIn: number;
  readonly bytesOut: number;
  readonly inputs: Readonly<Record<string, PortStatus>> | null;
  readonly outputs: Readonly<Record<string, PortStatus>> | null;
  readonly error?: Problem;
  readonly logs: number;
}

export interface RunStatus {
  readonly runId: string;
  readonly pipelineId: string;
  readonly pipelineHash: string;
  readonly state: RunState;
  readonly revision: number;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly durationMs: number;
  readonly error?: Problem;
  readonly partialOutput: boolean;
  readonly nodes: readonly NodeStatus[];
  readonly inputs: Readonly<Record<string, PortStatus>> | null;
  readonly outputs: Readonly<Record<string, PortStatus>> | null;
  readonly datasets: readonly string[] | null;
  readonly previewLimit: number;
  readonly logs: number;
}

export interface RunRequest {
  readonly environment: string;
  readonly securityContextId: string;
  readonly parameters?: Readonly<Record<string, unknown>>;
  readonly previewLimit?: number;
}

export interface PreviewColumn {
  readonly name: string;
  readonly type: string;
}

export interface PortPreview {
  readonly runId: string;
  readonly node: string;
  readonly port: string;
  readonly direction: 'inputs' | 'outputs';
  readonly from?: string;
  readonly kind: string;
  readonly mediaType?: string;
  readonly items: readonly unknown[] | null;
  readonly columns: readonly PreviewColumn[] | null;
  readonly limit: number;
  readonly truncated: boolean;
  readonly records: number;
  readonly complete: boolean;
  /** Items withheld because they held a secret of the run. */
  readonly redacted?: number;
}

export interface LogEntry {
  readonly seq: number;
  readonly time: string;
  readonly level: 'info' | 'warn' | 'error' | string;
  readonly node?: string;
  readonly message: string;
}

export interface RunLogs {
  readonly runId: string;
  readonly entries: readonly LogEntry[] | null;
  readonly next: number;
  readonly dropped: boolean;
}

export interface DatasetFreshness {
  readonly ageSeconds?: number;
  readonly stale: boolean;
  readonly reason?: string;
}

export interface DatasetSource {
  readonly node?: string;
  readonly kind?: string;
  readonly queryId?: string;
  readonly environment?: string;
  readonly connection?: string;
}

export interface PipelineDataset {
  readonly name: string;
  readonly pipelineId?: string;
  readonly node?: string;
  readonly runId?: string;
  readonly pipelineHash?: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly rows: number;
  readonly bytes?: number;
  readonly fileBytes?: number;
  readonly columns?: readonly PreviewColumn[] | null;
  readonly sources?: readonly DatasetSource[] | null;
  readonly freshness?: DatasetFreshness;
  readonly table?: string;
  readonly readable?: boolean;
  readonly unreadable?: string;
}

export interface PipelineDatasets {
  readonly available: boolean;
  readonly unavailable?: string;
  readonly datasets: readonly PipelineDataset[] | null;
}

export interface DatasetRows {
  readonly name: string;
  readonly items: readonly unknown[] | null;
  readonly columns: readonly PreviewColumn[] | null;
  readonly limit: number;
  readonly truncated: boolean;
  readonly rows: number;
  readonly freshness?: DatasetFreshness;
}

export const TERMINAL_RUN_STATES: readonly RunState[] = [
  'completed',
  'failed',
  'cancelled',
];

export function isTerminal(state: RunState | undefined): boolean {
  return !!state && TERMINAL_RUN_STATES.includes(state);
}

export function isBinding(value: unknown): value is ParameterBinding {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 1 &&
    (keys[0] === '$param' || keys[0] === '$env' || keys[0] === '$expr')
  );
}

export interface PipeAvailability {
  /** The pipe can be put on the canvas and validates. */
  readonly usable: boolean;
  /** A run on this host may use it. */
  readonly runnable: boolean;
  readonly reason?: string;
  /** The `datatug serve` flag the server suggests, to copy. */
  readonly allowWith?: string;
}

/**
 * The server's `allowWith`, when it is the flag it is meant to be: `--allow-pipes=` and an entry of plain
 * characters. It is offered to copy into a shell, and its path comes from the project, so anything else (quotes,
 * spaces, `;`, `$`, a newline) is not offered.
 */
export function safeAllowFlag(flag: string | undefined): string | undefined {
  return flag && /^--allow-pipes=[A-Za-z0-9._/:,@+-]{1,200}$/.test(flag)
    ? flag
    : undefined;
}

/** What the library says about one pipe on this host, in one place for the palette, the canvas and the inspector. */
export function pipeAvailability(pipe: PipeContract): PipeAvailability {
  if (!pipe.supported)
    return {
      usable: false,
      runnable: false,
      reason: pipe.unsupported || 'This host cannot run this pipe.',
    };
  if (pipe.runnable === false) {
    const allowWith = safeAllowFlag(pipe.allowWith);
    return {
      usable: true,
      runnable: false,
      reason: allowWith
        ? pipe.notRunnable ||
          'The operator of this agent has not allowed this pipe to run.'
        : // No server entry names its runtime (a host pipe that declares a permission): only a run on the
          // command line can grant it.
          `${pipe.notRunnable || 'This agent cannot run this pipe.'} Run it on the command line with \`datatug pipeline run --grant …\`.`,
      ...(allowWith ? { allowWith } : {}),
    };
  }
  return { usable: true, runnable: true };
}
