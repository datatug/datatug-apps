import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
  TemplateRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { IonButton } from '@ionic/angular/ion-button';
import { QueryGraphAnalyzer } from '@datatug/query-graph/browser';
import {
  queryGraphText,
  type QueryGraphInput,
  type QueryGraph,
  type QueryGraphAnalysis,
  type QueryGraphErrorCode,
} from '@datatug/query-graph/core';
import {
  QueryGraphSender,
  queryGraphReceiverOrigin,
  type QueryGraphSenderOptions,
  type QueryGraphSenderStatus,
  type QueryGraphSenderHandle,
} from '@datatug/query-graph/sender';
import { QUERY_GRAPH_COPY } from './query-graph-copy';

interface Analyzer {
  analyze(input: QueryGraphInput): Promise<QueryGraphAnalysis>;
  cancel(): void;
  dispose(): void;
}
export const QUERY_GRAPH_ANALYZER = new InjectionToken<() => Analyzer>(
  'Query graph analyzer factory',
  { providedIn: 'root', factory: () => () => new QueryGraphAnalyzer() },
);
export const QUERY_GRAPH_SENDER = new InjectionToken<
  (
    options: QueryGraphSenderOptions,
    status: (value: QueryGraphSenderStatus) => void,
  ) => QueryGraphSenderHandle
>('Query graph checked sender factory', {
  providedIn: 'root',
  factory: () => (options, status) => new QueryGraphSender(options, status),
});

