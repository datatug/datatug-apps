import { Injectable, computed, inject, signal } from '@angular/core';
import {
  EmptyError,
  Observable,
  Subject,
  firstValueFrom,
  takeUntil,
} from 'rxjs';
import {
  PipelineApiError,
  PipelinesApiService,
  toPipelineApiError,
  type PipelinesContext,
} from '../pipelines-api.service';
import {
  isTerminal,
  type LogEntry,
  type NodeDocument,
  type NodeStatus,
  type PipeContract,
  type PipeLibrary,
  type Pipeline,
  type PipelineDocument,
  type PipelineLayout,
  type PortContract,
  type PortPreview,
  type Problem,
  type RunStatus,
  type Validation,
} from '../pipelines.models';
import {
  EMPTY_DOCUMENT,
  addNode,
  checkConnection,
  connect,
  disconnect,
  edgesOf,
  findNode,
  nodeIdError,
  parseSource,
  removeNodes,
  renameNode,
  setOutputControl,
  setParameter,
  setPipelineOutput,
  setPipelineParameter,
  uniqueOutputName,
  type ConnectionCheck,
  type GraphEdge,
  type PortRef,
} from '../graph/pipeline-graph';
import { History } from '../graph/pipeline-history';
import {
  autoLayout,
  boundsOf,
  nodeSize,
  resolvePositions,
  snap,
  withPositions,
  type Bounds,
  type Orientation,
  type Point,
  type Size,
} from '../graph/pipeline-layout';
import {
  problemFixes,
  problemMarkers,
  type ProblemFix,
} from '../graph/problem-fixes';

export const VALIDATE_DEBOUNCE_MS = 350;
export const AUTOSAVE_DEBOUNCE_MS = 1200;
export const LAYOUT_DEBOUNCE_MS = 600;
const POLL_WAIT_SECONDS = 20;

interface Snapshot {
  readonly document: PipelineDocument;
  readonly layout: PipelineLayout;
}

export type DesignerPhase = 'idle' | 'loading' | 'ready' | 'error';

export type SaveState =
  /** What is on the server is what is on the canvas, and it is valid. */
  | 'saved'
  /** What is on the server is what is on the canvas, kept as a draft. */
  | 'draft'
  | 'unsaved'
  | 'saving'
  | 'conflict'
  | 'read-only'
  | 'failed';

export interface ListedProblem {
  readonly problem: Problem;
  /** One-click fixes, the most likely first; empty when none is unambiguous. */
  readonly fixes: readonly ProblemFix[];
}

export interface PreviewTarget {
  readonly node?: string;
  readonly port: string;
  readonly direction: 'inputs' | 'outputs';
}

export interface PreviewState {
  readonly target: PreviewTarget;
  readonly loading: boolean;
  readonly preview?: PortPreview;
  readonly error?: string;
  /** Rows are never sent to an agent acting through the API. */
  readonly refused?: boolean;
}

/** The ports a node shows: those of its pipe, or (for a pipe this host does not know) those its mappings name. */
export interface NodePorts {
  readonly inputs: readonly PortContract[];
  readonly outputs: readonly PortContract[];
  readonly known: boolean;
}

function projectPipeAliases(pipe: PipeContract): string[] {
  const match = /(?:^|\/)pipes\/([^/]+)$/.exec(pipe.ref);
  return match
    ? [`./pipes/${match[1]}`, `../../pipes/${match[1]}`, `pipes/${match[1]}`]
    : [];
}

function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** JSON with the keys of every object in order, so two documents that say the same compare equal. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : item,
  );
}

function sameDocument(a: PipelineDocument, b: PipelineDocument): boolean {
  return a === b || canonicalJson(a) === canonicalJson(b);
}

/** An agent that knows drafts says so; an older one keeps an invalid pipeline as it is, which is the same thing. */
function isDraft(pipeline: Pipeline): boolean {
  return pipeline.draft ?? (!!pipeline.validation && !pipeline.validation.ok);
}

/**
 * The state of one open pipeline in the designer: the document and its layout, undo/redo, selection, live
 * validation, saving (drafts while editing, a strict save on request) and the current run. Provided by the
 * designer page, so it lives and dies with it. All state is signals: the page is zoneless.
 */
@Injectable()
export class PipelineDesignerStore {
  private readonly api = inject(PipelinesApiService);
  private readonly gone$ = new Subject<void>();
  private context: PipelinesContext | undefined;
  private history = new History<Snapshot>({
    document: EMPTY_DOCUMENT,
    layout: {},
  });
  private validateTimer: ReturnType<typeof setTimeout> | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private destroyed = false;
  private openSeq = 0;
  private layoutTimer: ReturnType<typeof setTimeout> | undefined;
  private validateSeq = 0;
  private saveQueue: Promise<unknown> = Promise.resolve();
  private runToken = 0;
  /** What the server holds, to tell an unsaved edit from a saved one. */
  private savedDocument: PipelineDocument = EMPTY_DOCUMENT;
  private savedLayout: PipelineLayout = {};

