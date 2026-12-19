import type {
  NodeDocument,
  OutputControl,
  PipeContract,
  PipelineDocument,
  PortContract,
} from '../pipelines.models';

/**
 * The pure graph model of the designer: a pipeline document is the single source of truth, edges are derived
 * from the consumer-side `from:` mappings, and every edit is a function from one document to the next.
 * Nothing here touches Angular, the DOM or the network.
 */

/** Looks up the contract of a pipe reference (`std:filter`, `../../pipes/mask-email`, `./pipes/mask-email`). */
export type ContractLookup = (ref: string) => PipeContract | undefined;

export const EMPTY_DOCUMENT: PipelineDocument = { nodes: [] };

export const NODE_ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;
export const RESERVED_NODE_IDS: readonly string[] = [
  'inputs',
  'outputs',
  'params',
  'env',
  'std',
  'builtin',
];

export interface PortRef {
  readonly node: string;
  readonly port: string;
}

/** One `from:` mapping. `fromNode` is `''` for an external input; `toNode` is `''` for an output of the pipeline. */
export interface GraphEdge {
  readonly id: string;
  readonly source: string;
  readonly fromNode: string;
  readonly fromPort: string;
  readonly toNode: string;
  readonly toPort: string;
}

export interface ParsedSource {
  readonly external: boolean;
  readonly node: string;
  readonly port: string;
}

export function sourceOf(node: string, port: string): string {
  return `${node}.outputs.${port}`;
}

/** Parses `<node>.outputs.<port>` or `inputs.<name>`; `undefined` for anything else. */
export function parseSource(source: string): ParsedSource | undefined {
  const parts = source.split('.');
  if (parts.length === 2 && parts[0] === 'inputs' && parts[1])
    return { external: true, node: '', port: parts[1] };
  if (parts.length === 3 && parts[1] === 'outputs' && parts[0] && parts[2])
    return { external: false, node: parts[0], port: parts[2] };
  return undefined;
}

export function edgeId(source: string, toNode: string, toPort: string): string {
  return `${source}->${toNode || '$out'}.${toPort}`;
}

/** Every mapping of the document, in file order; a source that cannot be parsed is still an edge (it is a problem). */
export function edgesOf(document: PipelineDocument): GraphEdge[] {
  const edges: GraphEdge[] = [];
  const add = (source: string, toNode: string, toPort: string) => {
    const parsed = parseSource(source);
    edges.push({
      id: edgeId(source, toNode, toPort),
      source,
      fromNode: parsed && !parsed.external ? parsed.node : '',
      fromPort: parsed ? parsed.port : source,
      toNode,
      toPort,
    });
  };
  for (const node of document.nodes)
    for (const [port, sources] of Object.entries(node.inputs ?? {}))
      for (const source of sources) add(source, node.id, port);
  for (const [name, source] of Object.entries(document.outputs ?? {}))
    add(source, '', name);
  return edges;
}

export function findNode(
  document: PipelineDocument,
  id: string,
): NodeDocument | undefined {
  return document.nodes.find((node) => node.id === id);
}

/** External inputs are inferred: every `inputs.<name>` a node reads. */
export function externalInputs(document: PipelineDocument): string[] {
  const names = new Set<string>();
  for (const edge of edgesOf(document)) {
    const parsed = parseSource(edge.source);
    if (parsed?.external) names.add(parsed.port);
  }
  return [...names].sort();
}

/** The last path segment of a reference, as a node id: `builtin:datatug/query` → `query`. */
export function nodeIdBase(ref: string): string {
  const tail = ref.split(/[:/]/).filter(Boolean).pop() ?? 'node';
  const slug = tail
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+$/, '')
    .slice(0, 48);
  const base = slug || 'node';
  return RESERVED_NODE_IDS.includes(base) ? `${base}-node` : base;
}

