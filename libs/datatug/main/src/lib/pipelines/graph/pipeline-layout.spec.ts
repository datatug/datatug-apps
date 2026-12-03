import {
  chooseOrientation,
  zoomToShow,
  autoLayout,
  boundsOf,
  clampZoom,
  edgePath,
  fitViewport,
  READABLE_ZOOM,
  nodeSize,
  portAnchor,
  portCounts,
  resolvePositions,
  snap,
  withPositions,
  zoomAt,
  HEADER_H,
  TB_PORT_BAND_H,
  MAX_ZOOM,
  MIN_ZOOM,
  NODE_W,
  PORT_ROW_H,
} from './pipeline-layout';
import { EMAILS, FILTER, QUERY, contractsOf } from '../testing/pipelines-fixtures';

const contracts = contractsOf();

describe('pipeline layout: geometry', () => {
  it('sizes a node by its ports in each orientation', () => {
    expect(portCounts(FILTER)).toEqual({ inputs: 1, outputs: 2 });
    expect(portCounts(undefined)).toEqual({ inputs: 0, outputs: 0 });
    expect(nodeSize({ inputs: 1, outputs: 2 }, 'lr')).toEqual({ w: NODE_W.lr, h: HEADER_H + 2 * PORT_ROW_H + 8 });
    expect(nodeSize({ inputs: 0, outputs: 0 }, 'lr').h).toBe(HEADER_H + PORT_ROW_H + 8);
    expect(nodeSize({ inputs: 0, outputs: 1 }, 'tb')).toEqual({ w: NODE_W.tb, h: HEADER_H + TB_PORT_BAND_H });
    expect(nodeSize({ inputs: 2, outputs: 1 }, 'tb').h).toBe(HEADER_H + 2 * TB_PORT_BAND_H);
  });

  it('puts inputs on the left and outputs on the right on wide screens', () => {
    const counts = { inputs: 1, outputs: 2 };
    expect(portAnchor(counts, 'inputs', 0, 'lr')).toEqual({ x: 0, y: HEADER_H + PORT_ROW_H / 2 });
    expect(portAnchor(counts, 'outputs', 1, 'lr')).toEqual({ x: NODE_W.lr, y: HEADER_H + PORT_ROW_H * 1.5 });
  });

  it('puts inputs on top and outputs at the bottom on small screens, spread evenly', () => {
    const counts = { inputs: 1, outputs: 3 };
    const size = nodeSize(counts, 'tb');
    expect(portAnchor(counts, 'inputs', 0, 'tb')).toEqual({ x: size.w / 2, y: 0 });
    expect(portAnchor(counts, 'outputs', 0, 'tb')).toEqual({ x: size.w / 4, y: size.h });
    expect(portAnchor(counts, 'outputs', 2, 'tb').x).toBe((size.w * 3) / 4);
  });

  it('draws an edge that leaves and arrives along the flow', () => {
    expect(edgePath({ x: 0, y: 0 }, { x: 200, y: 50 }, 'lr')).toBe('M 0 0 C 100 0, 100 50, 200 50');
    expect(edgePath({ x: 0, y: 0 }, { x: 10, y: 0 }, 'lr')).toBe('M 0 0 C 40 0, -30 0, 10 0');
    expect(edgePath({ x: 0, y: 0 }, { x: 50, y: 200 }, 'tb')).toBe('M 0 0 C 0 100, 50 100, 50 200');
  });

  it('snaps to the grid', () => {
    expect([snap(3), snap(4), snap(13), snap(-5)]).toEqual([0, 8, 16, -8]);
  });
});

