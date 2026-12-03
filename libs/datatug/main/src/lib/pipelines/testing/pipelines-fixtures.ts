import type {
  PipeContract,
  PipeLibrary,
  Pipeline,
  PipelineDocument,
  RunStatus,
  Validation,
} from '../pipelines.models';

/**
 * Fixtures of the pipelines specs, in the shapes `datatug serve` answers with (recorded from the
 * `customer-emails` pipeline of the datatug-cli tests: query → map → lowercase → mask).
 */
const pipe = (contract: Partial<PipeContract> & Pick<PipeContract, 'ref' | 'id'>): PipeContract => ({
  source: 'std',
  kind: 'pipe',
  inputs: [],
  outputs: [],
  parameters: [],
  supported: true,
  ...contract,
});

const records = (name: string, required = true) => ({
  name,
  kind: 'records',
  required,
});

export const QUERY = pipe({
  ref: 'builtin:datatug/query',
  id: 'datatug/query',
  source: 'builtin',
  kind: 'source',
  title: 'DataTug query',
  outputs: [records('records')],
  parameters: [
    { name: 'query', type: 'string', required: false },
    { name: 'sql', type: 'string', required: false },
    { name: 'tugql', type: 'string', required: false },
    { name: 'environment', type: 'string', required: false },
    { name: 'database', type: 'string', required: false },
    { name: 'limit', type: 'integer', required: false, hasDefault: true, default: 100000, minimum: 1, maximum: 1000000 },
  ],
});

export const DATASET = pipe({
  ref: 'builtin:datatug/dataset',
  id: 'datatug/dataset',
  source: 'builtin',
  kind: 'sink',
  title: 'Dataset',
  inputs: [records('records')],
  parameters: [
    { name: 'name', type: 'string', required: true, pattern: '^[a-z0-9][a-z0-9-]{0,63}$' },
  ],
});

export const MAP = pipe({
  ref: 'std:map',
  id: 'map',
  title: 'Map',
  inputs: [records('in')],
  outputs: [records('out')],
  parameters: [{ name: 'expr', type: 'string', required: true }],
});

export const MERGE = pipe({
  ref: 'std:merge',
  id: 'merge',
  title: 'Merge',
  inputs: [{ ...records('in'), variadic: true }],
  outputs: [records('out')],
});

export const FILTER = pipe({
  ref: 'std:filter',
  id: 'filter',
  title: 'Filter',
  inputs: [records('in')],
  outputs: [records('out'), records('rejected', false)],
  parameters: [{ name: 'expr', type: 'string', required: true }],
});

export const CSV_DECODE = pipe({
  ref: 'std:csv-decode',
  id: 'csv-decode',
  title: 'CSV decode',
  inputs: [{ name: 'in', kind: 'text', required: true }],
  outputs: [records('out')],
});

export const LOWERCASE = pipe({
  ref: '../../pipes/lowercase',
  id: 'lowercase',
  source: 'project',
  title: 'Lowercase',
  description: 'Lower-cases strings.',
  inputs: [{ name: 'text', kind: 'values', required: true }],
  outputs: [{ name: 'text', kind: 'values', required: true }],
});

export const MASK = pipe({
  ref: '../../pipes/mask-email',
  id: 'mask-email',
  source: 'project',
  title: 'Mask email',
  inputs: [{ name: 'email', kind: 'values', required: true }],
  outputs: [
    { name: 'email', kind: 'values', required: true },
    { name: 'rejected', kind: 'records', required: false },
  ],
  parameters: [
    { name: 'character', type: 'string', required: false, hasDefault: true, default: '*', minLength: 1, maxLength: 1 },
    { name: 'preserveFirst', type: 'integer', required: false, hasDefault: true, default: 1, minimum: 0, maximum: 8 },
  ],
});

export const PYTHON = pipe({
  ref: '../../pipes/score',
  id: 'score',
  source: 'project',
  title: 'Score',
  inputs: [records('in')],
  outputs: [records('out')],
  runtime: 'python',
  runnable: false,
  notRunnable: 'this agent runs no python pipes',
  allowWith: '--allow-pipes=python:pipes/score/score.py',
});

export const R_PIPE = pipe({
  ref: '../../pipes/model',
  id: 'model',
  source: 'project',
  title: 'R model',
  inputs: [records('in')],
  outputs: [records('out')],
  supported: false,
  unsupported: 'Rscript is not installed on this host',
});