export function uniqueNodeId(document: PipelineDocument, base: string): string {
  const taken = new Set(document.nodes.map((node) => node.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, 60)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Why an id cannot name a node, or `''`. */
export function nodeIdError(
  document: PipelineDocument,
  id: string,
  current?: string,
): string {
  if (!NODE_ID_PATTERN.test(id))
    return 'Use a lowercase letter first, then lowercase letters, digits, "-" or "_" (at most 64).';
  if (RESERVED_NODE_IDS.includes(id)) return `"${id}" is a reserved word.`;
  if (id !== current && document.nodes.some((node) => node.id === id))
    return `Another node is already named "${id}".`;
  return '';
}

// ---------------------------------------------------------------- connection rules

const JSON_ITEM_KINDS = ['records', 'values'];

/** What to insert between two kinds that do not connect (openflange-go `pipeline/compat.go`). */
const KIND_HINTS: Readonly<Record<string, string>> = {
  'text>records':
    'Insert std:json-parse (text → records) or std:csv-decode between them.',
  'text>values': 'Insert std:json-parse (text → values) between them.',
  'records>text':
    'Insert std:json-format or std:csv-encode (records → text) between them.',
  'values>text': 'Insert std:json-format (values → text) between them.',
  'batches>records':
    'Insert std:arrow-to-ndjson between them (an explicit conversion).',
  'records>batches':
    'Insert std:ndjson-to-arrow between them (an explicit conversion).',
  'records>windows': 'Insert std:window to group records into windows.',
  'values>windows': 'Insert std:window to group items into windows.',
  'windows>records':
    'A windows stream needs a consumer with an input of kind windows.',
};

export function kindsCompatible(producer: string, consumer: string): boolean {
  return (
    producer === consumer ||
    (JSON_ITEM_KINDS.includes(producer) && JSON_ITEM_KINDS.includes(consumer))
  );
}

/** The sentence shown when two kinds do not connect. */
export function kindMismatchReason(producer: string, consumer: string): string {
  const hint = KIND_HINTS[`${producer}>${consumer}`];
  return (
    `The output emits ${producer} but the input expects ${consumer}.` +
    (hint ? ` ${hint}` : '')
  );
}

export type ConnectionCheck =
  | {
      readonly ok: true;
      /** The source this connection takes the place of (a non-variadic input has one producer). */
      readonly replaces?: string;
      readonly variadic: boolean;
    }
  | { readonly ok: false; readonly reason: string };

function port(
  ports: readonly PortContract[] | undefined,
  name: string,
): PortContract | undefined {
  return ports?.find((candidate) => candidate.name === name);
}

/** True when `to` already feeds `from`, directly or through other nodes. */
export function wouldCycle(
  document: PipelineDocument,
  from: string,
  to: string,
): boolean {
  if (from === to) return true;
  const consumers = new Map<string, string[]>();
  for (const edge of edgesOf(document)) {
    if (!edge.fromNode || !edge.toNode) continue;
    const list = consumers.get(edge.fromNode) ?? [];
    list.push(edge.toNode);
    consumers.set(edge.fromNode, list);
  }
  const seen = new Set<string>();
  const stack = [to];
  while (stack.length) {
    const current = stack.pop() as string;
    if (current === from) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(consumers.get(current) ?? []));
  }
  return false;
}

/**
 * May the output `from` feed the input `to`? Mirrors the checks the engine makes for kinds and cycles, so the
 * canvas can refuse a connection with an explanation before the server is asked. Schema and media-type findings
 * stay with the server's validation.
 */
export function checkConnection(
  document: PipelineDocument,
  contracts: ContractLookup,
  from: PortRef,
  to: PortRef,
): ConnectionCheck {
  const producer = findNode(document, from.node);
  const consumer = findNode(document, to.node);
  if (!producer || !consumer)
    return { ok: false, reason: 'That node is no longer in the pipeline.' };
  if (from.node === to.node)
    return {
      ok: false,
      reason: 'A node cannot read its own output.',
    };
  const output = port(contracts(producer.pipe)?.outputs, from.port);
  const input = port(contracts(consumer.pipe)?.inputs, to.port);
  // An unknown pipe has no contract to check against: let the server decide.
  if (output && input && !kindsCompatible(output.kind, input.kind))
    return { ok: false, reason: kindMismatchReason(output.kind, input.kind) };
  if (wouldCycle(document, from.node, to.node))
    return {
      ok: false,
      reason: `This would make a cycle: ${to.node} already feeds ${from.node}.`,
    };
  const source = sourceOf(from.node, from.port);
  const existing = consumer.inputs?.[to.port] ?? [];
  if (existing.includes(source))
    return { ok: false, reason: 'These ports are already connected.' };
  const variadic = !!input?.variadic;
  return {
    ok: true,
    variadic,
    ...(!variadic && existing.length ? { replaces: existing[0] } : {}),
  };
}

// ---------------------------------------------------------------- edits

function withNode(
  document: PipelineDocument,
  id: string,
  change: (node: NodeDocument) => NodeDocument,
): PipelineDocument {
  let changed = false;
  const nodes = document.nodes.map((node) => {
    if (node.id !== id) return node;
    const next = change(node);
    if (next !== node) changed = true;
    return next;
  });
  return changed ? { ...document, nodes } : document;
}

function without<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): Record<string, T> | undefined {
  if (!record || !(key in record)) return record ? { ...record } : undefined;
  const rest = { ...record };
  delete rest[key];
  return Object.keys(rest).length ? rest : undefined;
}

