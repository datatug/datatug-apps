import type {
  PipeContract,
  PipelineDocument,
  PipelineLayout,
} from '../pipelines.models';
import {
  edgesOf,
  topologicalOrder,
  type ContractLookup,
} from './pipeline-graph';

/**
 * Geometry of the canvas: node sizes, port anchors, edge paths and the automatic layout. Two orientations:
 * `lr` (wide screens: inputs on the left edge, outputs on the right) and `tb` (small screens: inputs on the top
 * edge, outputs on the bottom). Pure functions over numbers; no DOM.
 */
export type Orientation = 'lr' | 'tb';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly w: number;
  readonly h: number;
}

export type Positions = Readonly<Record<string, Point>>;

export const GRID = 8;
export const NODE_W = { lr: 216, tb: 184 } as const;
export const HEADER_H = 44;
export const PORT_ROW_H = 24;
export const TB_PORT_BAND_H = 24;
const GAP = { lr: { main: 88, cross: 28 }, tb: { main: 56, cross: 24 } };

export interface PortCounts {
  readonly inputs: number;
  readonly outputs: number;
}

export function portCounts(contract: PipeContract | undefined): PortCounts {
  return {
    inputs: contract?.inputs.length ?? 0,
    outputs: contract?.outputs.length ?? 0,
  };
}

export function nodeSize(counts: PortCounts, orientation: Orientation): Size {
  if (orientation === 'lr') {
    const rows = Math.max(counts.inputs, counts.outputs, 1);
    return { w: NODE_W.lr, h: HEADER_H + rows * PORT_ROW_H + 8 };
  }
  return {
    w: NODE_W.tb,
    h:
      HEADER_H +
      (counts.inputs ? TB_PORT_BAND_H : 0) +
      (counts.outputs ? TB_PORT_BAND_H : 0),
  };
}

/** Where a port's handle sits, relative to the node's top-left corner. */
export function portAnchor(
  counts: PortCounts,
  direction: 'inputs' | 'outputs',
  index: number,
  orientation: Orientation,
): Point {
  const size = nodeSize(counts, orientation);
  if (orientation === 'lr')
    return {
      x: direction === 'inputs' ? 0 : size.w,
      y: HEADER_H + index * PORT_ROW_H + PORT_ROW_H / 2,
    };
  const count = Math.max(counts[direction], 1);
  return {
    x: Math.round((size.w * (index + 1)) / (count + 1)),
    y: direction === 'inputs' ? 0 : size.h,
  };
}

/** A smooth curve from an output handle to an input handle. */
export function edgePath(
  from: Point,
  to: Point,
  orientation: Orientation,
): string {
  if (orientation === 'lr') {
    const reach = Math.max(40, Math.abs(to.x - from.x) / 2);
    return `M ${from.x} ${from.y} C ${from.x + reach} ${from.y}, ${to.x - reach} ${to.y}, ${to.x} ${to.y}`;
  }
  const reach = Math.max(32, Math.abs(to.y - from.y) / 2);
  return `M ${from.x} ${from.y} C ${from.x} ${from.y + reach}, ${to.x} ${to.y - reach}, ${to.x} ${to.y}`;
}

export function snap(value: number): number {
  return Math.round(value / GRID) * GRID;
}

/**
 * Layered layout: a node sits one layer after its furthest producer; inside a layer nodes follow the average
 * place of their producers, which keeps most edges from crossing. Layers run along the main axis of the
 * orientation (x for `lr`, y for `tb`).
 */