  readonly pipelineId = signal('');
  readonly phase = signal<DesignerPhase>('idle');
  readonly loadError = signal<PipelineApiError | undefined>(undefined);
  readonly library = signal<PipeLibrary | undefined>(undefined);
  readonly libraryError = signal('');
  readonly document = signal<PipelineDocument>(EMPTY_DOCUMENT);
  readonly layout = signal<PipelineLayout>({});
  readonly yaml = signal('');
  /** The YAML on the server could not be parsed: the canvas has nothing to draw. */
  readonly unparsable = signal(false);
  readonly hash = signal('');
  readonly orientation = signal<Orientation>('lr');
  /** A phone: the graph always runs top to bottom, the designer does not choose. */
  readonly compact = signal(false);
  readonly selectedNodes = signal<ReadonlySet<string>>(new Set());
  readonly selectedEdge = signal<string | undefined>(undefined);
  readonly validation = signal<Validation | undefined>(undefined);
  readonly validating = signal(false);
  readonly validationError = signal('');
  readonly canUndo = signal(false);
  readonly canRedo = signal(false);
  private readonly dirtyDocument = signal(false);
  private readonly saving = signal(false);
  private readonly persistedDraft = signal(false);
  readonly readOnly = signal(false);
  readonly conflict = signal(false);
  readonly saveError = signal('');
  /** The findings of a strict save the server refused: the pipeline stays a draft. */
  readonly saveRefused = signal(false);
  /** A short message for the screen reader (and the status line): what the last action did. */
  readonly announcement = signal('');

  readonly run = signal<RunStatus | undefined>(undefined);
  readonly runStarting = signal(false);
  readonly runError = signal<PipelineApiError | undefined>(undefined);
  /** The run was started but could not be followed (the agent stopped answering): why, until checked again. */
  readonly runLost = signal('');
  readonly logs = signal<readonly LogEntry[]>([]);
  readonly logsDropped = signal(false);
  private logsNext = 0;
  readonly preview = signal<PreviewState | undefined>(undefined);

  private readonly contractsByRef = computed(() => {
    const byRef = new Map<string, PipeContract>();
    const library = this.library();
    if (!library) return byRef;
    for (const pipe of [...library.std, ...library.builtin, ...library.project]) {
      byRef.set(pipe.ref, pipe);
      if (pipe.source === 'project')
        for (const alias of projectPipeAliases(pipe))
          if (!byRef.has(alias)) byRef.set(alias, pipe);
    }
    return byRef;
  });

  readonly contractOf = (ref: string): PipeContract | undefined =>
    this.contractsByRef().get(ref);

  readonly edges = computed<readonly GraphEdge[]>(() =>
    edgesOf(this.document()),
  );

  readonly positions = computed<Readonly<Record<string, Point>>>(() =>
    resolvePositions(
      this.document(),
      this.layout(),
      this.contractOf,
      this.orientation(),
    ),
  );

  readonly portsByNode = computed(() => {
    const result = new Map<string, NodePorts>();
    const document = this.document();
    const read = new Map<string, Set<string>>();
    for (const edge of this.edges())
      if (edge.fromNode) {
        const set = read.get(edge.fromNode) ?? new Set<string>();
        set.add(edge.fromPort);
        read.set(edge.fromNode, set);
      }
    for (const node of document.nodes) {
      const contract = this.contractOf(node.pipe);
      if (contract) {
        result.set(node.id, {
          inputs: contract.inputs,
          outputs: contract.outputs,
          known: true,
        });
        continue;
      }
      const guess = (name: string): PortContract => ({
        name,
        kind: 'records',
        required: false,
      });
      result.set(node.id, {
        inputs: Object.keys(node.inputs ?? {}).map(guess),
        outputs: [
          ...new Set([
            ...(read.get(node.id) ?? []),
            ...Object.keys(node.outputs ?? {}),
          ]),
        ].map(guess),
        known: false,
      });
    }
    return result;
  });

  readonly sizes = computed(() => {
    const sizes = new Map<string, Size>();
    const orientation = this.orientation();
    for (const [id, ports] of this.portsByNode())
      sizes.set(
        id,
        nodeSize(
          { inputs: ports.inputs.length, outputs: ports.outputs.length },
          orientation,
        ),
      );
    return sizes;
  });

