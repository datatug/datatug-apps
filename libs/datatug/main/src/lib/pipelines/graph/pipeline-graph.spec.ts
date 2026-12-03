import {
  EMPTY_DOCUMENT,
  addNode,
  checkConnection,
  connect,
  disconnect,
  edgesOf,
  externalInputs,
  findNode,
  kindMismatchReason,
  kindsCompatible,
  nodeIdBase,
  nodeIdError,
  parseSource,
  removeNodes,
  renameNode,
  setInputSources,
  setOutputControl,
  setParameter,
  setPipelineOutput,
  setPipelineParameter,
  topologicalOrder,
  uniqueNodeId,
  uniqueOutputName,
  wouldCycle,
} from './pipeline-graph';
import {
  CSV_DECODE,
  EMAILS,
  FILTER,
  MAP,
  MERGE,
  QUERY,
  contractsOf,
} from '../testing/pipelines-fixtures';

const contracts = contractsOf();

describe('pipeline graph: reading', () => {
  it('parses the two forms of a source and nothing else', () => {
    expect(parseSource('mask.outputs.email')).toEqual({ external: false, node: 'mask', port: 'email' });
    expect(parseSource('inputs.orders')).toEqual({ external: true, node: '', port: 'orders' });
    for (const bad of ['', 'mask', 'mask.inputs.email', 'a.outputs.', '.outputs.x', 'a.b.c.d'])
      expect(parseSource(bad)).toBeUndefined();
  });

  it('derives every edge from the consumer-side mappings, pipeline outputs included', () => {
    const edges = edgesOf(EMAILS);
    expect(edges.map((edge) => `${edge.source}>${edge.toNode}.${edge.toPort}`)).toEqual([
      'customers.outputs.records>emails.in',
      'emails.outputs.out>lowercase.text',
      'lowercase.outputs.text>mask.email',
      'mask.outputs.email>.masked',
    ]);
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(edges.length);
  });

  it('keeps a source it cannot parse as an edge, so the problem stays visible', () => {
    const document = { nodes: [{ id: 'a', pipe: 'std:map', inputs: { in: ['nonsense'] } }] };
    expect(edgesOf(document)[0]).toMatchObject({ fromNode: '', fromPort: 'nonsense', toNode: 'a' });
  });

  it('infers external inputs from the mappings that read them', () => {
    const document = {
      nodes: [
        { id: 'a', pipe: 'std:map', inputs: { in: ['inputs.orders'] } },
        { id: 'b', pipe: 'std:map', inputs: { in: ['inputs.customers'] } },
        { id: 'c', pipe: 'std:map', inputs: { in: ['inputs.orders'] } },
      ],
    };
    expect(externalInputs(document)).toEqual(['customers', 'orders']);
    expect(externalInputs(EMAILS)).toEqual([]);
  });

  it('orders producers before consumers, and leaves the nodes of a cycle last', () => {
    expect(topologicalOrder(EMAILS)).toEqual(['customers', 'emails', 'lowercase', 'mask']);
    const cyclic = {
      nodes: [
        { id: 'a', pipe: 'std:map', inputs: { in: ['b.outputs.out'] } },
        { id: 'b', pipe: 'std:map', inputs: { in: ['a.outputs.out'] } },
        { id: 'c', pipe: 'std:map' },
      ],
    };
    expect(topologicalOrder(cyclic)).toEqual(['c', 'a', 'b']);
  });
});

describe('pipeline graph: node ids', () => {
  it('names a node after the last segment of its pipe', () => {
    expect(nodeIdBase('builtin:datatug/query')).toBe('query');
    expect(nodeIdBase('std:filter')).toBe('filter');
    expect(nodeIdBase('../../pipes/Mask Email')).toBe('mask-email');
    expect(nodeIdBase('std:9lives')).toBe('lives');
    expect(nodeIdBase(':')).toBe('node');
    expect(nodeIdBase('x/inputs')).toBe('inputs-node');
  });

  it('numbers a second node of the same pipe', () => {
    const one = addNode(EMPTY_DOCUMENT, MAP);
    const two = addNode(one.document, MAP);
    const three = addNode(two.document, MAP);
    expect([one.id, two.id, three.id]).toEqual(['map', 'map-2', 'map-3']);
    expect(uniqueNodeId(three.document, 'filter')).toBe('filter');
  });

  it('refuses ids the pipeline format does not allow', () => {
    expect(nodeIdError(EMAILS, 'Emails')).toContain('lowercase letter');
    expect(nodeIdError(EMAILS, 'outputs')).toContain('reserved');
    expect(nodeIdError(EMAILS, 'mask')).toContain('already');
    expect(nodeIdError(EMAILS, 'mask', 'mask')).toBe('');
    expect(nodeIdError(EMAILS, 'fresh_one-2')).toBe('');
  });
});

