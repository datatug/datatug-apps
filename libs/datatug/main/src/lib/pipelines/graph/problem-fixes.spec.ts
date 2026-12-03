import type { Problem } from '../pipelines.models';
import { edgeId, findNode } from './pipeline-graph';
import {
  didYouMean,
  portKey,
  problemDirection,
  datasetNameFor,
  problemFix,
  problemFixes,
  problemMarkers,
  problemPlace,
} from './problem-fixes';
import { BROKEN, EMAILS, brokenEmails, contractsOf } from '../testing/pipelines-fixtures';

const contracts = contractsOf();
const problem = (extra: Partial<Problem>): Problem => ({
  code: 'E_REF',
  severity: 'error',
  message: 'm',
  ...extra,
});

describe('datasetNameFor', () => {
  it('makes a dataset name from a node and a port', () => {
    expect(datasetNameFor('mask', 'email')).toBe('mask-email');
    expect(datasetNameFor('Keep_Me', 'out.x')).toBe('keep-me-out-x');
    expect(datasetNameFor('a'.repeat(70), 'b')).toHaveLength(64);
  });
});

describe('didYouMean', () => {
  it('reads the one suggestion of a hint', () => {
    expect(didYouMean('did you mean `lowercase.outputs.text`?')).toBe('lowercase.outputs.text');
    expect(didYouMean('Did you mean "std:filter"?')).toBe('std:filter');
    expect(didYouMean('unknown pipe; did you mean std:filter?')).toBe('std:filter');
  });

  it('gives nothing when the hint is ambiguous or is not a suggestion', () => {
    expect(didYouMean('did you mean `a.outputs.x` or `b.outputs.x`?')).toBeUndefined();
    expect(didYouMean('did you mean one of these?')).toBeUndefined();
    expect(didYouMean('connect it or discard it')).toBeUndefined();
    expect(didYouMean(undefined)).toBeUndefined();
  });
});

describe('problemPlace and problemDirection', () => {
  it('reads the node, section and name from the path', () => {
    expect(problemPlace(problem({ path: 'nodes.mask.inputs.email.from' }))).toEqual({
      node: 'mask',
      section: 'inputs',
      name: 'email',
    });
    expect(problemPlace(problem({ path: 'nodes.mask.parameters.nope' }))).toMatchObject({ section: 'parameters', name: 'nope' });
    expect(problemPlace(problem({ path: 'outputs.masked.from' }))).toEqual({ pipelineOutput: 'masked' });
    expect(problemPlace(problem({ path: 'nodes.lowercase', node: 'lowercase' }))).toEqual({ node: 'lowercase' });
    expect(problemPlace(problem({ node: 'mask' }))).toEqual({ node: 'mask' });
    expect(problemPlace(problem({ path: 'parameters.nope' }))).toEqual({});
  });

  it('takes the side of a port from the path, else from the words of the finding', () => {
    expect(problemDirection(BROKEN.errors[0])).toBe('inputs');
    expect(problemDirection(BROKEN.errors[1])).toBe('outputs');
    expect(problemDirection(problem({ message: 'required input `in` has no producer' }))).toBe('inputs');
    expect(problemDirection(problem({ message: 'something else' }))).toBeUndefined();
  });
});