/** Drops keys whose value is `undefined`, so a document never carries an empty section. */
function compact<T extends object>(value: T): T {
  const result = {} as Record<string, unknown>;
  for (const [key, item] of Object.entries(value))
    if (item !== undefined) result[key] = item;
  return result as T;
}

export interface AddedNode {
  readonly document: PipelineDocument;
  readonly id: string;
}

/** Appends a node for `contract`; parameters start unset, so the pipe's own defaults apply. */
export function addNode(
  document: PipelineDocument,
  contract: Pick<PipeContract, 'ref'>,
  id?: string,
): AddedNode {
  const nodeId = uniqueNodeId(document, id ?? nodeIdBase(contract.ref));
  return {
    id: nodeId,
    document: {
      ...document,
      nodes: [...document.nodes, { id: nodeId, pipe: contract.ref }],
    },
  };
}

function dropSources(
  inputs: NodeDocument['inputs'],
  drop: (source: string) => boolean,
): NodeDocument['inputs'] {
  if (!inputs) return inputs;
  const next: Record<string, readonly string[]> = {};
  let changed = false;
  for (const [name, sources] of Object.entries(inputs)) {
    const kept = sources.filter((source) => !drop(source));
    if (kept.length !== sources.length) changed = true;
    if (kept.length) next[name] = kept;
  }
  if (!changed) return inputs;
  return Object.keys(next).length ? next : undefined;
}

/** Removes nodes and every mapping that read from them. */
export function removeNodes(
  document: PipelineDocument,
  ids: readonly string[],
): PipelineDocument {
  const gone = new Set(ids);
  if (!document.nodes.some((node) => gone.has(node.id))) return document;
  const reads = (source: string) => {
    const parsed = parseSource(source);
    return !!parsed && !parsed.external && gone.has(parsed.node);
  };
  const nodes = document.nodes
    .filter((node) => !gone.has(node.id))
    .map((node) => {
      const inputs = dropSources(node.inputs, reads);
      return inputs === node.inputs ? node : compact({ ...node, inputs });
    });
  const outputs = Object.fromEntries(
    Object.entries(document.outputs ?? {}).filter(
      ([, source]) => !reads(source),
    ),
  );
  return compact({
    ...document,
    nodes,
    outputs: Object.keys(outputs).length ? outputs : undefined,
  });
}

/**
 * Connects an output to an input. A non-variadic input keeps one producer (the new one); a variadic input gains
 * one. The caller is expected to have asked {@link checkConnection} first.
 */
export function connect(
  document: PipelineDocument,
  from: PortRef,
  to: PortRef,
  variadic = false,
): PipelineDocument {
  const source = sourceOf(from.node, from.port);
  return withNode(document, to.node, (node) => {
    const existing = node.inputs?.[to.port] ?? [];
    if (existing.includes(source)) return node;
    return {
      ...node,
      inputs: {
        ...node.inputs,
        [to.port]: variadic ? [...existing, source] : [source],
      },
    };
  });
}

/** Sets the sources of an input as written (used by one-click fixes); an empty list removes the mapping. */
export function setInputSources(
  document: PipelineDocument,
  to: PortRef,
  sources: readonly string[],
): PipelineDocument {
  return withNode(document, to.node, (node) => {
    const inputs = sources.length
      ? { ...node.inputs, [to.port]: [...sources] }
      : without(node.inputs, to.port);
    return compact({ ...node, inputs });
  });
}