describe('pipeline graph: connection rules', () => {
  it('lets records and values feed each other and nothing else cross kinds', () => {
    expect(kindsCompatible('records', 'values')).toBe(true);
    expect(kindsCompatible('values', 'records')).toBe(true);
    expect(kindsCompatible('text', 'text')).toBe(true);
    expect(kindsCompatible('text', 'records')).toBe(false);
    expect(kindsCompatible('batches', 'records')).toBe(false);
  });

  it('explains a kind mismatch and names the pipe to insert', () => {
    expect(kindMismatchReason('records', 'text')).toBe(
      'The output emits records but the input expects text. Insert std:json-format or std:csv-encode (records → text) between them.',
    );
    expect(kindMismatchReason('binary', 'windows')).toBe('The output emits binary but the input expects windows.');
  });

  it('refuses a kind mismatch before the server is asked', () => {
    let document = addNode(EMPTY_DOCUMENT, QUERY).document;
    document = addNode(document, CSV_DECODE).document;
    const check = checkConnection(document, contracts, { node: 'query', port: 'records' }, { node: 'csv-decode', port: 'in' });
    expect(check).toEqual({ ok: false, reason: expect.stringContaining('emits records but the input expects text') });
  });

  it('refuses a self-loop, a cycle, a repeat and a node that is gone', () => {
    const from = { node: 'mask', port: 'email' };
    expect(checkConnection(EMAILS, contracts, from, { node: 'mask', port: 'email' })).toMatchObject({
      ok: false,
      reason: 'A node cannot read its own output.',
    });
    expect(checkConnection(EMAILS, contracts, from, { node: 'emails', port: 'in' })).toMatchObject({
      ok: false,
      reason: 'This would make a cycle: emails already feeds mask.',
    });
    expect(
      checkConnection(EMAILS, contracts, { node: 'lowercase', port: 'text' }, { node: 'mask', port: 'email' }),
    ).toMatchObject({ ok: false, reason: 'These ports are already connected.' });
    expect(checkConnection(EMAILS, contracts, { node: 'ghost', port: 'x' }, from)).toMatchObject({ ok: false });
    expect(wouldCycle(EMAILS, 'customers', 'mask')).toBe(false);
  });

  it('says which producer a new connection to a fed input replaces', () => {
    const check = checkConnection(EMAILS, contracts, { node: 'emails', port: 'out' }, { node: 'mask', port: 'email' });
    expect(check).toEqual({ ok: true, variadic: false, replaces: 'lowercase.outputs.text' });
  });

  it('adds a producer to a variadic input instead of replacing', () => {
    let document = addNode(EMAILS, MERGE).document;
    const to = { node: 'merge', port: 'in' };
    for (const from of [{ node: 'customers', port: 'records' }, { node: 'emails', port: 'out' }]) {
      const check = checkConnection(document, contracts, from, to);
      expect(check).toEqual({ ok: true, variadic: true });
      document = connect(document, from, to, true);
    }
    expect(findNode(document, 'merge')?.inputs).toEqual({
      in: ['customers.outputs.records', 'emails.outputs.out'],
    });
  });

  it('leaves the kinds of an unknown pipe to the server', () => {
    const document = { nodes: [{ id: 'a', pipe: 'acme:nope' }, { id: 'b', pipe: 'std:csv-decode' }] };
    expect(checkConnection(document, contracts, { node: 'a', port: 'out' }, { node: 'b', port: 'in' })).toMatchObject({ ok: true });
  });
});