  readonly problems = computed<readonly ListedProblem[]>(() => {
    const validation = this.validation();
    if (!validation) return [];
    const document = this.document();
    // `W_DRAFT` says the stored pipeline is a draft: that is the save state in the bar, not a finding to fix.
    return [...validation.errors, ...validation.warnings]
      .filter((problem) => problem.code !== 'W_DRAFT')
      .map((problem) => ({
        problem,
        fixes: problemFixes(problem, document, this.contractOf),
      }));
  });

  readonly errorCount = computed(
    () => this.problems().filter((p) => p.problem.severity === 'error').length,
  );
  readonly warningCount = computed(
    () => this.problems().filter((p) => p.problem.severity !== 'error').length,
  );

  readonly markers = computed(() =>
    problemMarkers(
      this.problems().map((listed) => listed.problem),
      this.document(),
      this.contractOf,
    ),
  );

  /** Edits on the canvas that the agent does not hold yet (whether or not a save is on its way). */
  readonly unsavedEdits = computed(() => this.dirtyDocument());

  readonly saveState = computed<SaveState>(() => {
    if (this.conflict()) return 'conflict';
    if (this.saving()) return 'saving';
    if (this.readOnly()) return 'read-only';
    if (this.saveError()) return 'failed';
    if (this.dirtyDocument()) return 'unsaved';
    return this.persistedDraft() ? 'draft' : 'saved';
  });

  readonly selectedNode = computed<NodeDocument | undefined>(() => {
    const selected = this.selectedNodes();
    if (selected.size !== 1) return undefined;
    return findNode(this.document(), [...selected][0]);
  });

  readonly runStateByNode = computed(() => {
    const byNode = new Map<string, NodeStatus>();
    for (const node of this.run()?.nodes ?? []) byNode.set(node.id, node);
    return byNode;
  });

  readonly running = computed(() => {
    const run = this.run();
    return (
      this.runStarting() ||
      (!!run && !isTerminal(run.state) && !this.runLost())
    );
  });

  // ---------------------------------------------------------------- lifecycle

  /**
   * The designer is left. Reads and runs being followed stop; edits that were waiting for their autosave are sent
   * now (a save already on its way completes): leaving never drops work the agent could still take.
   */
  destroy(): void {
    this.destroyed = true;
    this.gone$.next();
    this.runToken++;
    clearTimeout(this.validateTimer);
    if (this.context && this.unsavedWork()) void this.flush();
    else {
      clearTimeout(this.saveTimer);
      clearTimeout(this.layoutTimer);
    }
  }

  /**
   * Work the agent does not hold: edits not saved yet (or being saved), a save that failed, edits held back by a
   * conflict or a read-only agent, positions not kept yet.
   */
  unsavedWork(): boolean {
    return (
      this.dirtyDocument() ||
      this.saving() ||
      this.conflict() ||
      !!this.saveError() ||
      !sameJson(this.layout(), this.savedLayout)
    );
  }

  /**
   * Sends what is waiting now instead of after the debounce: the document as a draft, then the positions. True
   * when nothing is left unsaved; false when the agent cannot take it (a conflict, a read-only agent, a failure).
   */
  async flush(): Promise<boolean> {
    clearTimeout(this.saveTimer);
    clearTimeout(this.layoutTimer);
    if (this.conflict() || this.readOnly()) return !this.unsavedWork();
    if (this.dirtyDocument() || this.saveError()) await this.saveDraft();
    await this.saveQueue;
    if (!this.dirtyDocument() && !this.conflict()) await this.saveLayoutNow();
    return !this.unsavedWork();
  }

  /** A read for the screen: dropped when the designer is left (it resolves as "gone"). */
  private call<T>(request: Observable<T>): Promise<T> {
    if (this.destroyed) return Promise.reject(new EmptyError());
    return firstValueFrom(request.pipe(takeUntil(this.gone$)));
  }

  /** A write: it completes even when the designer is left meanwhile, so the edits it carries are kept. */
  private persist<T>(request: Observable<T>): Promise<T> {
    return firstValueFrom(request);
  }

  /** Opens a pipeline: the library and the pipeline are read together; either failing is shown. */
  async open(context: PipelinesContext, pipelineId: string): Promise<void> {
    // Another pipeline in the same designer: what is waiting for the one on screen is sent to it first.
    if (this.context && this.pipelineId() && this.pipelineId() !== pipelineId && this.unsavedWork())
      await this.flush();
    clearTimeout(this.saveTimer);
    clearTimeout(this.layoutTimer);
    clearTimeout(this.validateTimer);
    const seq = ++this.openSeq;
    this.context = context;
    this.pipelineId.set(pipelineId);
    this.runLost.set('');
    this.phase.set('loading');
    this.loadError.set(undefined);
    this.run.set(undefined);
    this.runToken++;
    void this.loadLibrary();
    try {
      const pipeline = await this.call(this.api.get(context, pipelineId));
      // A later open (another pipeline) wins: this answer is for a pipeline no longer on screen.
      if (seq !== this.openSeq) return;
      this.adopt(pipeline);
      this.phase.set('ready');
    } catch (error) {
      if (this.isGone(error) || seq !== this.openSeq) return;
      this.loadError.set(toPipelineApiError(error));
      this.phase.set('error');
    }
  }