describe('pipeline layout: automatic layout', () => {
  it('runs left to right on wide screens: each node right of its producer', () => {
    const at = autoLayout(EMAILS, contracts, 'lr');
    const xs = ['customers', 'emails', 'lowercase', 'mask'].map((id) => at[id].x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(4);
    expect(new Set(Object.values(at).map((point) => point.y)).size).toBe(1);
  });

  it('runs top to bottom on small screens', () => {
    const at = autoLayout(EMAILS, contracts, 'tb');
    const ys = ['customers', 'emails', 'lowercase', 'mask'].map((id) => at[id].y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(new Set(ys).size).toBe(4);
  });

  it('stacks the consumers of one output without overlap', () => {
    const document = {
      nodes: [
        { id: 'q', pipe: QUERY.ref },
        { id: 'a', pipe: FILTER.ref, inputs: { in: ['q.outputs.records'] } },
        { id: 'b', pipe: FILTER.ref, inputs: { in: ['q.outputs.records'] } },
      ],
    };
    const at = autoLayout(document, contracts, 'lr');
    expect(at['a'].x).toBe(at['b'].x);
    expect(at['b'].y - at['a'].y).toBeGreaterThanOrEqual(nodeSize(portCounts(FILTER), 'lr').h);
  });

  it('places the nodes of a cycle instead of looping', () => {
    const document = {
      nodes: [
        { id: 'a', pipe: FILTER.ref, inputs: { in: ['b.outputs.out'] } },
        { id: 'b', pipe: FILTER.ref, inputs: { in: ['a.outputs.out'] } },
      ],
    };
    expect(Object.keys(autoLayout(document, contracts, 'lr')).sort()).toEqual(['a', 'b']);
  });
});

describe('pipeline layout: stored positions', () => {
  it('uses the stored positions when every node has one', () => {
    const layout = {
      nodes: Object.fromEntries(EMAILS.nodes.map((node, index) => [node.id, { x: index * 10, y: 7 }])),
    };
    expect(resolvePositions(EMAILS, layout, contracts, 'lr')['mask']).toEqual({ x: 30, y: 7 });
  });

  it('lays out automatically when nothing is stored, and for the other orientation', () => {
    const wide = { nodes: Object.fromEntries(EMAILS.nodes.map((node) => [node.id, { x: 1, y: 1 }])) };
    expect(resolvePositions(EMAILS, null, contracts, 'lr')).toEqual(autoLayout(EMAILS, contracts, 'lr'));
    expect(resolvePositions(EMAILS, wide, contracts, 'tb')).toEqual(autoLayout(EMAILS, contracts, 'tb'));
  });

  it('puts a node the layout does not place below the placed ones', () => {
    const layout = { nodes: { customers: { x: 0, y: 0 }, emails: { x: 300, y: 400 } } };
    const at = resolvePositions(EMAILS, layout, contracts, 'lr');
    expect(at['customers']).toEqual({ x: 0, y: 0 });
    expect(at['lowercase'].y).toBeGreaterThan(400);
    expect(at['mask'].y).toBeGreaterThan(400);
  });

  it('ignores positions that are not numbers', () => {
    const layout = { nodes: { customers: { x: 'left', y: 0 } } };
    expect(resolvePositions(EMAILS, layout, contracts, 'lr')).toEqual(autoLayout(EMAILS, contracts, 'lr'));
  });

  it('keeps the other orientation, further keys and extensions when it writes positions', () => {
    const layout = { nodes: { a: { x: 1, y: 2, color: 'red' } }, extensions: { 'x-tool': 1 } };
    const small = withPositions(layout, { a: { x: 10.4, y: 20.6 } }, 'tb');
    expect(small).toEqual({
      extensions: { 'x-tool': 1 },
      nodes: { a: { x: 1, y: 2, color: 'red', mx: 10, my: 21 } },
    });
    expect(withPositions(null, { b: { x: 1, y: 2 } }, 'lr')).toEqual({ nodes: { b: { x: 1, y: 2 } } });
  });
});

describe('pipeline layout: viewport', () => {
  const size = () => ({ w: 100, h: 50 });

  it('measures what the nodes cover', () => {
    expect(boundsOf({}, size)).toBeUndefined();
    expect(boundsOf({ a: { x: 10, y: 20 }, b: { x: 200, y: 0 } }, size)).toEqual({ x: 10, y: 0, w: 290, h: 70 });
  });

  it('fits and centres the pipeline without zooming in past 100%', () => {
    expect(fitViewport(undefined, 800, 600)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(fitViewport({ x: 0, y: 0, w: 100, h: 100 }, 800, 600)).toEqual({ zoom: 1, x: 350, y: 250 });
    const small = fitViewport({ x: 0, y: 0, w: 1600, h: 400 }, 864, 600, 32);
    expect(small.zoom).toBe(0.5);
    expect(small.x).toBe(32);
    expect(fitViewport({ x: 0, y: 0, w: 1e6, h: 10 }, 800, 600).zoom).toBe(MIN_ZOOM);
  });

  it('stops at a readable zoom and then shows the start of the graph', () => {
    const wide = fitViewport({ x: 40, y: 80, w: 1600, h: 100 }, 400, 300, 32, READABLE_ZOOM);
    expect(wide.zoom).toBe(READABLE_ZOOM);
    expect(wide.x).toBe(Math.round(32 - 40 * READABLE_ZOOM));
    // The other axis still fits, so it stays centred.
    expect(wide.y).toBe(Math.round((300 - 100 * READABLE_ZOOM) / 2 - 80 * READABLE_ZOOM));
    // A graph that fits above the readable zoom is fitted as before.
    expect(fitViewport({ x: 0, y: 0, w: 360, h: 100 }, 400, 300, 32, READABLE_ZOOM).zoom).toBeCloseTo(336 / 360);
    expect(fitViewport({ x: 0, y: 0, w: 300, h: 100 }, 400, 300, 32, READABLE_ZOOM).zoom).toBe(1);
  });

  it('runs the graph left to right while that is readable, else the way that shows more of it', () => {
    const wideAndFlat = { x: 0, y: 0, w: 1400, h: 120 };
    const tallAndNarrow = { x: 0, y: 0, w: 200, h: 600 };
    const short = { x: 0, y: 0, w: 600, h: 120 };
    // Fits left to right at a readable zoom: kept.
    expect(chooseOrientation(() => short, 1000, 700, 48)).toBe('lr');
    // Too wide for the canvas, and top to bottom fits: switched.
    expect(
      chooseOrientation((o) => (o === 'lr' ? wideAndFlat : tallAndNarrow), 1000, 700, 48),
    ).toBe('tb');
    // Top to bottom would show even less: left to right stays, and the canvas scrolls.
    expect(
      chooseOrientation((o) => (o === 'lr' ? wideAndFlat : { x: 0, y: 0, w: 200, h: 4000 }), 1000, 700, 48),
    ).toBe('lr');
    expect(zoomToShow(undefined, 100, 100)).toBe(1);
    expect(zoomToShow(short, 10, 10)).toBe(0);
  });

  it('keeps the point under the cursor in place while zooming, inside the limits', () => {
    const next = zoomAt({ x: 0, y: 0, zoom: 1 }, 2, { x: 100, y: 50 });
    expect(next).toEqual({ zoom: 2, x: -100, y: -50 });
    expect(zoomAt(next, 100, { x: 0, y: 0 }).zoom).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
  });
});