describe('pipeline graph: edits', () => {
  it('never changes the document it is given', () => {
    const before = JSON.stringify(EMAILS);
    removeNodes(EMAILS, ['emails']);
    renameNode(EMAILS, 'mask', 'hide');
    setParameter(EMAILS, 'mask', 'character', '#');
    connect(EMAILS, { node: 'emails', port: 'out' }, { node: 'mask', port: 'email' });
    expect(JSON.stringify(EMAILS)).toBe(before);
  });

  it('broadcasts one output to many inputs: each consumer holds its own mapping', () => {
    let document = addNode(EMAILS, FILTER).document;
    document = connect(document, { node: 'customers', port: 'records' }, { node: 'filter', port: 'in' });
    const fromCustomers = edgesOf(document).filter((edge) => edge.fromNode === 'customers');
    expect(fromCustomers.map((edge) => edge.toNode)).toEqual(['emails', 'filter']);
  });

  it('replaces the producer of a non-variadic input', () => {
    const document = connect(EMAILS, { node: 'emails', port: 'out' }, { node: 'mask', port: 'email' });
    expect(findNode(document, 'mask')?.inputs).toEqual({ email: ['emails.outputs.out'] });
    expect(connect(document, { node: 'emails', port: 'out' }, { node: 'mask', port: 'email' })).toBe(document);
  });

  it('removes a node with every mapping that read from it, pipeline outputs too', () => {
    const document = removeNodes(EMAILS, ['mask', 'emails']);
    expect(document.nodes.map((node) => node.id)).toEqual(['customers', 'lowercase']);
    expect(findNode(document, 'lowercase')).toEqual({ id: 'lowercase', pipe: './pipes/lowercase' });
    expect(document.outputs).toBeUndefined();
    expect(removeNodes(EMAILS, ['ghost'])).toBe(EMAILS);
  });

  it('disconnects one mapping and drops the empty section', () => {
    const [first] = edgesOf(EMAILS);
    const document = disconnect(EMAILS, first);
    expect(findNode(document, 'emails')).toEqual({
      id: 'emails',
      pipe: 'std:map',
      parameters: { expr: 'item["Email"]' },
    });
    const output = edgesOf(EMAILS).find((edge) => !edge.toNode);
    expect(disconnect(EMAILS, output!).outputs).toBeUndefined();
    expect(disconnect(EMAILS, { source: 'x.outputs.y', toNode: 'emails', toPort: 'in' })).toBe(EMAILS);
  });

  it('renames a node everywhere it is read', () => {
    const document = renameNode(EMAILS, 'mask', 'hide');
    expect(document.outputs).toEqual({ masked: 'hide.outputs.email' });
    expect(findNode(document, 'hide')?.inputs).toEqual({ email: ['lowercase.outputs.text'] });
    const again = renameNode(document, 'lowercase', 'lower');
    expect(findNode(again, 'hide')?.inputs).toEqual({ email: ['lower.outputs.text'] });
    expect(renameNode(EMAILS, 'ghost', 'x')).toBe(EMAILS);
  });

  it('sets and unsets parameters, output controls and input sources', () => {
    let document = setParameter(EMAILS, 'mask', 'character', '#');
    expect(findNode(document, 'mask')?.parameters).toEqual({ character: '#' });
    document = setParameter(document, 'mask', 'character', undefined);
    expect(findNode(document, 'mask')).not.toHaveProperty('parameters');

    document = setOutputControl(document, 'mask', 'rejected', undefined);
    expect(findNode(document, 'mask')).not.toHaveProperty('outputs');
    document = setOutputControl(document, 'mask', 'rejected', { enabled: false });
    expect(findNode(document, 'mask')?.outputs).toEqual({ rejected: { enabled: false } });

    document = setInputSources(document, { node: 'mask', port: 'email' }, []);
    expect(findNode(document, 'mask')).not.toHaveProperty('inputs');
    document = setInputSources(document, { node: 'mask', port: 'email' }, ['inputs.raw']);
    expect(findNode(document, 'mask')?.inputs).toEqual({ email: ['inputs.raw'] });
  });

  it('declares pipeline outputs and parameters', () => {
    let document = setPipelineOutput(EMAILS, 'rejected', 'mask.outputs.rejected');
    expect(document.outputs).toEqual({ masked: 'mask.outputs.email', rejected: 'mask.outputs.rejected' });
    expect(uniqueOutputName(document, 'masked')).toBe('masked-2');
    expect(uniqueOutputName(document, 'other')).toBe('other');
    document = setPipelineParameter(document, 'country', { type: 'string' });
    expect(document.parameters).toEqual({ country: { type: 'string' } });
    document = setPipelineParameter(document, 'country', undefined);
    expect(document).not.toHaveProperty('parameters');
  });
});