  private isGone(error: unknown): boolean {
    return (error as { name?: string } | undefined)?.name === 'EmptyError';
  }

  async loadLibrary(): Promise<void> {
    if (!this.context) return;
    this.libraryError.set('');
    try {
      this.library.set(await this.call(this.api.library(this.context)));
    } catch (error) {
      if (this.isGone(error)) return;
      this.libraryError.set(toPipelineApiError(error).message);
    }
  }

  /** Takes a pipeline as read from the agent (an open or a reload): the canvas starts over from it. */
  private adopt(pipeline: Pipeline): void {
    const document = pipeline.document ?? EMPTY_DOCUMENT;
    const layout = pipeline.layout ?? {};
    this.unparsable.set(pipeline.document === null);
    this.hash.set(pipeline.hash);
    this.yaml.set(pipeline.yaml ?? '');
    this.savedDocument = document;
    this.savedLayout = layout;
    this.persistedDraft.set(isDraft(pipeline));
    this.history.reset({ document, layout });
    this.document.set(document);
    this.layout.set(layout);
    this.selectedNodes.set(new Set());
    this.selectedEdge.set(undefined);
    this.conflict.set(false);
    this.saveError.set('');
    this.saveRefused.set(false);
    this.syncHistory();
    this.dirtyDocument.set(false);
    if (pipeline.validation) {
      this.validation.set(pipeline.validation);
      this.validating.set(false);
    } else this.scheduleValidate(0);
  }

  private syncHistory(): void {
    this.canUndo.set(this.history.canUndo);
    this.canRedo.set(this.history.canRedo);
  }

  // ---------------------------------------------------------------- edits

  private apply(
    document: PipelineDocument,
    layout: PipelineLayout = this.layout(),
    mergeKey?: string,
  ): boolean {
    const current = this.history.value;
    if (document === current.document && layout === current.layout)
      return false;
    this.history.push({ document, layout }, mergeKey);
    this.present(document, layout);
    return true;
  }

  private present(document: PipelineDocument, layout: PipelineLayout): void {
    const documentChanged = document !== this.document();
    this.document.set(document);
    this.layout.set(layout);
    this.syncHistory();
    // Selection never names something that is gone.
    const ids = new Set(document.nodes.map((node) => node.id));
    const selected = [...this.selectedNodes()].filter((id) => ids.has(id));
    if (selected.length !== this.selectedNodes().size)
      this.selectedNodes.set(new Set(selected));
    const edge = this.selectedEdge();
    if (edge && !edgesOf(document).some((candidate) => candidate.id === edge))
      this.selectedEdge.set(undefined);
    const dirty = !sameDocument(document, this.savedDocument);
    this.dirtyDocument.set(dirty);
    if (documentChanged) {
      this.saveRefused.set(false);
      this.scheduleValidate();
    }
    if (dirty) this.scheduleSave();
    else if (!sameJson(layout, this.savedLayout)) this.scheduleLayoutSave();
  }

  undo(): void {
    const previous = this.history.undo();
    if (!previous) return;
    this.present(previous.document, previous.layout);
    this.announcement.set('Undone.');
  }

  redo(): void {
    const next = this.history.redo();
    if (!next) return;
    this.present(next.document, next.layout);
    this.announcement.set('Redone.');
  }

  /** Adds a node for a pipe at a place on the canvas (or where the automatic layout puts it) and selects it. */
  addPipe(contract: PipeContract, at?: Point): string {
    const added = addNode(this.document(), contract);
    const layout = at
      ? withPositions(
          this.layout(),
          {
            ...this.placedPositions(),
            [added.id]: { x: snap(at.x), y: snap(at.y) },
          },
          this.orientation(),
        )
      : this.layout();
    this.apply(added.document, layout);
    this.selectedNodes.set(new Set([added.id]));
    this.selectedEdge.set(undefined);
    this.announcement.set(
      `Added ${contract.title || contract.id} as node ${added.id}.`,
    );
    return added.id;
  }

