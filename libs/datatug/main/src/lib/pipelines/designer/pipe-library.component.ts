import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Subscription } from 'rxjs';
import {
  PipelinesApiService,
  toPipelineApiError,
  type PipelinesContext,
} from '../pipelines-api.service';
import {
  pipeAvailability,
  type PipeAvailability,
  type PipeContract,
  type PipeLibrary,
  type RegistryPipe,
} from '../pipelines.models';
import { PIPE_DRAG_TYPE } from './pipeline-canvas.component';

export const REGISTRY_SEARCH_DEBOUNCE_MS = 300;

interface LibraryItem {
  readonly pipe: PipeContract;
  readonly availability: PipeAvailability;
  readonly ports: string;
}

interface LibraryGroup {
  readonly id: 'builtin' | 'project' | 'std';
  readonly title: string;
  readonly items: readonly LibraryItem[];
}

const GROUPS: readonly Pick<LibraryGroup, 'id' | 'title'>[] = [
  { id: 'builtin', title: 'DataTug' },
  { id: 'project', title: 'This project' },
  { id: 'std', title: 'Standard' },
];

function matches(pipe: PipeContract, words: readonly string[]): boolean {
  if (!words.length) return true;
  const text = [
    pipe.ref,
    pipe.id,
    pipe.title,
    pipe.description,
    pipe.kind,
    ...(pipe.keywords ?? []),
  ]
    .join(' ')
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

function portsSummary(pipe: PipeContract): string {
  const side = (ports: PipeContract['inputs']) =>
    ports.map((port) => port.kind).join(', ');
  if (pipe.kind === 'source') return `→ ${side(pipe.outputs)}`;
  if (pipe.kind === 'sink') return `${side(pipe.inputs)} →`;
  return `${side(pipe.inputs)} → ${side(pipe.outputs)}`;
}

/**
 * The palette of the designer: the pipes this host knows, grouped by where they come from, filtered as the
 * person types, and the registry searched for what the project does not have yet. A pipe is added by dragging
 * it to the canvas or by Enter. A pipe this host cannot run stays in the list, disabled, with the server's reason.
 */
@Component({
  selector: 'sneat-datatug-pipe-library',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="search">
      <input
        type="search"
        placeholder="Search pipes"
        aria-label="Search pipes"
        autocomplete="off"
        spellcheck="false"
        data-testid="pipe-search"
        [value]="query()"
        (input)="setQuery($any($event.target).value)"
      />
    </div>
    <div class="list" role="list" aria-label="Pipes">
      @if (error()) {
        <p class="state err" role="alert">{{ error() }}</p>
        <button type="button" class="link" (click)="retry.emit()">Retry</button>
      } @else if (!library()) {
        <p class="state" aria-busy="true">Reading the pipes of this agent…</p>
      } @else {
        @for (group of groups(); track group.id) {
          <h3>{{ group.title }} <span>{{ group.items.length }}</span></h3>
          @for (item of group.items; track item.pipe.ref) {
            <div role="listitem" class="row" [class.off]="!item.availability.usable">
              <button
                type="button"
                class="pipe"
                [attr.data-testid]="'pipe-' + item.pipe.ref"
                [attr.data-kind]="item.pipe.kind"
                [attr.aria-disabled]="item.availability.usable ? null : 'true'"
                [attr.aria-label]="label(item)"
                [attr.title]="item.availability.reason || item.pipe.description || item.pipe.ref"
                [draggable]="item.availability.usable"
                (dragstart)="onDragStart($event, item)"
                (click)="pick(item)"
              >
                <span class="kind" aria-hidden="true"></span>
                <span class="text">
                  <b>{{ item.pipe.title || item.pipe.id }}</b>
                  <small>{{ item.ports }}</small>
                </span>
              </button>
              @if (item.availability.reason; as reason) {
                <p class="why" [class.warn]="item.availability.usable">
                  {{ reason }}
                  @if (item.availability.allowWith; as flag) {
                    <button
                      type="button"
                      class="flag"
                      [attr.aria-label]="'Copy ' + flag"
                      [title]="flag + ' — copy this flag; restart the agent with it to allow the pipe'"
                      (click)="copy(flag)"
                    >
                      <code>@for (part of flagParts(flag); track $index) {<span>{{ part }}</span><wbr />}</code>
                      <span>{{ copied() === flag ? 'Copied' : 'Copy' }}</span>
                    </button>
                  }
                </p>
              }
            </div>
          } @empty {
            <p class="state">{{ query() ? 'No match.' : 'None.' }}</p>
          }
        }
        <h3>Allowed to run with permissions</h3>
        <div class="allowed" data-testid="allowed-pipes">
          @for (allowed of library()?.allowPipes ?? []; track allowed.entry + allowed.source) {
            <p class="state">
              <code>{{ allowed.entry }}</code>
              <small>
                {{ allowed.scope === 'project' ? 'this project' : 'all projects' }} · {{ allowed.source }}
              </small>
            </p>
          } @empty {
            <p class="state">
              None: pipes that start a process or reach the network do not run here. The operator allows them
              with <code>datatug serve --allow-pipes=…</code>.
            </p>
          }
        </div>
        <h3>Registry</h3>
        @if (words().length === 0) {
          <p class="state">Type to search the OpenFlange registry.</p>
        } @else if (registryLoading()) {
          <p class="state" aria-busy="true">Searching the registry…</p>
        } @else if (registryError()) {
          <p class="state err" role="alert">{{ registryError() }}</p>
        } @else {
          @for (pipe of registryPipes(); track pipe.id) {
            <div role="listitem" class="row">
              <div class="pipe reg">
                <span class="text">
                  <b>{{ pipe.title || pipe.id }}</b>
                  <small>{{ pipe.id }} · {{ pipe.latest }}{{ pipe.deprecated ? ' · deprecated' : '' }}</small>
                  @if (pipe.description) {
                    <small class="desc">{{ pipe.description }}</small>
                  }
                </span>
                <button
                  type="button"
                  class="import"
                  [disabled]="importing() === pipe.id"
                  [attr.data-testid]="'import-' + pipe.id"
                  (click)="importPipe(pipe)"
                >
                  {{ importing() === pipe.id ? 'Importing…' : 'Import' }}
                </button>
              </div>
            </div>
          } @empty {
            <p class="state">Nothing in the registry matches.</p>
          }
        }
        @if (importError()) {
          <p class="state err" role="alert" data-testid="import-error">{{ importError() }}</p>
        }
      }
    </div>
  `,
  styleUrl: './pipe-library.component.scss',
})
export class PipeLibraryComponent {
  private readonly api = inject(PipelinesApiService);

  readonly library = input<PipeLibrary | undefined>(undefined);
  readonly error = input('');
  readonly context = input<PipelinesContext | undefined>(undefined);

  /** A pipe was chosen with a click or Enter: add it where there is room. */
  readonly add = output<PipeContract>();
  readonly retry = output<void>();
  /** A pipe was imported into the project: the library has one more. */
  readonly imported = output<PipeContract>();

  protected readonly query = signal('');
  protected readonly words = computed(() =>
    this.query().toLowerCase().split(/\s+/).filter(Boolean),
  );
  protected readonly registryPipes = signal<readonly RegistryPipe[]>([]);
  protected readonly registryLoading = signal(false);
  protected readonly registryError = signal('');
  protected readonly importing = signal('');
  protected readonly importError = signal('');
  protected readonly copied = signal('');

  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private search$?: Subscription;
  private import$?: Subscription;

  /** A flag in pieces that may each end a line: after `=`, `:`, `/` and `,`, never inside a name. */
  protected flagParts(flag: string): readonly string[] {
    return flag.split(/(?<=[=:/,])/);
  }

  protected readonly groups = computed<readonly LibraryGroup[]>(() => {
    const library = this.library();
    if (!library) return [];
    const words = this.words();
    return GROUPS.map((group) => ({
      ...group,
      items: library[group.id]
        .filter((pipe) => matches(pipe, words))
        .map((pipe) => ({
          pipe,
          availability: pipeAvailability(pipe),
          ports: portsSummary(pipe),
        })),
    })).filter((group) => group.items.length || !words.length);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.searchTimer);
      this.search$?.unsubscribe();
      this.import$?.unsubscribe();
    });
  }

  protected label(item: LibraryItem): string {
    const pipe = item.pipe;
    return (
      `${pipe.title || pipe.id}, ${pipe.kind}, ${item.ports}. ` +
      (item.availability.usable
        ? 'Press Enter to add it to the pipeline.'
        : `Not available: ${item.availability.reason}`)
    );
  }

  protected setQuery(value: string): void {
    this.query.set(value);
    clearTimeout(this.searchTimer);
    this.search$?.unsubscribe();
    this.registryError.set('');
    const query = value.trim();
    if (!query) {
      this.registryPipes.set([]);
      this.registryLoading.set(false);
      return;
    }
    this.registryLoading.set(true);
    this.searchTimer = setTimeout(
      () => this.searchRegistry(query),
      REGISTRY_SEARCH_DEBOUNCE_MS,
    );
  }

  private searchRegistry(query: string): void {
    const context = this.context();
    if (!context) {
      this.registryLoading.set(false);
      return;
    }
    this.search$ = this.api.searchRegistry(context, query).subscribe({
      next: (result) => {
        const have = new Set(
          (this.library()?.project ?? []).map((pipe) => pipe.id),
        );
        this.registryPipes.set(
          result.pipes.filter((pipe) => !have.has(pipe.id.split('/').pop() ?? '')),
        );
        this.registryLoading.set(false);
      },
      error: (error) => {
        const failure = toPipelineApiError(error);
        this.registryPipes.set([]);
        this.registryLoading.set(false);
        this.registryError.set(
          failure.status === 404
            ? 'The registry could not be reached from this agent. The pipes above still work.'
            : failure.message,
        );
      },
    });
  }

  protected pick(item: LibraryItem): void {
    if (item.availability.usable) this.add.emit(item.pipe);
  }

  protected onDragStart(event: DragEvent, item: LibraryItem): void {
    if (!item.availability.usable || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(PIPE_DRAG_TYPE, item.pipe.ref);
    event.dataTransfer.setData('text/plain', item.pipe.ref);
    event.dataTransfer.effectAllowed = 'copy';
  }

  protected importPipe(pipe: RegistryPipe): void {
    const context = this.context();
    if (!context || this.importing()) return;
    this.importing.set(pipe.id);
    this.importError.set('');
    this.import$ = this.api.importPipe(context, pipe.id).subscribe({
      next: (result) => {
        this.importing.set('');
        this.registryPipes.update((pipes) =>
          pipes.filter((candidate) => candidate.id !== pipe.id),
        );
        this.imported.emit(result.pipe);
      },
      error: (error) => {
        const failure = toPipelineApiError(error);
        this.importing.set('');
        this.importError.set(
          failure.writeRefused
            ? 'Importing changes the project, and this agent is read-only. Restart it with `datatug serve --allow-writes`, or run `datatug pipe import ' +
                pipe.id +
                '` in a terminal.'
            : failure.hint
              ? `${failure.message} (${failure.hint})`
              : failure.message,
        );
      },
    });
  }

  protected copy(text: string): void {
    void navigator.clipboard?.writeText(text).then(
      () => this.copied.set(text),
      () => this.copied.set(''),
    );
  }
}