export function disconnect(
  document: PipelineDocument,
  edge: Pick<GraphEdge, 'source' | 'toNode' | 'toPort'>,
): PipelineDocument {
  if (!edge.toNode) return setPipelineOutput(document, edge.toPort, undefined);
  return withNode(document, edge.toNode, (node) => {
    const existing = node.inputs?.[edge.toPort];
    if (!existing?.includes(edge.source)) return node;
    const kept = existing.filter((source) => source !== edge.source);
    const inputs = kept.length
      ? { ...node.inputs, [edge.toPort]: kept }
      : without(node.inputs, edge.toPort);
    return compact({ ...node, inputs });
  });
}

/** Sets a parameter of a node; `undefined` removes it, so the pipe's default applies again. */
export function setParameter(
  document: PipelineDocument,
  nodeId: string,
  name: string,
  value: unknown,
): PipelineDocument {
  return withNode(document, nodeId, (node) => {
    const parameters =
      value === undefined
        ? without(node.parameters, name)
        : { ...node.parameters, [name]: value };
    return compact({ ...node, parameters });
  });
}

/** Sets the consumer-side control of an output (`discard`, `enabled: false`); `undefined` removes it. */
export function setOutputControl(
  document: PipelineDocument,
  nodeId: string,
  portName: string,
  control: OutputControl | undefined,
): PipelineDocument {
  return withNode(document, nodeId, (node) => {
    const outputs = control
      ? { ...node.outputs, [portName]: control }
      : without(node.outputs, portName);
    return compact({ ...node, outputs });
  });
}

/** Renames a node and every mapping that reads from it. */
export function renameNode(
  document: PipelineDocument,
  from: string,
  to: string,
): PipelineDocument {
  if (from === to || !findNode(document, from)) return document;
  const rewrite = (source: string) => {
    const parsed = parseSource(source);
    return parsed && !parsed.external && parsed.node === from
      ? sourceOf(to, parsed.port)
      : source;
  };
  const nodes = document.nodes.map((node) => {
    const inputs = node.inputs
      ? Object.fromEntries(
          Object.entries(node.inputs).map(([name, sources]) => [
            name,
            sources.map(rewrite),
          ]),
        )
      : undefined;
    return compact({ ...node, id: node.id === from ? to : node.id, inputs });
  });
  const outputs = document.outputs
    ? Object.fromEntries(
        Object.entries(document.outputs).map(([name, source]) => [
          name,
          rewrite(source),
        ]),
      )
    : undefined;
  return compact({ ...document, nodes, outputs });
}

/** Maps an output of the pipeline to its source; `undefined` removes the output. */
export function setPipelineOutput(
  document: PipelineDocument,
  name: string,
  source: string | undefined,
): PipelineDocument {
  const outputs =
    source === undefined
      ? without(document.outputs, name)
      : { ...document.outputs, [name]: source };
  return compact({ ...document, outputs });
}

/** Declares (or with `undefined` removes) a parameter of the pipeline. */
export function setPipelineParameter(
  document: PipelineDocument,
  name: string,
  definition: unknown,
): PipelineDocument {
  const parameters =
    definition === undefined
      ? without(document.parameters, name)
      : { ...document.parameters, [name]: definition };
  return compact({ ...document, parameters });
}

/** A name for a new output of the pipeline that is not yet taken. */
export function uniqueOutputName(
  document: PipelineDocument,
  base: string,
): string {
  const taken = new Set(Object.keys(document.outputs ?? {}));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Nodes in an order where every producer comes before its consumers; nodes on a cycle come last, in file order. */
export function topologicalOrder(document: PipelineDocument): string[] {
  const ids = document.nodes.map((node) => node.id);
  const known = new Set(ids);
  const pending = new Map<string, number>(ids.map((id) => [id, 0]));
  const consumers = new Map<string, string[]>();
  for (const edge of edgesOf(document)) {
    if (!known.has(edge.fromNode) || !known.has(edge.toNode)) continue;
    pending.set(edge.toNode, (pending.get(edge.toNode) ?? 0) + 1);
    const list = consumers.get(edge.fromNode) ?? [];
    list.push(edge.toNode);
    consumers.set(edge.fromNode, list);
  }
  const order: string[] = [];
  const ready = ids.filter((id) => !pending.get(id));
  while (ready.length) {
    const id = ready.shift() as string;
    order.push(id);
    for (const consumer of consumers.get(id) ?? []) {
      const left = (pending.get(consumer) ?? 0) - 1;
      pending.set(consumer, left);
      if (left === 0) ready.push(consumer);
    }
  }
  const placed = new Set(order);
  return [...order, ...ids.filter((id) => !placed.has(id))];
}