  /** A free place for a new node: right of (or below) everything on the canvas. */
  nextFreePlace(): Point {
    const positions = this.positions();
    const sizes = this.sizes();
    const lr = this.orientation() === 'lr';
    let far = 40 - (lr ? 88 : 56);
    let cross = 40;
    for (const [id, at] of Object.entries(positions)) {
      const size = sizes.get(id) ?? { w: 0, h: 0 };
      const end = lr ? at.x + size.w : at.y + size.h;
      if (end > far) {
        far = end;
        cross = lr ? at.y : at.x;
      }
    }
    const main = far + (lr ? 88 : 56);
    return lr ? { x: main, y: cross } : { x: cross, y: main };
  }

  private placedPositions(): Record<string, Point> {
    return { ...this.positions() };
  }

  deleteSelection(): void {
    const edgeId = this.selectedEdge();
    const nodes = [...this.selectedNodes()];
    if (nodes.length) {
      this.apply(removeNodes(this.document(), nodes));
      this.announcement.set(
        nodes.length === 1
          ? `Deleted node ${nodes[0]}.`
          : `Deleted ${nodes.length} nodes.`,
      );
      return;
    }
    const edge = this.edges().find((candidate) => candidate.id === edgeId);
    if (edge) {
      this.apply(disconnect(this.document(), edge));
      this.announcement.set('Connection removed.');
    }
  }

  check(from: PortRef, to: PortRef): ConnectionCheck {
    return checkConnection(this.document(), this.contractOf, from, to);
  }

  /** Connects two ports when allowed; the reason it is not is returned and announced. */
  connect(from: PortRef, to: PortRef): ConnectionCheck {
    const check = this.check(from, to);
    if (!check.ok) {
      this.announcement.set(check.reason);
      return check;
    }
    this.apply(connect(this.document(), from, to, check.variadic));
    this.announcement.set(
      `Connected ${from.node}.${from.port} to ${to.node}.${to.port}.` +
        (check.replaces ? ` It replaced ${check.replaces}.` : ''),
    );
    return check;
  }

  disconnectEdge(edge: GraphEdge): void {
    this.apply(disconnect(this.document(), edge));
  }

  setParameter(nodeId: string, name: string, value: unknown): void {
    this.apply(
      setParameter(this.document(), nodeId, name, value),
      this.layout(),
      `param:${nodeId}:${name}`,
    );
  }

  setOutputControl(
    nodeId: string,
    port: string,
    control: { discard?: boolean; enabled?: boolean } | undefined,
  ): void {
    this.apply(setOutputControl(this.document(), nodeId, port, control));
  }

  /** Renames a node; returns why it cannot be, or `''`. Its position and selection follow the new name. */
  renameNode(from: string, to: string): string {
    const error = nodeIdError(this.document(), to, from);
    if (error || from === to) return error;
    const nodes = { ...this.layout().nodes };
    if (nodes[from]) {
      nodes[to] = nodes[from];
      delete nodes[from];
    }
    const selected = this.selectedNodes();
    this.apply(renameNode(this.document(), from, to), {
      ...this.layout(),
      nodes,
    });
    if (selected.has(from))
      this.selectedNodes.set(
        new Set([...selected].map((id) => (id === from ? to : id))),
      );
    return '';
  }

  /** Publishes an output of a node as an output of the pipeline. */
  exposeOutput(nodeId: string, port: string): void {
    const name = uniqueOutputName(this.document(), port);
    this.apply(
      setPipelineOutput(this.document(), name, `${nodeId}.outputs.${port}`),
    );
    this.announcement.set(`${nodeId}.${port} is now pipeline output ${name}.`);
  }

  setPipelineOutput(name: string, source: string | undefined): void {
    this.apply(setPipelineOutput(this.document(), name, source));
  }

  renamePipelineOutput(from: string, to: string): string {
    const outputs = this.document().outputs ?? {};
    if (from === to) return '';
    if (!to.trim()) return 'Give the output a name.';
    if (to in outputs) return `Another output is already named "${to}".`;
    const renamed = Object.fromEntries(
      Object.entries(outputs).map(([name, source]) => [
        name === from ? to : name,
        source,
      ]),
    );
    this.apply({ ...this.document(), outputs: renamed });
    return '';
  }

  setPipelineParameter(name: string, definition: unknown): void {
    this.apply(
      setPipelineParameter(this.document(), name, definition),
      this.layout(),
      `pipeline-param:${name}`,
    );
  }

  applyFix(fix: ProblemFix): void {
    if (this.apply(fix.apply(this.document())))
      this.announcement.set(`Fixed: ${fix.label}.`);
  }

  // ---------------------------------------------------------------- layout and selection

