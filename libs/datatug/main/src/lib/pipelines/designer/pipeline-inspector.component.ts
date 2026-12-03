import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  pipeAvailability,
  type NodeDocument,
  type ParameterContract,
  type PortContract,
} from '../pipelines.models';
import { externalInputs } from '../graph/pipeline-graph';
import { problemPlace } from '../graph/problem-fixes';
import { ParameterFieldComponent } from './parameter-field.component';
import { PipelineDesignerStore } from './pipeline-designer.store';

export const QUERY_PIPE = 'builtin:datatug/query';
/** The parameters of the query node that say which query it runs: one of them is given. */
const QUERY_SOURCE_PARAMETERS = ['query', 'tugql', 'sql'];
const PARAMETER_TYPES = [
  'string',
  'integer',
  'number',
  'boolean',
  'array',
  'object',
];

interface InputRow {
  readonly port: PortContract;
  readonly sources: readonly string[];
}

interface OutputRow {
  readonly port: PortContract;
  readonly exposedAs: readonly string[];
  readonly consumers: number;
  readonly discarded: boolean;
}

/**
 * The inspector: the contract of the selected node (what the pipe does, its ports, a form for its parameters)
 * or, with nothing selected, the pipeline itself (its outputs, the inputs it reads, its parameters).
 * Secrets show as references only: a secret value never reaches the browser.
 */
@Component({
  selector: 'sneat-datatug-pipeline-inspector',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ParameterFieldComponent],
  templateUrl: './pipeline-inspector.component.html',
  styleUrl: './pipeline-inspector.component.scss',
})
export class PipelineInspectorComponent {
  protected readonly store = inject(PipelineDesignerStore);

  /** Ids of the saved queries of the project, for the query node. */
  readonly queryIds = input<readonly string[]>([]);
  /** A node named in a mapping was clicked: show it on the canvas. */
  readonly reveal = output<string>();

  protected readonly types = PARAMETER_TYPES;
  protected readonly renameError = signal('');
  protected readonly newParameter = signal('');
  protected readonly newParameterError = signal('');
  protected readonly copied = signal(false);

  protected readonly node = this.store.selectedNode;
  protected readonly selectionSize = computed(
    () => this.store.selectedNodes().size,
  );
  protected readonly contract = computed(() => {
    const node = this.node();
    return node ? this.store.contractOf(node.pipe) : undefined;
  });
  protected readonly availability = computed(() => {
    const contract = this.contract();
    return contract ? pipeAvailability(contract) : undefined;
  });
  protected readonly isQuery = computed(() => this.node()?.pipe === QUERY_PIPE);

  protected readonly inputs = computed<readonly InputRow[]>(() => {
    const node = this.node();
    if (!node) return [];
    return (this.store.portsByNode().get(node.id)?.inputs ?? []).map((port) => ({
      port,
      sources: node.inputs?.[port.name] ?? [],
    }));
  });

  protected readonly outputs = computed<readonly OutputRow[]>(() => {
    const node = this.node();
    if (!node) return [];
    const document = this.store.document();
    const edges = this.store.edges();
    return (this.store.portsByNode().get(node.id)?.outputs ?? []).map((port) => {
      const source = `${node.id}.outputs.${port.name}`;
      const control = node.outputs?.[port.name];
      return {
        port,
        exposedAs: Object.entries(document.outputs ?? {})
          .filter(([, from]) => from === source)
          .map(([name]) => name),
        consumers: edges.filter((edge) => edge.source === source && edge.toNode)
          .length,
        discarded: !!control?.discard || control?.enabled === false,
      };
    });
  });

  /** The generic parameter fields: for the query node, without the ones the source chooser owns. */
  protected readonly parameters = computed<readonly ParameterContract[]>(() => {
    const parameters = this.contract()?.parameters ?? [];
    if (!this.isQuery()) return parameters;
    const inline = this.querySource() === 'tugql';
    return parameters.filter(
      (parameter) =>
        !QUERY_SOURCE_PARAMETERS.includes(parameter.name) &&
        (inline || parameter.name !== 'database'),
    );
  });

  /** Parameters the node sets that its pipe does not declare: shown, so they can be removed. */
  protected readonly unknownParameters = computed(() => {
    const node = this.node();
    const contract = this.contract();
    if (!node || !contract) return [];
    const declared = new Set(contract.parameters.map((p) => p.name));
    return Object.keys(node.parameters ?? {}).filter(
      (name) => !declared.has(name),
    );
  });

  protected readonly secrets = computed(() =>
    Object.entries(this.node()?.secrets ?? {}).map(([name, ref]) => ({
      name,
      reference: ref.$secret,
    })),
  );

  protected readonly pipelineParameterNames = computed(() =>
    Object.keys(this.store.document().parameters ?? {}),
  );

  protected readonly serverErrors = computed(() => {
    const node = this.node();
    const byParameter = new Map<string, string>();
    if (!node) return byParameter;
    for (const { problem } of this.store.problems()) {
      const place = problemPlace(problem);
      if (place.node !== node.id || place.section !== 'parameters') continue;
      const name = place.name ?? '';
      byParameter.set(
        name,
        [byParameter.get(name), problem.message].filter(Boolean).join(' '),
      );
    }
    return byParameter;
  });

  // ---------------------------------------------------------------- the query node

