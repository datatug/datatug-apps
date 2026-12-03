import type { ProjectRouterCommand } from '../../nav/project-page-href';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ParameterContract } from '../pipelines.models';
import { isTerminal } from '../pipelines.models';
import { ParameterFieldComponent } from './parameter-field.component';
import { parameterError } from './parameter-form';
import {
  PipelineDesignerStore,
  type PreviewTarget,
} from './pipeline-designer.store';

const STATE_WORDS: Readonly<Record<string, string>> = {
  pending: 'Waiting',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/**
 * Run and monitor: choose the environment and the parameters of the pipeline, start, and follow each node's
 * state and record counters while the run lasts. A failed node shows its error; a counter opens the preview of
 * what passed through that port.
 */
@Component({
  selector: 'sneat-datatug-pipeline-run-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ParameterFieldComponent, RouterLink],
  templateUrl: './pipeline-run-panel.component.html',
  styleUrl: './pipeline-run-panel.component.scss',
})
export class PipelineRunPanelComponent {
  protected readonly store = inject(PipelineDesignerStore);

  readonly environments = input<readonly string[]>([]);
  readonly defaultEnvironment = input('');
  /** Of the session with the agent; a run is refused without it. */
  readonly securityContextId = input('');
  readonly datasetsLink = input<readonly ProjectRouterCommand[] | undefined>(undefined);

  readonly reveal = output<string>();
  readonly previewOpened = output<PreviewTarget>();

  protected readonly environment = linkedSignal(
    () => this.defaultEnvironment() || this.environments()[0] || '',
  );
  private readonly values = signal<Readonly<Record<string, unknown>>>({});

  /** The parameters of the pipeline, as contracts for the generated form. */
  protected readonly parameters = computed<readonly ParameterContract[]>(() =>
    Object.entries(this.store.document().parameters ?? {}).map(
      ([name, definition]) => {
        const d = (
          definition && typeof definition === 'object' ? definition : {}
        ) as Partial<ParameterContract>;
        return {
          ...d,
          name,
          type: d.type ?? 'string',
          required: !!d.required,
          hasDefault: d.default !== undefined,
        };
      },
    ),
  );

  protected value(name: string): unknown {
    return this.values()[name];
  }

  protected setValue(name: string, value: unknown): void {
    this.values.update((values) => {
      const next = { ...values };
      if (value === undefined) delete next[name];
      else next[name] = value;
      return next;
    });
  }

  private readonly parameterProblem = computed(() =>
    this.parameters().find((p) => parameterError(p, this.values()[p.name])),
  );

  /** Why Run is not offered, or `''`. */
  protected readonly blocked = computed(() => {
    if (!this.store.document().nodes.length) return 'Add a node first.';
    if (!this.securityContextId())
      return 'Waiting for the agent session. If this stays, open the project from the agent’s link again.';
    if (!this.environment()) return 'Choose an environment to run in.';
    const parameter = this.parameterProblem();
    if (parameter) return `Give a valid value for ${parameter.name}.`;
    if (this.store.errorCount())
      return `Fix ${this.store.errorCount()} problem${this.store.errorCount() === 1 ? '' : 's'} first: a pipeline with errors is not started.`;
    return '';
  });

  protected readonly state = computed(() => this.store.run()?.state);
  protected readonly stateWord = computed(
    () => STATE_WORDS[this.state() ?? ''] ?? '',
  );
  protected readonly ended = computed(() => isTerminal(this.state()));
  protected readonly ports = (
    ports: Readonly<Record<string, { records: number; preview: boolean }>> | null,
  ) =>
    Object.entries(ports ?? {}).map(([name, status]) => ({ name, ...status }));

  protected word(state: string): string {
    return STATE_WORDS[state] ?? state;
  }

  protected start(): void {
    if (this.blocked() || this.store.running()) return;
    const parameters = this.values();
    void this.store.startRun({
      environment: this.environment(),
      securityContextId: this.securityContextId(),
      ...(Object.keys(parameters).length ? { parameters } : {}),
    });
  }

  protected openPreview(
    node: string | undefined,
    port: string,
    direction: 'inputs' | 'outputs',
  ): void {
    const target: PreviewTarget = { ...(node ? { node } : {}), port, direction };
    void this.store.openPreview(target);
    this.previewOpened.emit(target);
  }

  protected time(iso: string): string {
    const match = /T(\d\d:\d\d:\d\d)(\.\d{1,3})?/.exec(iso);
    return match ? match[1] + (match[2] ?? '') : iso;
  }
}