export const LIBRARY: PipeLibrary = {
  std: [CSV_DECODE, FILTER, MAP, MERGE],
  builtin: [DATASET, QUERY],
  project: [LOWERCASE, MASK, R_PIPE, PYTHON],
  adapters: [],
  features: {},
  registry: 'https://openflange.com/index.json',
};

export const contractsOf =
  (library: PipeLibrary = LIBRARY) =>
  (ref: string): PipeContract | undefined =>
    [...library.std, ...library.builtin, ...library.project].find(
      (candidate) =>
        candidate.ref === ref ||
        (candidate.source === 'project' &&
          ref.replace(/^\.\//, '../../') === candidate.ref),
    );

export const EMAILS: PipelineDocument = {
  nodes: [
    {
      id: 'customers',
      pipe: 'builtin:datatug/query',
      parameters: { limit: 5, query: 'customers/all-customers' },
    },
    {
      id: 'emails',
      pipe: 'std:map',
      inputs: { in: ['customers.outputs.records'] },
      parameters: { expr: 'item["Email"]' },
    },
    {
      id: 'lowercase',
      pipe: './pipes/lowercase',
      inputs: { text: ['emails.outputs.out'] },
    },
    {
      id: 'mask',
      pipe: './pipes/mask-email',
      inputs: { email: ['lowercase.outputs.text'] },
      outputs: { rejected: { discard: true } },
    },
  ],
  outputs: { masked: 'mask.outputs.email' },
};

export const OK: Validation = { ok: true, errors: [], warnings: [] };

/** The findings the agent gives for `mask.inputs.email` reading `lowercase.outputs.txt`. */
export const BROKEN: Validation = {
  ok: false,
  errors: [
    {
      code: 'E_REF',
      severity: 'error',
      message: 'node "lowercase" (pipe lowercase) has no output "txt"',
      node: 'mask',
      port: 'email',
      file: 'pipelines/customer-emails/pipeline.yaml',
      line: 15,
      column: 22,
      path: 'nodes.mask.inputs.email.from',
      hint: 'did you mean `lowercase.outputs.text`?',
    },
    {
      code: 'E_UNCONNECTED',
      severity: 'error',
      message: 'required output `text` of node `lowercase` has no consumer',
      node: 'lowercase',
      port: 'text',
      file: 'pipelines/customer-emails/pipeline.yaml',
      line: 10,
      column: 3,
      path: 'nodes.lowercase',
      hint: 'connect it (`from: lowercase.outputs.text`) or discard it explicitly: `outputs: {text: {discard: true}}`',
    },
  ],
  warnings: [],
};

export function brokenEmails(): PipelineDocument {
  return {
    ...EMAILS,
    nodes: EMAILS.nodes.map((node) =>
      node.id === 'mask'
        ? { ...node, inputs: { email: ['lowercase.outputs.txt'] } }
        : node,
    ),
  };
}

export function pipelineOf(
  document: PipelineDocument = EMAILS,
  extra: Partial<Pipeline> = {},
): Pipeline {
  return {
    id: 'customer-emails',
    yaml: 'spec: openflange.org/pipeline/v0.1\nnodes:\n  customers:\n    pipe: builtin:datatug/query\n',
    document,
    layout: null,
    hash: 'sha256-1',
    validation: OK,
    ...extra,
  };
}

export function runOf(
  state: RunStatus['state'],
  revision: number,
  extra: Partial<RunStatus> = {},
): RunStatus {
  return {
    runId: 'run-1',
    pipelineId: 'customer-emails',
    pipelineHash: 'sha256-1',
    state,
    revision,
    startedAt: '2026-12-03T14:57:35.316Z',
    durationMs: 10,
    partialOutput: false,
    nodes: [
      {
        id: 'customers',
        state: state === 'pending' ? 'pending' : 'completed',
        durationMs: 9,
        recordsIn: 0,
        recordsOut: 5,
        bytesIn: 0,
        bytesOut: 1453,
        inputs: {},
        outputs: {
          records: { state: 'completed', records: 5, bytes: 1453, preview: true },
        },
        logs: 1,
      },
    ],
    inputs: {},
    outputs: {},
    datasets: [],
    previewLimit: 100,
    logs: 1,
    ...extra,
  };
}
