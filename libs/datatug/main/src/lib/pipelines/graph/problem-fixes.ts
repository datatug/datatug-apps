import type { PipelineDocument, Problem } from '../pipelines.models';
import {
  addNode,
  connect,
  edgeId,
  findNode,
  kindsCompatible,
  parseSource,
  setInputSources,
  setOutputControl,
  setParameter,
  setPipelineOutput,
  sourceOf,
  uniqueNodeId,
  uniqueOutputName,
  type ContractLookup,
} from './pipeline-graph';

/**
 * Turns the findings of the server into what the designer shows: which node, port and edge carry a marker, and
 * a one-click fix where the server's hint names exactly one replacement.
 */

export interface ProblemFix {
  readonly label: string;
  readonly apply: (document: PipelineDocument) => PipelineDocument;
}

/** The single suggestion of a `did you mean ...?` hint; `undefined` when there is none or more than one. */
export function didYouMean(hint: string | undefined): string | undefined {
  const match = /did you mean\b(.*)$/is.exec(hint ?? '');
  if (!match) return undefined;
  const quoted = [...match[1].matchAll(/`([^`]+)`|"([^"]+)"/g)].map(
    (found) => found[1] ?? found[2],
  );
  if (quoted.length === 1) return quoted[0];
  if (quoted.length > 1) return undefined;
  const bare = match[1].trim().replace(/\?+$/, '').trim();
  return bare && !/\s/.test(bare) ? bare : undefined;
}

interface ProblemPlace {
  readonly node?: string;
  readonly section?: 'inputs' | 'outputs' | 'parameters' | 'pipe';
  readonly name?: string;
  /** An output of the pipeline (`outputs.<name>`). */
  readonly pipelineOutput?: string;
}

/** Reads `nodes.<id>.<section>.<name>...` and `outputs.<name>...`; node ids and port names hold no dots. */
export function problemPlace(problem: Problem): ProblemPlace {
  const parts = (problem.path ?? '').split('.');
  if (parts[0] === 'outputs' && parts[1]) return { pipelineOutput: parts[1] };
  if (parts[0] === 'nodes' && parts[1]) {
    const section = parts[2];
    return {
      node: parts[1],
      ...(section === 'inputs' ||
      section === 'outputs' ||
      section === 'parameters' ||
      section === 'pipe'
        ? { section, name: parts[3] }
        : {}),
    };
  }
  return problem.node ? { node: problem.node } : {};
}

function resolves(
  document: PipelineDocument,
  contracts: ContractLookup,
  source: string,
): boolean {
  const parsed = parseSource(source);
  if (!parsed) return false;
  if (parsed.external) return true;
  const node = findNode(document, parsed.node);
  if (!node) return false;
  const contract = contracts(node.pipe);
  return (
    !contract || contract.outputs.some((output) => output.name === parsed.port)
  );
}

/** The DataTug sink that keeps a stream as a named dataset on the host. */
export const DATASET_SINK_REF = 'builtin:datatug/dataset';

/** A dataset name from a node and a port: lowercase, dashes, at most 64 characters. */
export function datasetNameFor(nodeId: string, portName: string): string {
  const name = `${nodeId}-${portName}`
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return (name || 'dataset').slice(0, 64);
}

/**
 * The one-click fixes of a finding, when they are unambiguous:
 * - a `did you mean` on a `from:` replaces the one source that does not resolve;
 * - a `did you mean` on a parameter renames it;
 * - a `did you mean` on `pipe:` replaces the reference;
 * - a required output with no consumer can be kept as a dataset (when this host has the dataset sink), published
 *   as an output of the pipeline, or discarded explicitly.
 */
export function problemFixes(
  problem: Problem,
  document: PipelineDocument,
  contracts: ContractLookup,
): readonly ProblemFix[] {
  const place = problemPlace(problem);
  if (
    problem.code === 'E_UNCONNECTED' &&
    place.node &&
    problem.port &&
    problemDirection(problem) === 'outputs'
  ) {
    const node = findNode(document, place.node);
    const output = node
      ? contracts(node.pipe)?.outputs.find((o) => o.name === problem.port)
      : undefined;
    if (!node || !output) return [];
    const portName = output.name;
    const nodeId = node.id;
    const source = sourceOf(nodeId, portName);
    const fixes: ProblemFix[] = [];
    const sink = contracts(DATASET_SINK_REF);
    const sinkInput = sink?.inputs[0];
    if (
      sink &&
      sink.supported !== false &&
      sinkInput &&
      kindsCompatible(output.kind, sinkInput.kind)
    )
      fixes.push({
        label: 'Keep as dataset',
        apply: (doc) => {
          const added = addNode(
            doc,
            sink,
            uniqueNodeId(doc, `keep-${nodeId}`.slice(0, 64)),
          );
          const connected = connect(
            added.document,
            { node: nodeId, port: portName },
            { node: added.id, port: sinkInput.name },
            false,
          );
          return setParameter(
            connected,
            added.id,
            'name',
            datasetNameFor(nodeId, portName),
          );
        },
      });
    fixes.push({
      label: 'Expose as pipeline output',
      apply: (doc) =>
        setPipelineOutput(doc, uniqueOutputName(doc, portName), source),
    });
    fixes.push({
      label: `Discard ${nodeId}.${portName}`,
      apply: (doc) => setOutputControl(doc, nodeId, portName, { discard: true }),
    });
    return fixes;
  }
  const fix = suggestionFix(problem, document, contracts);
  return fix ? [fix] : [];
}

/** The first one-click fix of a finding, if any. */
export function problemFix(
  problem: Problem,
  document: PipelineDocument,
  contracts: ContractLookup,
): ProblemFix | undefined {
  return problemFixes(problem, document, contracts)[0];
}

/** The fix a `did you mean` hint names, when it names exactly one replacement. */
function suggestionFix(
  problem: Problem,
  document: PipelineDocument,
  contracts: ContractLookup,
): ProblemFix | undefined {
  const place = problemPlace(problem);
  const suggestion = didYouMean(problem.hint);
  if (!suggestion) return undefined;

  if (place.pipelineOutput) {
    const name = place.pipelineOutput;
    if (!parseSource(suggestion) || !(name in (document.outputs ?? {})))
      return undefined;
    return {
      label: `Use ${suggestion}`,
      apply: (doc) => setPipelineOutput(doc, name, suggestion),
    };
  }
  const node = place.node ? findNode(document, place.node) : undefined;
  if (!node) return undefined;
  const nodeId = node.id;

  if (place.section === 'inputs' || (!place.section && problem.port)) {
    const portName = place.name ?? problem.port;
    if (!portName || !parseSource(suggestion)) return undefined;
    const sources = node.inputs?.[portName] ?? [];
    const broken = sources.filter(
      (source) => !resolves(document, contracts, source),
    );
    const target =
      sources.length === 1
        ? sources[0]
        : broken.length === 1
          ? broken[0]
          : undefined;
    if (!target || sources.includes(suggestion)) return undefined;
    return {
      label: `Use ${suggestion}`,
      apply: (doc) => {
        const current = findNode(doc, nodeId)?.inputs?.[portName] ?? [];
        return current.includes(target)
          ? setInputSources(
              doc,
              { node: nodeId, port: portName },
              current.map((source) => (source === target ? suggestion : source)),
            )
          : doc;
      },
    };
  }
  if (place.section === 'parameters' && place.name) {
    const name = place.name;
    if (!(name in (node.parameters ?? {})) || suggestion in (node.parameters ?? {}))
      return undefined;
    return {
      label: `Rename to ${suggestion}`,
      apply: (doc) => {
        const value = findNode(doc, nodeId)?.parameters?.[name];
        return value === undefined
          ? doc
          : setParameter(
              setParameter(doc, nodeId, name, undefined),
              nodeId,
              suggestion,
              value,
            );
      },
    };
  }
  if (place.section === 'pipe')
    return {
      label: `Use ${suggestion}`,
      apply: (doc) => ({
        ...doc,
        nodes: doc.nodes.map((n) =>
          n.id === nodeId ? { ...n, pipe: suggestion } : n,
        ),
      }),
    };
  return undefined;
}

/**
 * Which side of the node a finding's `port` is on. The contract does not say (and a pipe may name an input and
 * an output alike), so it is read from the path where the path has it, else from the server's words.
 */
export function problemDirection(
  problem: Problem,
): 'inputs' | 'outputs' | undefined {
  const place = problemPlace(problem);
  if (place.section === 'inputs' || place.section === 'outputs')
    return place.section;
  const said = /\b(input|output)\b/i.exec(problem.message)?.[1].toLowerCase();
  return said === 'input' ? 'inputs' : said === 'output' ? 'outputs' : undefined;
}

export interface Marker {
  readonly severity: 'error' | 'warning';
  readonly count: number;
  readonly messages: readonly string[];
}

export interface ProblemMarkers {
  readonly nodes: ReadonlyMap<string, Marker>;
  /** Keyed `<node>|inputs|<port>` and `<node>|outputs|<port>`. */
  readonly ports: ReadonlyMap<string, Marker>;
  readonly edges: ReadonlyMap<string, Marker>;
  /** Findings that belong to no node: shown on the pipeline itself. */
  readonly pipeline: readonly Problem[];
}

export function portKey(
  node: string,
  direction: 'inputs' | 'outputs',
  portName: string,
): string {
  return `${node}|${direction}|${portName}`;
}

function mark(
  into: Map<string, Marker>,
  key: string,
  problem: Problem,
): void {
  const existing = into.get(key);
  into.set(key, {
    severity:
      problem.severity === 'error' || existing?.severity === 'error'
        ? 'error'
        : 'warning',
    count: (existing?.count ?? 0) + 1,
    messages: [...(existing?.messages ?? []), problem.message],
  });
}

/** Where each finding shows on the canvas. A finding on an input's `from:` also marks the edges of that input. */
export function problemMarkers(
  problems: readonly Problem[],
  document: PipelineDocument,
  contracts: ContractLookup,
): ProblemMarkers {
  const nodes = new Map<string, Marker>();
  const ports = new Map<string, Marker>();
  const edges = new Map<string, Marker>();
  const pipeline: Problem[] = [];
  for (const problem of problems) {
    const place = problemPlace(problem);
    const node = place.node ? findNode(document, place.node) : undefined;
    if (!node) {
      pipeline.push(problem);
      if (place.pipelineOutput) {
        const source = document.outputs?.[place.pipelineOutput];
        if (source)
          mark(edges, edgeId(source, '', place.pipelineOutput), problem);
      }
      continue;
    }
    mark(nodes, node.id, problem);
    const portName =
      place.section === 'inputs' || place.section === 'outputs'
        ? (place.name ?? problem.port)
        : problem.port;
    if (!portName) continue;
    const contract = contracts(node.pipe);
    const isInput =
      contract?.inputs.some((input) => input.name === portName) ||
      !!node.inputs?.[portName];
    const isOutput = !!contract?.outputs.some(
      (output) => output.name === portName,
    );
    // Only where the finding does not say, and the name is on one side alone, is the side taken from the pipe.
    const direction =
      problemDirection(problem) ??
      (isInput && !isOutput ? 'inputs' : isOutput && !isInput ? 'outputs' : undefined);
    if (!direction) continue;
    mark(ports, portKey(node.id, direction, portName), problem);
    if (direction === 'inputs')
      for (const source of node.inputs?.[portName] ?? [])
        mark(edges, edgeId(source, node.id, portName), problem);
  }
  return { nodes, ports, edges, pipeline };
}