@Component({
  selector: 'datatug-query-graph-panel',
  imports: [IonButton, NgTemplateOutlet],
  templateUrl: './query-graph-panel.component.html',
  styleUrl: './query-graph-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QueryGraphPanelComponent {
  /** Hosts with an existing editor action row render entry there, without an idle body. */
  readonly compactEntry = input(false);
  readonly entry = viewChild<TemplateRef<unknown>>('graphEntry');
  readonly analysisInput = input<QueryGraphInput | undefined>();
  readonly locale = input<'en' | 'ru'>('en');
  readonly theme = input<'light' | 'dark'>('light');
  readonly copy = computed(() => QUERY_GRAPH_COPY[this.locale()]);
  readonly graph = signal<QueryGraph | undefined>(undefined);
  readonly busy = signal(false);
  readonly error = signal<QueryGraphErrorCode | undefined>(undefined);
  readonly stale = signal(false);
  readonly inlineStatus = signal<QueryGraphSenderStatus>('closed');
  readonly popupStatus = signal<'blocked' | QueryGraphSenderStatus | undefined>(
    undefined,
  );
  readonly frameUrl = signal<SafeResourceUrl | undefined>(undefined);
  readonly frame = viewChild<ElementRef<HTMLIFrameElement>>('graphFrame');
  readonly offlineUrl = computed(() => {
    try {
      return (
        queryGraphReceiverOrigin(window.location.origin) + '/query-graph/open'
      );
    } catch {
      return undefined;
    }
  });
  private readonly analyzer = inject(QUERY_GRAPH_ANALYZER)();
  private readonly sender = inject(QUERY_GRAPH_SENDER);
  private readonly sanitizer = inject(DomSanitizer);
  private inline?: QueryGraphSenderHandle;
  private popup?: QueryGraphSenderHandle;
  private analyzedInput?: QueryGraphInput;
  private lastInput?: QueryGraphInput;
  private generation = 0;
  private viewGeneration = 0;
  private disposed = false;

  constructor() {
    effect(() => {
      const input = this.analysisInput();
      untracked(() => {
        if (input === this.lastInput) return;
        this.lastInput = input;
        this.invalidate(true);
      });
    });
    effect(() => {
      void this.locale();
      void this.theme();
      untracked(() => {
        if (this.currentGraph()) this.showInline();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.disposed = true;
      this.generation++;
      this.closeViews();
      this.analyzer.dispose();
    });
  }

  private currentGraph(): QueryGraph | undefined {
    return !this.disposed && this.analysisInput() === this.analyzedInput
      ? this.graph()
      : undefined;
  }

  private closeViews(): void {
    this.viewGeneration++;
    this.inline?.revoke();
    this.popup?.revoke();
    this.inline = this.popup = undefined;
    this.frameUrl.set(undefined);
    this.popupStatus.set(undefined);
  }

  private invalidate(stale: boolean): void {
    const hadWork = this.busy() || !!this.graph();
    this.generation++;
    this.analyzer.cancel();
    this.closeViews();
    this.graph.set(undefined);
    this.analyzedInput = undefined;
    this.busy.set(false);
    this.error.set(undefined);
    this.stale.set(stale && hadWork);
  }

  async analyze(): Promise<void> {
    const input = this.analysisInput();
    if (!input || this.busy() || this.disposed) return;
    this.invalidate(false);
    const generation = this.generation;
    this.busy.set(true);
    let result: QueryGraphAnalysis;
    try {
      result = await this.analyzer.analyze(input);
    } catch {
      result = { status: 'error', code: 'analysis-failed' };
    }
    if (
      this.disposed ||
      generation !== this.generation ||
      input !== this.analysisInput()
    )
      return;
    this.busy.set(false);
    if (result.status === 'error') {
      this.error.set(result.code);
      return;
    }
    this.analyzedInput = input;
    this.graph.set(result.graph);
    this.showInline();
  }

  cancel(): void {
    this.invalidate(false);
    this.error.set('cancelled');
  }

  private showInline(): void {
    const graph = this.currentGraph();
    if (!graph) return;
    this.closeViews();
    const generation = this.viewGeneration;
    this.inlineStatus.set('connecting');
    try {
      this.inline = this.sender(
        {
          graph,
          mode: 'embed',
          locale: this.locale(),
          theme: this.theme(),
          peer: () => this.frame()?.nativeElement.contentWindow ?? null,
          isCurrent: () =>
            generation === this.viewGeneration && this.currentGraph() === graph,
        },
        (status) => {
          if (
            generation === this.viewGeneration &&
            this.currentGraph() === graph
          )
            this.inlineStatus.set(status);
        },
      );
      // The sender constructs this URL from closed, exact receiver origins and
      // presentation/session fields. No source or graph bytes enter it.
      this.frameUrl.set(
        this.sanitizer.bypassSecurityTrustResourceUrl(this.inline.url),
      );
    } catch {
      this.inlineStatus.set('failed');
    }
  }

  open(): void {
    const graph = this.currentGraph();
    if (!graph) return;
    this.popup?.revoke();
    this.popup = undefined;
    let peer: Window | null = null;
    const generation = this.viewGeneration;
    try {
      this.popup = this.sender(
        {
          graph,
          mode: 'open',
          locale: this.locale(),
          theme: this.theme(),
          peer: () => peer,
          isCurrent: () =>
            generation === this.viewGeneration && this.currentGraph() === graph,
        },
        (status) => {
          if (
            generation === this.viewGeneration &&
            this.currentGraph() === graph
          )
            this.popupStatus.set(status);
        },
      );
      peer = window.open(
        this.popup.url,
        '_blank',
        'popup,width=1100,height=800',
      );
      if (!peer) {
        this.popup.revoke();
        this.popup = undefined;
        this.popupStatus.set('blocked');
      }
    } catch {
      this.popup?.revoke();
      this.popup = undefined;
      this.popupStatus.set('blocked');
    }
  }

  download(): void {
    const graph = this.currentGraph();
    if (!graph) return;
    let url: string | undefined;
    try {
      url = URL.createObjectURL(
        new Blob([queryGraphText(graph)], { type: 'application/json' }),
      );
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'query-relationship-graph.json';
      anchor.click();
    } catch {
      this.error.set('analysis-failed');
    } finally {
      if (url) {
        const ownedUrl = url;
        setTimeout(() => URL.revokeObjectURL(ownedUrl), 0);
      }
    }
  }
}