  /** Moves nodes by a distance (a finished drag, or one arrow-key step). */
  moveNodes(ids: readonly string[], dx: number, dy: number, mergeKey?: string): void {
    if (!ids.length || (!dx && !dy)) return;
    const positions = this.placedPositions();
    for (const id of ids) {
      const at = positions[id];
      if (at) positions[id] = { x: snap(at.x + dx), y: snap(at.y + dy) };
    }
    this.apply(
      this.document(),
      withPositions(this.layout(), positions, this.orientation()),
      mergeKey,
    );
  }

  /** Where the nodes are (or would be) in one orientation, as placed now or as Arrange would place them. */
  boundsFor(orientation: Orientation, arranged = false): Bounds | undefined {
    const ports = this.portsByNode();
    const positions = arranged
      ? autoLayout(this.document(), this.contractOf, orientation)
      : resolvePositions(this.document(), this.layout(), this.contractOf, orientation);
    return boundsOf(positions, (id) => {
      const node = ports.get(id);
      return nodeSize(
        { inputs: node?.inputs.length ?? 0, outputs: node?.outputs.length ?? 0 },
        orientation,
      );
    });
  }

  autoLayout(): void {
    this.apply(
      this.document(),
      withPositions(
        this.layout(),
        autoLayout(this.document(), this.contractOf, this.orientation()),
        this.orientation(),
      ),
    );
    this.announcement.set('Nodes arranged.');
  }

  select(ids: readonly string[]): void {
    this.selectedNodes.set(new Set(ids));
    this.selectedEdge.set(undefined);
  }

  toggleSelected(id: string): void {
    const next = new Set(this.selectedNodes());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selectedNodes.set(next);
    this.selectedEdge.set(undefined);
  }

  selectEdge(id: string | undefined): void {
    this.selectedEdge.set(id);
    if (id) this.selectedNodes.set(new Set());
  }

  selectAll(): void {
    this.select(this.document().nodes.map((node) => node.id));
  }

  clearSelection(): void {
    if (this.selectedNodes().size) this.selectedNodes.set(new Set());
    this.selectedEdge.set(undefined);
  }

  // ---------------------------------------------------------------- validation

  private scheduleValidate(delay = VALIDATE_DEBOUNCE_MS): void {
    clearTimeout(this.validateTimer);
    this.validating.set(true);
    this.validateTimer = setTimeout(() => void this.validateNow(), delay);
  }

  async validateNow(): Promise<void> {
    clearTimeout(this.validateTimer);
    if (!this.context) return;
    const seq = ++this.validateSeq;
    const document = this.document();
    this.validating.set(true);
    try {
      const validation = await this.call(
        this.api.validate(this.context, this.pipelineId(), { document }),
      );
      // An answer for an older draft is of no use: a newer one is on its way.
      if (seq !== this.validateSeq) return;
      this.validation.set(validation);
      this.validationError.set('');
    } catch (error) {
      if (seq !== this.validateSeq || this.isGone(error)) return;
      this.validationError.set(toPipelineApiError(error).message);
    } finally {
      if (seq === this.validateSeq) this.validating.set(false);
    }
  }

  // ---------------------------------------------------------------- saving

  private scheduleSave(): void {
    clearTimeout(this.layoutTimer);
    clearTimeout(this.saveTimer);
    if (this.readOnly() || this.conflict()) return;
    this.saveTimer = setTimeout(
      () => void this.saveDraft(),
      AUTOSAVE_DEBOUNCE_MS,
    );
  }

  private scheduleLayoutSave(): void {
    clearTimeout(this.layoutTimer);
    if (this.readOnly() || this.conflict()) return;
    this.layoutTimer = setTimeout(
      () => void this.saveLayoutNow(),
      LAYOUT_DEBOUNCE_MS,
    );
  }

  /** Positions only: the layout route does not change the hash of the pipeline. */
  async saveLayoutNow(): Promise<void> {
    clearTimeout(this.layoutTimer);
    const context = this.context;
    if (!context || this.dirtyDocument()) return;
    const layout = this.layout();
    if (sameJson(layout, this.savedLayout)) return;
    try {
      await this.persist(this.api.saveLayout(context, this.pipelineId(), layout));
      this.savedLayout = layout;
    } catch (error) {
      if (this.isGone(error)) return;
      const failure = toPipelineApiError(error);
      if (failure.writeRefused) this.readOnly.set(true);
      // A position that could not be kept is not worth interrupting for: the next save carries it.
    }
  }

  /** Keeps work in progress on the server, valid or not. */
  saveDraft(): Promise<boolean> {
    return this.enqueueSave(true);
  }

  /**
   * The explicit Save: succeeds only for a valid pipeline. A refusal keeps every edit (as the draft it was) and
   * shows the findings.
   */
  save(): Promise<boolean> {
    return this.enqueueSave(false);
  }

