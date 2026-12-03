import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  output,
  signal,
  untracked,
} from '@angular/core';
import type { PipeContract } from '../pipelines.models';

const FIT_PADDING = 48;
import {
  boundsOf,
  chooseOrientation,
  edgePath,
  fitViewport,
  READABLE_ZOOM,
  portAnchor,
  zoomAt,
  GRID,
  type Point,
  type Viewport,
} from '../graph/pipeline-layout';
import { portKey } from '../graph/problem-fixes';
import { parseSource, type PortRef } from '../graph/pipeline-graph';
import {
  PipelineNodeComponent,
  type NodeView,
  type PortView,
} from './pipeline-node.component';
import {
  PipelineDesignerStore,
  type PreviewTarget,
} from './pipeline-designer.store';

/** The drag payload of a pipe from the library. */
export const PIPE_DRAG_TYPE = 'application/x-datatug-pipe';

interface PortEnd extends PortRef {
  readonly direction: 'inputs' | 'outputs';
}

interface EdgeView {
  readonly id: string;
  readonly d: string;
  readonly selected: boolean;
  readonly severity?: 'error' | 'warning';
  readonly broken: boolean;
  readonly active: boolean;
  readonly label: string;
}

type Gesture =
  | { readonly kind: 'pan'; readonly start: Point; readonly view: Viewport }
  | { readonly kind: 'move'; readonly start: Point; readonly ids: string[] }
  | { readonly kind: 'marquee'; readonly start: Point }
  | { readonly kind: 'connect'; readonly start: Point; readonly from: PortEnd }
  | {
      readonly kind: 'pinch';
      readonly distance: number;
      readonly view: Viewport;
    };

const CLICK_SLOP = 4;

/**
 * The canvas of the designer: nodes as HTML (text, focus and ARIA come for free), connections as SVG under
 * them, one transformed "world" for pan and zoom. Everything a gesture changes while it lasts (the drag
 * distance, the rubber band, the viewport) is a signal written at most once per animation frame; the document
 * changes once, when the gesture ends.
 */