export function autoLayout(
  document: PipelineDocument,
  contracts: ContractLookup,
  orientation: Orientation,
): Record<string, Point> {
  const order = topologicalOrder(document);
  const known = new Set(order);
  const producers = new Map<string, string[]>();
  for (const edge of edgesOf(document)) {
    if (!known.has(edge.fromNode) || !known.has(edge.toNode)) continue;
    const list = producers.get(edge.toNode) ?? [];
    list.push(edge.fromNode);
    producers.set(edge.toNode, list);
  }
  const layerOf = new Map<string, number>();
  for (const id of order) {
    let layer = 0;
    for (const producer of producers.get(id) ?? []) {
      const at = layerOf.get(producer);
      // A producer not yet placed is on a cycle: it does not push this node further.
      if (at !== undefined) layer = Math.max(layer, at + 1);
    }
    layerOf.set(id, layer);
  }
  const layers: string[][] = [];
  for (const id of order) {
    const layer = layerOf.get(id) ?? 0;
    (layers[layer] ??= []).push(id);
  }
  const pipeOf = new Map(document.nodes.map((node) => [node.id, node.pipe]));
  const sizeOf = (id: string) =>
    nodeSize(portCounts(contracts(pipeOf.get(id) ?? '')), orientation);
  const gap = GAP[orientation];
  const positions: Record<string, Point> = {};
  const crossCentre = new Map<string, number>();
  let main = 40;
  for (const layer of layers) {
    if (!layer?.length) continue;
    const rank = (id: string) => {
      const from = (producers.get(id) ?? [])
        .map((producer) => crossCentre.get(producer))
        .filter((value): value is number => value !== undefined);
      return from.length
        ? from.reduce((sum, value) => sum + value, 0) / from.length
        : Number.POSITIVE_INFINITY;
    };
    const ranked = layer
      .map((id, index) => ({ id, index, rank: rank(id) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index);
    let cross = 40;
    let thickness = 0;
    for (const { id } of ranked) {
      const size = sizeOf(id);
      const along = orientation === 'lr' ? size.h : size.w;
      // Keep a consumer level with its producers where there is room for it.
      const wanted = rank(id);
      if (Number.isFinite(wanted))
        cross = Math.max(cross, snap(wanted - along / 2));
      positions[id] =
        orientation === 'lr' ? { x: main, y: cross } : { x: cross, y: main };
      crossCentre.set(id, cross + along / 2);
      cross += along + gap.cross;
      thickness = Math.max(thickness, orientation === 'lr' ? size.w : size.h);
    }
    main += thickness + gap.main;
  }
  return positions;
}

/** The keys a node's position is stored under: `x`/`y` for the wide layout, `mx`/`my` for the small-screen one. */
const KEYS = { lr: ['x', 'y'], tb: ['mx', 'my'] } as const;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Positions for every node of the document in one orientation: the stored ones, and automatic ones for the
 * nodes the layout does not place (a new pipeline, a node added in the YAML, the first visit on a phone).
 */
export function resolvePositions(
  document: PipelineDocument,
  layout: PipelineLayout | null | undefined,
  contracts: ContractLookup,
  orientation: Orientation,
): Record<string, Point> {
  const [kx, ky] = KEYS[orientation];
  const stored: Record<string, Point> = {};
  for (const node of document.nodes) {
    const at = layout?.nodes?.[node.id];
    if (at && finite(at[kx]) && finite(at[ky]))
      stored[node.id] = { x: at[kx] as number, y: at[ky] as number };
  }
  if (Object.keys(stored).length === document.nodes.length) return stored;
  const automatic = autoLayout(document, contracts, orientation);
  if (!Object.keys(stored).length) return automatic;
  // Some nodes are placed by hand: put the others below everything, so nothing lands on top of a placed node.
  const floor =
    Math.max(...Object.values(stored).map((point) => point.y)) + 160;
  const top = Math.min(
    ...document.nodes
      .filter((node) => !stored[node.id])
      .map((node) => automatic[node.id].y),
  );
  for (const node of document.nodes)
    if (!stored[node.id])
      stored[node.id] = {
        x: automatic[node.id].x,
        y: snap(automatic[node.id].y - top + floor),
      };
  return stored;
}

/** Writes positions of one orientation into a layout, keeping the other orientation and any further keys. */
export function withPositions(
  layout: PipelineLayout | null | undefined,
  positions: Positions,
  orientation: Orientation,
): PipelineLayout {
  const [kx, ky] = KEYS[orientation];
  const nodes: Record<string, Record<string, number | string | boolean>> = {};
  for (const [id, point] of Object.entries(positions))
    nodes[id] = {
      ...layout?.nodes?.[id],
      [kx]: Math.round(point.x),
      [ky]: Math.round(point.y),
    };
  return {
    ...(layout?.extensions ? { extensions: layout.extensions } : {}),
    nodes,
  };
}

export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export function boundsOf(
  positions: Positions,
  sizeOf: (id: string) => Size,
): Bounds | undefined {
  const ids = Object.keys(positions);
  if (!ids.length) return undefined;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const id of ids) {
    const at = positions[id];
    const size = sizeOf(id);
    x1 = Math.min(x1, at.x);
    y1 = Math.min(y1, at.y);
    x2 = Math.max(x2, at.x + size.w);
    y2 = Math.max(y2, at.y + size.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/**
 * Below this a node's text is too small to read: the designer's "Fit" stops here and shows the start of the graph,
 * which then scrolls. Node text is sized so that at this zoom port names and node titles are at least 12px.
 */
export const READABLE_ZOOM = 0.9;

/** The zoom that would show `bounds` whole in a `w` × `h` canvas, before any clamping; 0 when there is no room. */
export function zoomToShow(
  bounds: Bounds | undefined,
  w: number,
  h: number,
  padding = 32,
): number {
  if (!bounds) return 1;
  return Math.max(
    0,
    Math.min(
      (w - padding * 2) / Math.max(bounds.w, 1),
      (h - padding * 2) / Math.max(bounds.h, 1),
    ),
  );
}

/**
 * Which way the graph should run in a `w` × `h` canvas: left to right while that shows all of it at a readable
 * zoom, else whichever of the two shows more of it (left to right on a tie).
 */
export function chooseOrientation(
  bounds: (orientation: Orientation) => Bounds | undefined,
  w: number,
  h: number,
  padding = 32,
  readable = READABLE_ZOOM,
): Orientation {
  const lr = zoomToShow(bounds('lr'), w, h, padding);
  if (lr >= readable) return 'lr';
  return zoomToShow(bounds('tb'), w, h, padding) > lr ? 'tb' : 'lr';
}

/**
 * The view that shows the whole pipeline, centred, never zoomed in past 100% nor out past `readable`. When even
 * `readable` cannot show all of it, the start of the graph (its sources, top-left) is shown.
 */
export function fitViewport(
  bounds: Bounds | undefined,
  w: number,
  h: number,
  padding = 32,
  readable = MIN_ZOOM,
): Viewport {
  if (!bounds || w <= 0 || h <= 0) return { x: 0, y: 0, zoom: 1 };
  const zoom = clampZoom(
    Math.max(
      readable,
      Math.min(
        1,
        (w - padding * 2) / Math.max(bounds.w, 1),
        (h - padding * 2) / Math.max(bounds.h, 1),
      ),
    ),
  );
  const place = (room: number, start: number, length: number) =>
    length * zoom + padding * 2 > room
      ? Math.round(padding - start * zoom)
      : Math.round((room - length * zoom) / 2 - start * zoom);
  return {
    zoom,
    x: place(w, bounds.x, bounds.w),
    y: place(h, bounds.y, bounds.h),
  };
}

/** Zooms about a point of the canvas (the cursor), so what is under it stays under it. */
export function zoomAt(view: Viewport, zoom: number, at: Point): Viewport {
  const next = clampZoom(zoom);
  const ratio = next / view.zoom;
  return {
    zoom: next,
    x: at.x - (at.x - view.x) * ratio,
    y: at.y - (at.y - view.y) * ratio,
  };
}