  private readonly chosenQuerySource = signal<
    { node: string; source: 'query' | 'tugql' } | undefined
  >(undefined);

  protected readonly querySource = computed<'query' | 'tugql'>(() => {
    const node = this.node();
    const parameters = node?.parameters ?? {};
    if (parameters['tugql'] !== undefined) return 'tugql';
    if (parameters['query'] !== undefined) return 'query';
    const chosen = this.chosenQuerySource();
    return chosen && chosen.node === node?.id ? chosen.source : 'query';
  });

  protected readonly queryId = computed(() =>
    String(this.node()?.parameters?.['query'] ?? ''),
  );
  protected readonly tugql = computed(() =>
    String(this.node()?.parameters?.['tugql'] ?? ''),
  );
  protected readonly hasInlineSql = computed(
    () => this.node()?.parameters?.['sql'] !== undefined,
  );
  /** The saved queries, plus the one the node names when the project no longer lists it. */
  protected readonly queryOptions = computed(() => {
    const ids = this.queryIds();
    const current = this.queryId();
    return current && !ids.includes(current) ? [current, ...ids] : ids;
  });

  protected setQuerySource(source: 'query' | 'tugql'): void {
    const node = this.node();
    if (!node || source === this.querySource()) return;
    this.chosenQuerySource.set({ node: node.id, source });
    // One of the two is given: choosing the other drops this one.
    this.store.setParameter(node.id, source === 'query' ? 'tugql' : 'query', undefined);
  }

  protected setQueryParameter(name: 'query' | 'tugql' | 'sql', value: string): void {
    const node = this.node();
    if (node) this.store.setParameter(node.id, name, value === '' ? undefined : value);
  }

  // ---------------------------------------------------------------- node edits

  protected rename(node: NodeDocument, value: string): void {
    const id = value.trim();
    this.renameError.set(id === node.id ? '' : this.store.renameNode(node.id, id));
  }

  protected setParameter(node: NodeDocument, name: string, value: unknown): void {
    this.store.setParameter(node.id, name, value);
  }

  protected disconnect(node: NodeDocument, port: string, source: string): void {
    const edge = this.store
      .edges()
      .find((e) => e.toNode === node.id && e.toPort === port && e.source === source);
    if (edge) this.store.disconnectEdge(edge);
  }

  protected toggleDiscard(node: NodeDocument, row: OutputRow): void {
    this.store.setOutputControl(
      node.id,
      row.port.name,
      row.discarded
        ? undefined
        : row.port.required
          ? { discard: true }
          : { enabled: false },
    );
  }

  protected sourceNode(source: string): string | undefined {
    return this.store.nodeOfSource(source);
  }

  protected copyFlag(flag: string): void {
    void navigator.clipboard?.writeText(flag).then(
      () => this.copied.set(true),
      () => this.copied.set(false),
    );
  }

  // ---------------------------------------------------------------- the pipeline itself

  protected readonly pipelineOutputs = computed(() =>
    Object.entries(this.store.document().outputs ?? {}).map(([name, source]) => ({
      name,
      source,
    })),
  );
  protected readonly pipelineInputs = computed(() =>
    externalInputs(this.store.document()),
  );
  protected readonly pipelineParameters = computed(() =>
    Object.entries(this.store.document().parameters ?? {}).map(
      ([name, definition]) => {
        const parameter = (
          definition && typeof definition === 'object' ? definition : {}
        ) as { type?: string; default?: unknown; required?: boolean };
        return {
          name,
          type: parameter.type ?? 'string',
          required: !!parameter.required,
          default:
            parameter.default === undefined
              ? ''
              : typeof parameter.default === 'object'
                ? JSON.stringify(parameter.default)
                : String(parameter.default),
          definition: parameter,
        };
      },
    ),
  );
  protected readonly outputErrors = signal<Readonly<Record<string, string>>>({});

  protected renameOutput(from: string, to: string): void {
    const error = this.store.renamePipelineOutput(from, to.trim());
    this.outputErrors.update((errors) => ({ ...errors, [from]: error }));
  }

  protected addParameter(): void {
    const name = this.newParameter().trim();
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) {
      this.newParameterError.set(
        'Start with a letter, then letters, digits, "-" or "_".',
      );
      return;
    }
    if (this.pipelineParameterNames().includes(name)) {
      this.newParameterError.set(`"${name}" is already a parameter.`);
      return;
    }
    this.store.setPipelineParameter(name, { type: 'string' });
    this.newParameter.set('');
    this.newParameterError.set('');
  }

  protected updateParameter(
    name: string,
    definition: object,
    change: { type?: string; default?: string; required?: boolean },
  ): void {
    const next: Record<string, unknown> = { ...definition };
    if (change.type !== undefined) {
      next['type'] = change.type;
      delete next['default'];
    }
    if (change.required !== undefined) {
      if (change.required) next['required'] = true;
      else delete next['required'];
    }
    if (change.default !== undefined) {
      const type = String(next['type'] ?? 'string');
      const text = change.default;
      if (text === '') delete next['default'];
      else if (type === 'string') next['default'] = text;
      else {
        try {
          next['default'] = JSON.parse(text);
        } catch {
          next['default'] = text;
        }
      }
    }
    this.store.setPipelineParameter(name, next);
  }
}