  private enqueueSave(draft: boolean): Promise<boolean> {
    clearTimeout(this.saveTimer);
    const next = this.saveQueue.then(() => this.saveNow(draft));
    this.saveQueue = next.catch(() => false);
    return next;
  }

  private async saveNow(
    draft: boolean,
    overwrite = false,
    afterRefusal = false,
  ): Promise<boolean> {
    const context = this.context;
    if (!context) return false;
    const document = this.document();
    const layout = this.layout();
    if (
      draft &&
      sameDocument(document, this.savedDocument) &&
      sameJson(layout, this.savedLayout)
    )
      return true;
    this.saving.set(true);
    this.saveError.set('');
    try {
      const pipeline = await this.persist(
        this.api.save(context, this.pipelineId(), {
          document,
          layout,
          ...(overwrite ? {} : { ifHash: this.hash() }),
          ...(draft ? { draft: true } : {}),
        }),
      );
      // What was sent is what the agent now holds. Its echo of the document is not compared: the agent writes
      // keys in its own order, and an edit may have been made while the request was out.
      this.savedDocument = document;
      this.savedLayout = layout;
      this.hash.set(pipeline.hash);
      this.yaml.set(pipeline.yaml ?? '');
      this.persistedDraft.set(isDraft(pipeline));
      this.conflict.set(false);
      // Kept as a draft after a refused save: the refusal stays on screen until the next edit.
      if (!afterRefusal) this.saveRefused.set(false);
      const current = this.document() === document;
      this.dirtyDocument.set(!current && !sameDocument(this.document(), document));
      if (current && pipeline.validation) {
        // The answer to this very document: a validation still on its way would say the same.
        this.validateSeq++;
        clearTimeout(this.validateTimer);
        this.validation.set(pipeline.validation);
        this.validating.set(false);
      }
      if (!draft) this.announcement.set('Pipeline saved.');
      if (this.dirtyDocument()) this.scheduleSave();
      else if (!sameJson(this.layout(), layout)) this.scheduleLayoutSave();
      return true;
    } catch (error) {
      if (this.isGone(error)) return false;
      const failure = toPipelineApiError(error);
      if (failure.conflict) {
        this.conflict.set(true);
        this.announcement.set(
          'This pipeline was changed elsewhere. Choose which version to keep.',
        );
      } else if (failure.writeRefused) {
        this.readOnly.set(true);
        this.announcement.set(failure.message);
      } else if (!draft && failure.status === 400 && failure.validation) {
        this.validation.set(failure.validation);
        this.saveRefused.set(true);
        this.announcement.set(
          `Not saved as final: ${failure.validation.errors.length} problem(s) to fix. Your edits are kept as a draft.`,
        );
        // The edits must not be lost: keep them as the draft (the indicator stays on until that is done).
        await this.saveNow(true, overwrite, true);
        return false;
      } else {
        this.saveError.set(failure.message);
      }
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  /** After a conflict: drop the local edits and show what the server has. */
  async reloadTheirs(): Promise<void> {
    if (!this.context) return;
    await this.open(this.context, this.pipelineId());
  }

  /** After a conflict: keep the local edits and write them over what the server has. */
  async overwriteWithMine(): Promise<boolean> {
    this.conflict.set(false);
    const next = this.saveQueue.then(() => this.saveNow(true, true));
    this.saveQueue = next.catch(() => false);
    return next;
  }

  // ---------------------------------------------------------------- runs

  /**
   * Runs the pipeline as it is on the canvas: it is saved first (a pipeline with findings is not started), then
   * followed by long-polling until it ends.
   */
  async startRun(request: {
    readonly environment: string;
    readonly securityContextId: string;
    readonly parameters?: Readonly<Record<string, unknown>>;
  }): Promise<boolean> {
    const context = this.context;
    if (!context || this.running()) return false;
    this.runStarting.set(true);
    this.runError.set(undefined);
    this.runLost.set('');
    const token = ++this.runToken;
    try {
      if (!this.readOnly() && (this.dirtyDocument() || this.persistedDraft())) {
        const saved = await this.save();
        if (!saved) {
          this.runError.set(
            new PipelineApiError(
              400,
              'INVALID_REQUEST',
              this.conflict()
                ? 'The pipeline was changed elsewhere. Resolve that, then run.'
                : this.saveError() ||
                  'Fix the problems first: a pipeline with errors is not started.',
            ),
          );
          return false;
        }
      }
      const started = await this.call(
        this.api.startRun(context, this.pipelineId(), {
          ...request,
          previewLimit: 100,
        }),
      );
      if (token !== this.runToken) return false;
      this.logs.set([]);
      this.logsNext = 0;
      this.logsDropped.set(false);
      this.preview.set(undefined);
      this.run.set(started);
      this.announcement.set('Run started.');
      void this.follow(context, started, token);
      return true;
    } catch (error) {
      if (this.isGone(error)) return false;
      const failure = toPipelineApiError(error);
      this.runError.set(failure);
      if (failure.problems.length)
        this.validation.set({
          ok: false,
          errors: failure.problems.filter((p) => p.severity !== 'warning'),
          warnings: failure.problems.filter((p) => p.severity === 'warning'),
        });
      return false;
    } finally {
      this.runStarting.set(false);
    }
  }

  /** After the agent stopped answering about a run: asks again, and follows it if it is still going. */
  async checkRun(): Promise<void> {
    const context = this.context;
    const run = this.run();
    if (!context || !run) return;
    this.runLost.set('');
    const token = ++this.runToken;
    await this.follow(context, run, token);
  }

  private async follow(
    context: PipelinesContext,
    first: RunStatus,
    token: number,
  ): Promise<void> {
    let status = first;
    let failures = 0;
    while (token === this.runToken && !isTerminal(status.state)) {
      try {
        status = await this.call(
          this.api.run(context, status.pipelineId, status.runId, {
            since: status.revision,
            wait: POLL_WAIT_SECONDS,
          }),
        );
        failures = 0;
      } catch (error) {
        if (this.isGone(error) || token !== this.runToken) return;
        if (++failures >= 3) {
          // The run is not known to have ended: Run is usable again, and it can be checked again.
          this.runLost.set(
            `Lost track of this run: ${toPipelineApiError(error).message}`,
          );
          this.announcement.set('Lost track of the run. Check it again, or run again.');
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500 * failures));
        continue;
      }
      if (token !== this.runToken) return;
      this.run.set(status);
      if (status.logs > this.logs().length) void this.readLogs(context, status);
    }
    if (token !== this.runToken) return;
    await this.readLogs(context, status);
    const open = this.preview();
    if (open && !open.preview?.complete) void this.openPreview(open.target);
    this.announcement.set(
      status.state === 'completed'
        ? `Run completed in ${status.durationMs} ms.`
        : status.state === 'failed'
          ? `Run failed${status.error?.node ? ` at node ${status.error.node}` : ''}: ${status.error?.message ?? 'see the logs'}`
          : 'Run cancelled.',
    );
  }

  private async readLogs(
    context: PipelinesContext,
    status: RunStatus,
  ): Promise<void> {
    try {
      const logs = await this.call(
        this.api.logs(context, status.pipelineId, status.runId, this.logsNext),
      );
      if (status.runId !== this.run()?.runId) return;
      const entries = logs.entries ?? [];
      const known = new Set(this.logs().map((entry) => entry.seq));
      const fresh = entries.filter((entry) => !known.has(entry.seq));
      if (fresh.length) this.logs.update((all) => [...all, ...fresh]);
      this.logsNext = Math.max(this.logsNext, logs.next);
      if (logs.dropped) this.logsDropped.set(true);
    } catch {
      // Logs are a side channel: the run status still tells what happened.
    }
  }

  async cancelRun(): Promise<void> {
    const context = this.context;
    const run = this.run();
    if (!context || !run || isTerminal(run.state)) return;
    try {
      const status = await this.call(
        this.api.cancelRun(context, run.pipelineId, run.runId),
      );
      // The poll loop keeps following a run that has not ended within the two seconds the agent waits.
      if (isTerminal(status.state) && this.run()?.runId === status.runId)
        this.run.set(status);
    } catch (error) {
      if (!this.isGone(error)) this.runError.set(toPipelineApiError(error));
    }
  }

  async openPreview(target: PreviewTarget): Promise<void> {
    const context = this.context;
    const run = this.run();
    if (!context || !run) return;
    this.preview.set({ target, loading: true, preview: this.samePreview(target) });
    try {
      const preview = await this.call(
        this.api.preview(context, run.pipelineId, run.runId, target),
      );
      if (!sameJson(this.preview()?.target, target)) return;
      this.preview.set({ target, loading: false, preview });
    } catch (error) {
      if (this.isGone(error) || !sameJson(this.preview()?.target, target))
        return;
      const failure = toPipelineApiError(error);
      this.preview.set({
        target,
        loading: false,
        error: failure.message,
        refused: failure.rowsRefused,
      });
    }
  }

  private samePreview(target: PreviewTarget): PortPreview | undefined {
    const current = this.preview();
    return current && sameJson(current.target, target)
      ? current.preview
      : undefined;
  }

  closePreview(): void {
    this.preview.set(undefined);
  }

  /** The node a source of a mapping names, for "go to" links. */
  nodeOfSource(source: string): string | undefined {
    const parsed = parseSource(source);
    return parsed && !parsed.external ? parsed.node : undefined;
  }
}
