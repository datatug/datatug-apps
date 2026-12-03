import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import type { NodeStatus } from '../pipelines.models';
import type { Orientation } from '../graph/pipeline-layout';
import type { Marker } from '../graph/problem-fixes';

export interface PortView {
  readonly name: string;
  readonly kind: string;
  readonly required: boolean;
  readonly variadic: boolean;
  readonly direction: 'inputs' | 'outputs';
  /** The handle, relative to the node's top-left corner. */
  readonly x: number;
  readonly y: number;
  readonly connected: boolean;
  readonly marker?: Marker;
  /** A mapping that leaves the canvas: `→ masked` (an output of the pipeline) or `← inputs.orders`. */
  readonly tag?: string;
  readonly discarded?: boolean;
  /** While connecting: where the connection starts, a port it may end on, or one it may not (with the reason). */
  readonly connect?: 'origin' | 'candidate' | 'blocked';
  readonly reason?: string;
  /** Items seen at this port in the current run. */
  readonly records?: number;
  readonly hasPreview?: boolean;
  readonly label: string;
}

export interface NodeView {
  readonly id: string;
  readonly pipe: string;
  readonly title: string;
  readonly kind: string;
  readonly known: boolean;
  readonly unsupported?: string;
  readonly w: number;
  readonly h: number;
  readonly selected: boolean;
  readonly marker?: Marker;
  readonly run?: NodeStatus;
  readonly inputs: readonly PortView[];
  readonly outputs: readonly PortView[];
  readonly label: string;
}

const KIND_SHORT: Readonly<Record<string, string>> = {
  records: 'rec',
  values: 'val',
  batches: 'arrow',
  windows: 'win',
  text: 'txt',
  binary: 'bin',
};

/**
 * One node of the canvas. It only draws: the canvas reads `data-node`, `data-port` and `data-dir` from the
 * elements to know what a pointer or a key landed on, so a pipeline of many nodes has one set of listeners.
 */
@Component({
  selector: 'sneat-datatug-pipeline-node',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.tb]': "orientation() === 'tb'",
    '[class.has-in]': 'view().inputs.length > 0',
    '[class.has-out]': 'view().outputs.length > 0',
    '[class.sel]': 'view().selected',
    '[class.err]': "view().marker?.severity === 'error'",
    '[class.warn]': "view().marker?.severity === 'warning'",
    '[class.off]': '!!view().unsupported || !view().known',
    '[attr.data-run]': 'view().run?.state',
    '[attr.data-node]': 'view().id',
    '[attr.data-testid]': "'pipeline-node-' + view().id",
    '[style.width.px]': 'view().w',
    '[style.height.px]': 'view().h',
    '[attr.aria-label]': 'view().label',
    role: 'group',
    tabindex: '0',
  },
  template: `
    <div class="head" [attr.title]="view().unsupported || view().pipe">
      <span class="kind" [attr.data-kind]="view().kind" aria-hidden="true"></span>
      <span class="names">
        <b>{{ view().id }}</b>
        <small>{{ subtitle() }}</small>
      </span>
      @if (view().marker; as marker) {
        <span class="badge" [attr.title]="marker.messages.join('\\n')">{{ marker.count }}</span>
      }
    </div>
    @for (port of ports(); track port.direction + port.name) {
      <button
        type="button"
        class="port"
        [class.out]="port.direction === 'outputs'"
        [class.opt]="!port.required"
        [class.on]="port.connected"
        [class.bad]="port.marker?.severity === 'error'"
        [attr.data-connect]="port.connect"
        [attr.data-port]="port.name"
        [attr.data-dir]="port.direction"
        [attr.data-kind]="port.kind"
        [attr.data-testid]="'port-' + view().id + '-' + port.direction + '-' + port.name"
        [attr.aria-label]="port.label"
        [attr.aria-disabled]="port.connect === 'blocked' ? 'true' : null"
        [attr.title]="port.reason || port.marker?.messages?.join('\\n') || port.label"
        [style.left.px]="port.x"
        [style.top.px]="port.y"
      >
        <span class="dot" aria-hidden="true"></span>
        <span class="name">{{ port.name }}{{ port.variadic ? '…' : '' }}</span>
        <span class="k" aria-hidden="true">{{ short(port.kind) }}</span>
        @if (port.records !== undefined) {
          <span class="n" [attr.data-preview]="port.hasPreview ? port.name : null">{{ port.records }}</span>
        }
        @if (port.tag) {
          <span class="tag" [class.x]="port.discarded">{{ port.tag }}</span>
        }
      </button>
    }
  `,
  styleUrl: './pipeline-node.component.scss',
})
export class PipelineNodeComponent {
  readonly view = input.required<NodeView>();
  readonly orientation = input<Orientation>('lr');

  protected readonly ports = computed(() => [
    ...this.view().inputs,
    ...this.view().outputs,
  ]);

  protected readonly subtitle = computed(() => {
    const view = this.view();
    const run = view.run;
    if (run && run.state !== 'pending') {
      const counts =
        view.kind === 'source'
          ? `${run.recordsOut} out`
          : view.kind === 'sink'
            ? `${run.recordsIn} in`
            : `${run.recordsIn} in · ${run.recordsOut} out`;
      return run.state === 'running'
        ? `Running · ${counts}`
        : run.state === 'failed'
          ? `Failed · ${counts}`
          : `${counts} · ${run.durationMs} ms`;
    }
    if (!view.known) return `Unknown pipe ${view.pipe}`;
    return view.title;
  });

  protected short(kind: string): string {
    return KIND_SHORT[kind] ?? kind;
  }
}