@Component({
  selector: 'sneat-datatug-pipeline-canvas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PipelineNodeComponent],
  host: {
    role: 'application',
    tabindex: '-1',
    'aria-roledescription': 'pipeline canvas',
    '[attr.aria-label]': 'canvasLabel()',
    '[class.connecting]': '!!pending() || !!rubber()',
    '[class.panning]': 'panning()',
    '(pointerdown)': 'onPointerDown($event)',
    '(pointermove)': 'onPointerMove($event)',
    '(pointerup)': 'onPointerUp($event)',
    '(pointercancel)': 'onPointerUp($event)',
    '(wheel)': 'onWheel($event)',
    '(keydown)': 'onKeyDown($event)',
    '(focusin)': 'onFocusIn($event)',
    '(dragover)': 'onDragOver($event)',
    '(drop)': 'onDrop($event)',
  },
  template: `
    <div class="world" [style.transform]="worldTransform()">
      <svg class="edges" aria-hidden="true">
        @for (edge of edgeViews(); track edge.id) {
          <path class="hit" [attr.d]="edge.d" [attr.data-edge]="edge.id" />
          <path
            class="edge"
            [class.sel]="edge.selected"
            [class.broken]="edge.broken"
            [class.active]="edge.active"
            [attr.data-severity]="edge.severity"
            [attr.data-testid]="'edge-' + edge.id"
            [attr.d]="edge.d"
          />
        }
        @if (rubber(); as line) {
          <path class="edge rubber" [class.no]="line.blocked" [attr.d]="line.d" />
        }
      </svg>
      @for (node of nodeViews(); track node.id) {
        <sneat-datatug-pipeline-node
          [view]="node"
          [orientation]="store.orientation()"
          [style.transform]="place(node.id)"
          [class.moving]="isMoving(node.id)"
        />
      }
    </div>
    @if (marquee(); as box) {
      <div
        class="marquee"
        [style.left.px]="box.x"
        [style.top.px]="box.y"
        [style.width.px]="box.w"
        [style.height.px]="box.h"
      ></div>
    }
    @if (hint(); as text) {
      <div class="hint" [class.no]="hintBlocked()" role="status">{{ text }}</div>
    }
    @if (!nodeViews().length) {
      <div class="empty">
        <h2>Start with a source</h2>
        <p>
          Add a pipe from the library: drag it here, or press Enter on it.
          A DataTug query is a good first node.
        </p>
      </div>
    }
    <div class="controls" role="toolbar" aria-label="Canvas view">
      <button type="button" (click)="zoomBy(1.25)" aria-label="Zoom in" title="Zoom in (+)">+</button>
      <button type="button" class="pct" (click)="resetZoom()" data-testid="canvas-zoom" aria-label="Reset zoom to 100%" title="Reset zoom (0)">
        {{ zoomPercent() }}%
      </button>
      <button type="button" (click)="zoomBy(0.8)" aria-label="Zoom out" title="Zoom out (-)">−</button>
      <button type="button" (click)="fit()" aria-label="Fit the pipeline in view" title="Fit in view (F)" data-testid="canvas-fit">
        Fit
      </button>
    </div>
  `,
  styleUrl: './pipeline-canvas.component.scss',
})
export class PipelineCanvasComponent {
  protected readonly store = inject(PipelineDesignerStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** A port's record counter was activated: its preview is being read. */
  readonly previewOpened = output<PreviewTarget>();

  readonly viewport = signal<Viewport>({ x: 0, y: 0, zoom: 1 });
  private readonly size = signal({ w: 0, h: 0 });
  /** How far the selected nodes are dragged, in world units. */
  private readonly dragBy = signal<Point | undefined>(undefined);
  private readonly dragIds = signal<ReadonlySet<string>>(new Set());
  /** A connection started with a click or Enter, waiting for its other end. */
  protected readonly pending = signal<PortEnd | undefined>(undefined);
  private readonly rubberEnd = signal<Point | undefined>(undefined);
  private readonly rubberFrom = signal<PortEnd | undefined>(undefined);
  protected readonly marquee = signal<
    { x: number; y: number; w: number; h: number } | undefined
  >(undefined);
  protected readonly panning = signal(false);
  private readonly hoverReason = signal('');
  private readonly flash = signal('');

  private gesture: Gesture | undefined;
  private readonly pointers = new Map<number, Point>();
  private frame = 0;
  private lastMove: PointerEvent | undefined;
  private fitted = false;
  private flashTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly worldTransform = computed(() => {
    const view = this.viewport();
    return `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
  });

  protected readonly zoomPercent = computed(() =>
    Math.round(this.viewport().zoom * 100),
  );

  protected readonly canvasLabel = computed(() => {
    const nodes = this.store.document().nodes.length;
    return `Pipeline canvas, ${nodes} node${nodes === 1 ? '' : 's'}. Tab moves between nodes and ports, arrow keys move a node, Enter on a port starts or ends a connection, Delete removes the selection.`;
  });

  /** Where the nodes are right now: their positions, plus the distance of a drag in progress. */
  private readonly livePositions = computed(() => {
    const positions = this.store.positions();
    const by = this.dragBy();
    if (!by) return positions;
    const ids = this.dragIds();
    const live: Record<string, Point> = { ...positions };
    for (const id of ids)
      if (live[id]) live[id] = { x: live[id].x + by.x, y: live[id].y + by.y };
    return live;
  });

  protected place(id: string): string {
    const at = this.livePositions()[id] ?? { x: 0, y: 0 };
    return `translate(${at.x}px, ${at.y}px)`;
  }

  protected isMoving(id: string): boolean {
    return !!this.dragBy() && this.dragIds().has(id);
  }

  private readonly connectFrom = computed(
    () => this.rubberFrom() ?? this.pending(),
  );

  protected readonly nodeViews = computed<readonly NodeView[]>(() => {
    const store = this.store;
    const document = store.document();
    const orientation = store.orientation();
    const selected = store.selectedNodes();
    const markers = store.markers();
    const run = store.runStateByNode();
    const from = this.connectFrom();
    const ports = store.portsByNode();
    const sizes = store.sizes();
    const consumed = new Set<string>();
    for (const edge of store.edges())
      if (edge.fromNode) consumed.add(`${edge.fromNode}|${edge.fromPort}`);
    const exposed = new Map<string, string[]>();
    for (const [name, source] of Object.entries(document.outputs ?? {})) {
      const parsed = parseSource(source);
      if (!parsed || parsed.external) continue;
      const key = `${parsed.node}|${parsed.port}`;
      exposed.set(key, [...(exposed.get(key) ?? []), name]);
    }
    return document.nodes.map((node): NodeView => {
      const contract = store.contractOf(node.pipe);
      const nodePorts = ports.get(node.id) ?? {
        inputs: [],
        outputs: [],
        known: false,
      };
      const counts = {
        inputs: nodePorts.inputs.length,
        outputs: nodePorts.outputs.length,
      };
      const status = run.get(node.id);
      const view = (
        direction: 'inputs' | 'outputs',
        index: number,
      ): PortView => {
        const port = nodePorts[direction][index];
        const anchor = portAnchor(counts, direction, index, orientation);
        const sources =
          direction === 'inputs' ? (node.inputs?.[port.name] ?? []) : [];
        const key = `${node.id}|${port.name}`;
        const outputs = direction === 'outputs' ? exposed.get(key) : undefined;
        const control =
          direction === 'outputs' ? node.outputs?.[port.name] : undefined;
        const discarded = !!control?.discard || control?.enabled === false;
        const external = sources.filter((s) => parseSource(s)?.external);
        const connected =
          direction === 'inputs'
            ? sources.length > 0
            : consumed.has(key) || !!outputs?.length;
        let connect: PortView['connect'];
        let reason: string | undefined;
        if (from) {
          if (from.node === node.id && from.port === port.name && from.direction === direction)
            connect = 'origin';
          else if (from.direction === direction) connect = 'blocked';
          else {
            const check =
              from.direction === 'outputs'
                ? store.check(from, { node: node.id, port: port.name })
                : store.check({ node: node.id, port: port.name }, from);
            connect = check.ok ? 'candidate' : 'blocked';
            if (!check.ok) reason = check.reason;
          }
        }
        const portStatus = status?.[direction]?.[port.name];
        const tag = outputs?.length
          ? `→ ${outputs.join(', ')}`
          : external.length
            ? `← ${external.join(', ')}`
            : discarded
              ? control?.discard
                ? 'discarded'
                : 'disabled'
              : undefined;
        const marker = markers.ports.get(portKey(node.id, direction, port.name));
        return {
          name: port.name,
          kind: port.kind,
          required: port.required,
          variadic: !!port.variadic,
          direction,
          x: anchor.x,
          y: anchor.y,
          connected,
          marker,
          tag,
          discarded,
          connect,
          reason,
          records: portStatus?.records,
          hasPreview: !!portStatus?.preview,
          label:
            `${direction === 'inputs' ? 'Input' : 'Output'} ${port.name} of ${node.id}, ${port.kind}, ` +
            `${port.required ? 'required' : 'optional'}` +
            (direction === 'inputs'
              ? sources.length
                ? `, reads ${sources.join(' and ')}`
                : ', not connected'
              : connected
                ? ', connected'
                : discarded
                  ? ', discarded'
                  : ', not connected') +
            (marker ? `. ${marker.messages.join(' ')}` : '') +
            (reason ? `. Cannot connect: ${reason}` : ''),
        };
      };
      const marker = markers.nodes.get(node.id);
      const size = sizes.get(node.id) ?? { w: 0, h: 0 };
      const title = contract?.title || contract?.id || node.pipe;
      const isSelected = selected.has(node.id);
      return {
        id: node.id,
        pipe: node.pipe,
        title,
        kind: contract?.kind ?? 'pipe',
        known: nodePorts.known,
        unsupported:
          contract && !contract.supported
            ? contract.unsupported || 'This host cannot run this pipe.'
            : undefined,
        w: size.w,
        h: size.h,
        selected: isSelected,
        marker,
        run: status,
        inputs: nodePorts.inputs.map((_, index) => view('inputs', index)),
        outputs: nodePorts.outputs.map((_, index) => view('outputs', index)),
        label:
          `Node ${node.id}, ${title}` +
          (isSelected ? ', selected' : '') +
          (marker
            ? `, ${marker.count} problem${marker.count === 1 ? '' : 's'}`
            : '') +
          (status ? `, ${status.state}` : ''),
      };
    });
  });

  private anchorOf(
    nodeId: string,
    direction: 'inputs' | 'outputs',
    portName: string,
    positions: Readonly<Record<string, Point>>,
  ): Point | undefined {
    const at = positions[nodeId];
    const ports = this.store.portsByNode().get(nodeId);
    if (!at || !ports) return undefined;
    const counts = {
      inputs: ports.inputs.length,
      outputs: ports.outputs.length,
    };
    const index = ports[direction].findIndex((port) => port.name === portName);
    if (index >= 0) {
      const anchor = portAnchor(counts, direction, index, this.store.orientation());
      return { x: at.x + anchor.x, y: at.y + anchor.y };
    }
    // A port the pipe does not have (a broken reference): the middle of that side of the node.
    const size = this.store.sizes().get(nodeId) ?? { w: 0, h: 0 };
    const lr = this.store.orientation() === 'lr';
    const far = direction === 'outputs';
    return lr
      ? { x: at.x + (far ? size.w : 0), y: at.y + size.h / 2 }
      : { x: at.x + size.w / 2, y: at.y + (far ? size.h : 0) };
  }

  protected readonly edgeViews = computed<readonly EdgeView[]>(() => {
    const positions = this.livePositions();
    const orientation = this.store.orientation();
    const selected = this.store.selectedEdge();
    const markers = this.store.markers().edges;
    const ports = this.store.portsByNode();
    const run = this.store.runStateByNode();
    const views: EdgeView[] = [];
    for (const edge of this.store.edges()) {
      if (!edge.fromNode || !edge.toNode) continue;
      const from = this.anchorOf(edge.fromNode, 'outputs', edge.fromPort, positions);
      const to = this.anchorOf(edge.toNode, 'inputs', edge.toPort, positions);
      if (!from || !to) continue;
      const known = ports
        .get(edge.fromNode)
        ?.outputs.some((port) => port.name === edge.fromPort);
      views.push({
        id: edge.id,
        d: edgePath(from, to, orientation),
        selected: edge.id === selected,
        severity: markers.get(edge.id)?.severity,
        broken: !known,
        active: run.get(edge.fromNode)?.state === 'running',
        label: `${edge.source} to ${edge.toNode}.${edge.toPort}`,
      });
    }
    return views;
  });

  protected readonly rubber = computed(() => {
    const from = this.rubberFrom();
    const end = this.rubberEnd();
    if (!from || !end) return undefined;
    const start = this.anchorOf(from.node, from.direction, from.port, this.livePositions());
    if (!start) return undefined;
    const orientation = this.store.orientation();
    return {
      d:
        from.direction === 'outputs'
          ? edgePath(start, end, orientation)
          : edgePath(end, start, orientation),
      blocked: !!this.hoverReason(),
    };
  });

  protected readonly hintBlocked = computed(
    () => !!this.hoverReason() || !!this.flash(),
  );

  protected readonly hint = computed(() => {
    if (this.flash()) return this.flash();
    if (this.hoverReason()) return this.hoverReason();
    const pending = this.pending();
    if (pending)
      return pending.direction === 'outputs'
        ? `Connecting ${pending.node}.${pending.port}: choose an input. Escape cancels.`
        : `Connecting to ${pending.node}.${pending.port}: choose an output. Escape cancels.`;
    return '';
  });

  constructor() {
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => this.measure());
    afterNextRender(() => {
      this.measure();
      observer?.observe(this.host);
    });
    inject(DestroyRef).onDestroy(() => {
      observer?.disconnect();
      cancelAnimationFrame(this.frame);
      clearTimeout(this.flashTimer);
    });
    // The first time a pipeline is on a canvas that has a size, show all of it.
    effect(() => {
      const ready = this.store.phase() === 'ready';
      const { w, h } = this.size();
      if (!ready) {
        this.fitted = false;
        return;
      }
      if (this.fitted || !w || !h) return;
      this.fitted = true;
      untracked(() => this.fit(true));
    });
  }

  private measure(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const current = this.size();
    if (w !== current.w || h !== current.h) this.size.set({ w, h });
  }

  // ---------------------------------------------------------------- view

  /**
   * Shows the whole pipeline, never below a readable zoom. With `choose` (first open) a wide screen also picks the
   * way the graph runs: left to right while that is readable, else top to bottom when that shows more of it.
   */
  fit(choose = false): void {
    const { w, h } = this.size();
    if (choose && !this.store.compact() && w && h)
      this.store.orientation.set(
        chooseOrientation((o) => this.store.boundsFor(o), w, h, FIT_PADDING),
      );
    const sizes = this.store.sizes();
    const bounds = boundsOf(
      this.store.positions(),
      (id) => sizes.get(id) ?? { w: 0, h: 0 },
    );
    this.viewport.set(fitViewport(bounds, w, h, FIT_PADDING, READABLE_ZOOM));
  }

  /** Arrange: lays the nodes out the way that reads best in this canvas, then shows them. */
  arrange(): void {
    const { w, h } = this.size();
    if (!this.store.compact() && w && h)
      this.store.orientation.set(
        chooseOrientation((o) => this.store.boundsFor(o, true), w, h, FIT_PADDING),
      );
    this.store.autoLayout();
    this.fit();
  }

  zoomBy(factor: number): void {
    const { w, h } = this.size();
    this.viewport.update((view) =>
      zoomAt(view, view.zoom * factor, { x: w / 2, y: h / 2 }),
    );
  }

  resetZoom(): void {
    const { w, h } = this.size();
    this.viewport.update((view) => zoomAt(view, 1, { x: w / 2, y: h / 2 }));
  }

  /** Brings a node into view (a problem or a log line was clicked) and focuses it. */
  reveal(nodeId: string): void {
    this.bringIntoView(nodeId);
    this.nodeElement(nodeId)?.focus({ preventScroll: true });
  }

  /** Pans (at the same zoom) so that a node is wholly visible; a node already in view stays where it is. */
  private bringIntoView(nodeId: string): void {
    const at = this.store.positions()[nodeId];
    const size = this.store.sizes().get(nodeId);
    if (!at || !size) return;
    const { w, h } = this.size();
    const view = this.viewport();
    const left = at.x * view.zoom + view.x;
    const top = at.y * view.zoom + view.y;
    const inView =
      left >= 0 &&
      top >= 0 &&
      left + size.w * view.zoom <= w &&
      top + size.h * view.zoom <= h;
    if (!inView)
      this.viewport.set({
        zoom: view.zoom,
        x: Math.round(w / 2 - (at.x + size.w / 2) * view.zoom),
        y: Math.round(h / 2 - (at.y + size.h / 2) * view.zoom),
      });
  }

  /** The middle of what is visible, in world units: where a pipe added without a place goes. */
  visibleCentre(): Point {
    const { w, h } = this.size();
    return this.toWorld({ x: w / 2, y: h / 2 });
  }

  private nodeElement(id: string): HTMLElement | null {
    return this.host.querySelector<HTMLElement>(
      `[data-node="${CSS.escape(id)}"]`,
    );
  }

  private local(event: { clientX: number; clientY: number }): Point {
    const rect = this.host.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private toWorld(point: Point): Point {
    const view = this.viewport();
    return {
      x: (point.x - view.x) / view.zoom,
      y: (point.y - view.y) / view.zoom,
    };
  }

  // ---------------------------------------------------------------- what is under the pointer

  private portAt(target: EventTarget | null): PortEnd | undefined {
    const element = (target as Element | null)?.closest?.('[data-port]');
    const node = element?.closest('[data-node]');
    if (!element || !node) return undefined;
    return {
      node: node.getAttribute('data-node') as string,
      port: element.getAttribute('data-port') as string,
      direction: element.getAttribute('data-dir') as 'inputs' | 'outputs',
    };
  }

  private nodeAt(target: EventTarget | null): string | undefined {
    return (
      (target as Element | null)
        ?.closest?.('[data-node]')
        ?.getAttribute('data-node') ?? undefined
    );
  }

  private say(message: string): void {
    this.flash.set(message);
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.flash.set(''), 5000);
  }

  // ---------------------------------------------------------------- connecting

  /** Connects two ends given in either order; says why when it cannot. */
  private join(a: PortEnd, b: PortEnd): boolean {
    if (a.direction === b.direction) {
      this.say(
        a.direction === 'outputs'
          ? 'Connect an output to an input, not to another output.'
          : 'Connect an input to an output, not to another input.',
      );
      return false;
    }
    const [from, to] = a.direction === 'outputs' ? [a, b] : [b, a];
    const check = this.store.connect(from, to);
    if (!check.ok) this.say(check.reason);
    else this.flash.set('');
    return check.ok;
  }

  /** A click or Enter on a port: start a connection, or end the one that is waiting. */
  private activatePort(port: PortEnd): void {
    const pending = this.pending();
    if (pending) {
      this.pending.set(undefined);
      if (
        pending.node === port.node &&
        pending.port === port.port &&
        pending.direction === port.direction
      )
        return;
      this.join(pending, port);
      return;
    }
    this.pending.set(port);
    // An input that is already fed: select that connection, so Delete removes it.
    if (port.direction === 'inputs') {
      const edge = this.store
        .edges()
        .find((e) => e.toNode === port.node && e.toPort === port.port);
      if (edge) this.store.selectEdge(edge.id);
    }
  }

  private openPreview(port: PortEnd): void {
    const target: PreviewTarget = {
      node: port.node,
      port: port.port,
      direction: port.direction,
    };
    void this.store.openPreview(target);
    this.previewOpened.emit(target);
  }

  // ---------------------------------------------------------------- pointer

  protected onPointerDown(event: PointerEvent): void {
    const target = event.target as Element;
    if (target.closest('.controls')) return;
    this.pointers.set(event.pointerId, this.local(event));
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.dragBy.set(undefined);
      this.gesture = {
        kind: 'pinch',
        distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        view: this.viewport(),
      };
      return;
    }
    if (event.button !== 0) return;
    const start = this.local(event);
    const port = this.portAt(target);
    if (port) {
      if (target.closest('[data-preview]')) {
        this.openPreview(port);
        this.pointers.delete(event.pointerId);
        return;
      }
      this.gesture = { kind: 'connect', start, from: port };
      this.capture(event);
      return;
    }
    const nodeId = this.nodeAt(target);
    if (nodeId) {
      if (event.shiftKey || event.metaKey || event.ctrlKey)
        this.store.toggleSelected(nodeId);
      else if (!this.store.selectedNodes().has(nodeId))
        this.store.select([nodeId]);
      const ids = [...this.store.selectedNodes()];
      if (ids.includes(nodeId)) {
        this.gesture = { kind: 'move', start, ids };
        this.dragIds.set(new Set(ids));
      }
      this.capture(event);
      return;
    }
    const edge = target.closest('[data-edge]')?.getAttribute('data-edge');
    if (edge) {
      this.store.selectEdge(edge);
      this.host.focus({ preventScroll: true });
      return;
    }
    this.gesture = event.shiftKey
      ? { kind: 'marquee', start }
      : { kind: 'pan', start, view: this.viewport() };
    this.capture(event);
  }

  private capture(event: PointerEvent): void {
    try {
      this.host.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer has nothing to capture.
    }
  }

  protected onPointerMove(event: PointerEvent): void {
    if (!this.pointers.has(event.pointerId)) return;
    this.pointers.set(event.pointerId, this.local(event));
    if (!this.gesture) return;
    this.lastMove = event;
    // One update per frame, however many pointer events the frame holds.
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (this.lastMove) this.applyMove(this.lastMove);
      });
  }

  private applyMove(event: PointerEvent): void {
    const gesture = this.gesture;
    if (!gesture) return;
    const at = this.local(event);
    switch (gesture.kind) {
      case 'pinch': {
        const [a, b] = [...this.pointers.values()];
        if (!a || !b) return;
        const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        this.viewport.set(
          zoomAt(
            gesture.view,
            (gesture.view.zoom * distance) / gesture.distance,
            { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          ),
        );
        return;
      }
      case 'pan':
        if (!this.moved(gesture.start, at)) return;
        this.panning.set(true);
        this.viewport.set({
          zoom: gesture.view.zoom,
          x: gesture.view.x + at.x - gesture.start.x,
          y: gesture.view.y + at.y - gesture.start.y,
        });
        return;
      case 'move': {
        if (!this.dragBy() && !this.moved(gesture.start, at)) return;
        const zoom = this.viewport().zoom;
        this.dragBy.set({
          x: (at.x - gesture.start.x) / zoom,
          y: (at.y - gesture.start.y) / zoom,
        });
        return;
      }
      case 'marquee':
        this.marquee.set({
          x: Math.min(gesture.start.x, at.x),
          y: Math.min(gesture.start.y, at.y),
          w: Math.abs(at.x - gesture.start.x),
          h: Math.abs(at.y - gesture.start.y),
        });
        return;
      case 'connect': {
        if (!this.rubberFrom() && !this.moved(gesture.start, at)) return;
        this.pending.set(undefined);
        this.rubberFrom.set(gesture.from);
        this.rubberEnd.set(this.toWorld(at));
        const over = this.portAt(
          document.elementFromPoint(event.clientX, event.clientY),
        );
        this.hoverReason.set(over ? this.whyNot(gesture.from, over) : '');
        return;
      }
    }
  }

  private whyNot(a: PortEnd, b: PortEnd): string {
    if (a.node === b.node && a.port === b.port && a.direction === b.direction)
      return '';
    if (a.direction === b.direction)
      return a.direction === 'outputs'
        ? 'Connect an output to an input.'
        : 'Connect an input to an output.';
    const [from, to] = a.direction === 'outputs' ? [a, b] : [b, a];
    const check = this.store.check(from, to);
    return check.ok ? '' : check.reason;
  }

  private moved(a: Point, b: Point): boolean {
    return Math.hypot(a.x - b.x, a.y - b.y) > CLICK_SLOP;
  }

  protected onPointerUp(event: PointerEvent): void {
    if (!this.pointers.delete(event.pointerId)) return;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const gesture = this.gesture;
    this.gesture = undefined;
    this.lastMove = undefined;
    if (!gesture) return;
    const at = this.local(event);
    switch (gesture.kind) {
      case 'pinch':
        this.pointers.clear();
        return;
      case 'pan':
        this.panning.set(false);
        if (!this.moved(gesture.start, at)) {
          this.store.clearSelection();
          this.pending.set(undefined);
        }
        return;
      case 'move': {
        const zoom = this.viewport().zoom;
        const dx = (at.x - gesture.start.x) / zoom;
        const dy = (at.y - gesture.start.y) / zoom;
        const dragged = !!this.dragBy();
        this.dragBy.set(undefined);
        this.dragIds.set(new Set());
        if (dragged && event.type !== 'pointercancel')
          this.store.moveNodes(gesture.ids, dx, dy);
        return;
      }
      case 'marquee': {
        const box = this.marquee();
        this.marquee.set(undefined);
        if (!box) return;
        const a = this.toWorld({ x: box.x, y: box.y });
        const b = this.toWorld({ x: box.x + box.w, y: box.y + box.h });
        const positions = this.store.positions();
        const sizes = this.store.sizes();
        this.store.select(
          Object.keys(positions).filter((id) => {
            const p = positions[id];
            const s = sizes.get(id) ?? { w: 0, h: 0 };
            return p.x < b.x && p.x + s.w > a.x && p.y < b.y && p.y + s.h > a.y;
          }),
        );
        return;
      }
      case 'connect': {
        const dragged = !!this.rubberFrom();
        this.rubberFrom.set(undefined);
        this.rubberEnd.set(undefined);
        this.hoverReason.set('');
        if (event.type === 'pointercancel') return;
        if (!dragged) {
          this.activatePort(gesture.from);
          return;
        }
        const over = this.portAt(
          document.elementFromPoint(event.clientX, event.clientY),
        );
        if (over) this.join(gesture.from, over);
        return;
      }
    }
  }

  protected onWheel(event: WheelEvent): void {
    event.preventDefault();
    const at = this.local(event);
    if (event.ctrlKey || event.metaKey) {
      this.viewport.update((view) =>
        zoomAt(view, view.zoom * Math.exp(-event.deltaY * 0.0015), at),
      );
      return;
    }
    this.viewport.update((view) => ({
      zoom: view.zoom,
      x: view.x - event.deltaX,
      y: view.y - event.deltaY,
    }));
  }

  // ---------------------------------------------------------------- keyboard

  protected onFocusIn(event: FocusEvent): void {
    const target = event.target as Element;
    // The canvas never scrolls (overflow: clip): a node or port that gets focus is panned into view instead.
    const focusedNode = target.closest?.('[data-node]');
    if (focusedNode && !this.gesture)
      this.bringIntoView(focusedNode.getAttribute('data-node') as string);
    // Keyboard focus on a node selects it, so the inspector shows what the arrow keys will move.
    if (
      target.matches?.('[data-node]') &&
      target.matches(':focus-visible') &&
      !this.gesture
    ) {
      const id = target.getAttribute('data-node') as string;
      if (!this.store.selectedNodes().has(id)) this.store.select([id]);
    }
  }

  protected onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (target.closest('.controls')) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    const port = this.portAt(target);
    if (mod && key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.store.redo();
      else this.store.undo();
      return;
    }
    if (mod && key.toLowerCase() === 'y') {
      event.preventDefault();
      this.store.redo();
      return;
    }
    if (mod && key.toLowerCase() === 'a') {
      event.preventDefault();
      this.store.selectAll();
      return;
    }
    if (mod) return;
    switch (key) {
      case 'Enter':
      case ' ':
        if (port) {
          event.preventDefault();
          if (event.shiftKey && this.store.run()) this.openPreview(port);
          else this.activatePort(port);
        } else {
          const id = this.nodeAt(target);
          if (!id) return;
          event.preventDefault();
          if (event.shiftKey) this.store.toggleSelected(id);
          else this.store.select([id]);
        }
        return;
      case 'Escape':
        if (this.pending()) this.pending.set(undefined);
        else this.store.clearSelection();
        this.flash.set('');
        return;
      case 'Delete':
      case 'Backspace':
        event.preventDefault();
        this.store.deleteSelection();
        this.host.focus({ preventScroll: true });
        return;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        const ids = [...this.store.selectedNodes()];
        if (!ids.length || port) return;
        event.preventDefault();
        const step = GRID * (event.shiftKey ? 8 : 2);
        const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
        const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
        this.store.moveNodes(ids, dx, dy, `nudge:${ids.join(',')}`);
        return;
      }
      case '+':
      case '=':
        this.zoomBy(1.25);
        return;
      case '-':
        this.zoomBy(0.8);
        return;
      case '0':
        this.resetZoom();
        return;
      case 'f':
      case 'F':
        this.fit();
        return;
    }
  }

  // ---------------------------------------------------------------- drop from the library

  protected onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes(PIPE_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  protected onDrop(event: DragEvent): void {
    const ref = event.dataTransfer?.getData(PIPE_DRAG_TYPE);
    if (!ref) return;
    event.preventDefault();
    const contract = this.store.contractOf(ref);
    if (!contract?.supported) return;
    this.addAt(contract, this.toWorld(this.local(event)));
  }

  addAt(contract: PipeContract, at: Point): void {
    const id = this.store.addPipe(contract, at);
    // Wait for the node to be drawn, then put the keyboard on it.
    requestAnimationFrame(() =>
      this.nodeElement(id)?.focus({ preventScroll: true }),
    );
  }
}