describe('problemFix', () => {
  it('replaces the broken source with the one the server suggests', () => {
    const document = brokenEmails();
    const fix = problemFix(BROKEN.errors[0], document, contracts);
    expect(fix?.label).toBe('Use lowercase.outputs.text');
    expect(findNode(fix!.apply(document), 'mask')?.inputs).toEqual({ email: ['lowercase.outputs.text'] });
  });

  it('does nothing when the document moved on since the finding', () => {
    const fix = problemFix(BROKEN.errors[0], brokenEmails(), contracts);
    expect(fix!.apply(EMAILS)).toBe(EMAILS);
  });

  it('fixes only the source that does not resolve on a variadic input', () => {
    const document = {
      nodes: [
        ...EMAILS.nodes,
        { id: 'merge', pipe: 'std:merge', inputs: { in: ['customers.outputs.records', 'emails.outputs.oot'] } },
      ],
    };
    const finding = problem({ node: 'merge', port: 'in', path: 'nodes.merge.inputs.in.from', hint: 'did you mean `emails.outputs.out`?' });
    const fixed = problemFix(finding, document, contracts)!.apply(document);
    expect(findNode(fixed, 'merge')?.inputs).toEqual({ in: ['customers.outputs.records', 'emails.outputs.out'] });
  });

  it('offers no fix when it cannot tell which source is meant', () => {
    const document = {
      nodes: [...EMAILS.nodes, { id: 'merge', pipe: 'std:merge', inputs: { in: ['a.outputs.x', 'b.outputs.y'] } }],
    };
    const finding = problem({ node: 'merge', port: 'in', path: 'nodes.merge.inputs.in.from', hint: 'did you mean `emails.outputs.out`?' });
    expect(problemFix(finding, document, contracts)).toBeUndefined();
  });

  it('offers to keep, publish or discard a required output that has no consumer, and never an input of the same name', () => {
    const document = brokenEmails();
    const fixes = problemFixes(BROKEN.errors[1], document, contracts);
    expect(fixes.map((f) => f.label)).toEqual([
      'Keep as dataset',
      'Expose as pipeline output',
      'Discard lowercase.text',
    ]);
    const kept = fixes[0].apply(document);
    const sink = kept.nodes.find((n) => n.pipe === 'builtin:datatug/dataset');
    expect(sink).toEqual({
      id: 'keep-lowercase',
      pipe: 'builtin:datatug/dataset',
      inputs: { records: ['lowercase.outputs.text'] },
      parameters: { name: 'lowercase-text' },
    });
    expect(fixes[1].apply(document).outputs).toEqual({ masked: 'mask.outputs.email', text: 'lowercase.outputs.text' });
    expect(findNode(fixes[2].apply(document), 'lowercase')?.outputs).toEqual({ text: { discard: true } });
    // No dataset sink on this host (a build without cgo): it is not offered.
    const noSink = (ref: string) => (ref === 'builtin:datatug/dataset' ? undefined : contracts(ref));
    expect(problemFixes(BROKEN.errors[1], document, noSink).map((f) => f.label)).toEqual([
      'Expose as pipeline output',
      'Discard lowercase.text',
    ]);
    const input = problem({
      code: 'E_UNCONNECTED',
      message: 'required input `text` of node `lowercase` has no producer',
      node: 'lowercase',
      port: 'text',
      path: 'nodes.lowercase',
    });
    expect(problemFix(input, document, contracts)).toBeUndefined();
  });

  it('renames a mistyped parameter, keeping its value', () => {
    const document = {
      nodes: [{ id: 'mask', pipe: './pipes/mask-email', parameters: { preserveFrist: 2 } }],
    };
    const finding = problem({ code: 'E_PARAM', node: 'mask', path: 'nodes.mask.parameters.preserveFrist', hint: 'did you mean `preserveFirst`?' });
    const fix = problemFix(finding, document, contracts);
    expect(fix?.label).toBe('Rename to preserveFirst');
    expect(findNode(fix!.apply(document), 'mask')?.parameters).toEqual({ preserveFirst: 2 });
  });

  it('replaces a mistyped pipe reference and a mistyped pipeline output source', () => {
    const document = { nodes: [{ id: 'f', pipe: 'std:fliter' }], outputs: { out: 'f.outputs.oot' } };
    const pipe = problemFix(problem({ node: 'f', path: 'nodes.f.pipe', hint: 'did you mean `std:filter`?' }), document, contracts);
    expect(pipe!.apply(document).nodes[0].pipe).toBe('std:filter');
    const output = problemFix(problem({ path: 'outputs.out.from', hint: 'did you mean `f.outputs.out`?' }), document, contracts);
    expect(output!.apply(document).outputs).toEqual({ out: 'f.outputs.out' });
  });

  it('offers nothing without a suggestion, or for a place it does not know', () => {
    expect(problemFix(problem({ node: 'mask', path: 'nodes.mask.inputs.email.from' }), EMAILS, contracts)).toBeUndefined();
    expect(problemFix(problem({ path: 'parameters.x', hint: 'did you mean `y`?' }), EMAILS, contracts)).toBeUndefined();
    expect(problemFix(problem({ node: 'ghost', path: 'nodes.ghost.pipe', hint: 'did you mean `std:map`?' }), EMAILS, contracts)).toBeUndefined();
  });
});

describe('problemMarkers', () => {
  it('marks the node, the port on its own side, and the edge of a broken mapping', () => {
    const document = brokenEmails();
    const markers = problemMarkers(BROKEN.errors, document, contracts);
    expect(markers.nodes.get('mask')).toMatchObject({ severity: 'error', count: 1 });
    expect(markers.nodes.get('lowercase')?.count).toBe(1);
    expect(markers.ports.has(portKey('mask', 'inputs', 'email'))).toBe(true);
    // `lowercase` names its input and its output `text`: the finding is about the output.
    expect(markers.ports.has(portKey('lowercase', 'outputs', 'text'))).toBe(true);
    expect(markers.ports.has(portKey('lowercase', 'inputs', 'text'))).toBe(false);
    expect(markers.edges.has(edgeId('lowercase.outputs.txt', 'mask', 'email'))).toBe(true);
    expect(markers.pipeline).toEqual([]);
  });

  it('counts findings per node and lets an error outrank a warning', () => {
    const markers = problemMarkers(
      [
        problem({ severity: 'warning', code: 'W_SCHEMA', node: 'emails', message: 'unsure' }),
        problem({ node: 'emails', message: 'broken' }),
      ],
      EMAILS,
      contracts,
    );
    expect(markers.nodes.get('emails')).toEqual({ severity: 'error', count: 2, messages: ['unsure', 'broken'] });
  });

  it('keeps findings of no node for the pipeline, and marks the edge of a pipeline output', () => {
    const markers = problemMarkers(
      [problem({ path: 'parameters.nope' }), problem({ path: 'outputs.masked.from' }), problem({ node: 'ghost' })],
      EMAILS,
      contracts,
    );
    expect(markers.pipeline).toHaveLength(3);
    expect(markers.edges.has(edgeId('mask.outputs.email', '', 'masked'))).toBe(true);
  });

  it('marks only the node when the side of the port cannot be told', () => {
    const markers = problemMarkers([problem({ node: 'lowercase', port: 'text', message: 'odd' })], EMAILS, contracts);
    expect(markers.nodes.has('lowercase')).toBe(true);
    expect(markers.ports.size).toBe(0);
  });
});
