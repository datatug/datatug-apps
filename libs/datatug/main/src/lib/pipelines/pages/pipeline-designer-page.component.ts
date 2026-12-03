import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonMenuButton,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { map } from 'rxjs';
import type { IQueryFolder } from '../../models/definition/query-def';
import { QueriesService } from '../../queries/queries.service';
import { PipeLibraryComponent } from '../designer/pipe-library.component';
import { PipelineCanvasComponent } from '../designer/pipeline-canvas.component';
import { PipelineDesignerStore } from '../designer/pipeline-designer.store';
import { PipelineInspectorComponent } from '../designer/pipeline-inspector.component';
import { PipelineLogsComponent } from '../designer/pipeline-logs.component';
import { PipelineProblemsComponent } from '../designer/pipeline-problems.component';
import { PipelineRunPanelComponent } from '../designer/pipeline-run-panel.component';
import { PipelineYamlViewComponent } from '../designer/pipeline-yaml-view.component';
import { PortPreviewComponent } from '../designer/port-preview.component';
import { usePipelinesPageContext } from '../pipelines-page-context';
import type { PipeContract, Problem } from '../pipelines.models';

export type DockTab = 'problems' | 'run' | 'logs' | 'preview' | 'yaml';

/** The ids of the saved queries under a folder, folder-qualified. */
export function flattenQueryIds(folder: IQueryFolder | null | undefined): string[] {
  const ids: string[] = [];
  const walk = (node: IQueryFolder, path: string) => {
    for (const item of node.items ?? [])
      if (item.id) ids.push(path ? `${path}/${item.id}` : item.id);
    for (const child of node.folders ?? [])
      walk(child, path ? `${path}/${child.id}` : child.id);
  };
  if (folder) walk(folder, '');
  return [...new Set(ids)].sort();
}

const SMALL_SCREEN = '(max-width: 767px)';

/**
 * The pipeline designer: the library on one side, the canvas in the middle, the inspector on the other side,
 * and below them problems, the run, its log, previews and the YAML. On a small screen the graph runs top to
 * bottom and the two side panels slide over the canvas.
 */
@Component({
  selector: 'sneat-datatug-pipeline-designer-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [PipelineDesignerStore],
  imports: [
    IonBackButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonMenuButton,
    IonTitle,
    IonToolbar,
    PipeLibraryComponent,
    PipelineCanvasComponent,
    PipelineInspectorComponent,
    PipelineLogsComponent,
    PipelineProblemsComponent,
    PipelineRunPanelComponent,
    PipelineYamlViewComponent,
    PortPreviewComponent,
    RouterLink,
  ],
  templateUrl: './pipeline-designer-page.component.html',
  styleUrl: './pipeline-designer-page.component.scss',
  host: { '(keydown)': 'onKeyDown($event)' },
})
export class PipelineDesignerPageComponent {
  protected readonly store = inject(PipelineDesignerStore);
  protected readonly page = usePipelinesPageContext();
  private readonly route = inject(ActivatedRoute);
  private readonly queries = inject(QueriesService);

  private readonly canvas = viewChild(PipelineCanvasComponent);
  private readonly yamlView = viewChild(PipelineYamlViewComponent);

  protected readonly pipelineId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('pipelineId') ?? '')),
    { initialValue: this.route.snapshot.paramMap.get('pipelineId') ?? '' },
  );

  protected readonly tab = signal<DockTab>('problems');
  protected readonly dockOpen = signal(true);
  /** Small screens: which side panel covers the canvas. */
  protected readonly drawer = signal<'library' | 'inspector' | undefined>(
    undefined,
  );
  protected readonly small = signal(false);
  protected readonly queryIds = signal<readonly string[]>([]);

  protected readonly tabs: readonly { id: DockTab; title: string }[] = [
    { id: 'problems', title: 'Problems' },
    { id: 'run', title: 'Run' },
    { id: 'logs', title: 'Logs' },
    { id: 'preview', title: 'Preview' },
    { id: 'yaml', title: 'YAML' },
  ];

  protected readonly problemCount = computed(
    () => this.store.errorCount() + this.store.warningCount(),
  );

  protected readonly status = computed(() => {
    const errors = this.store.errorCount();
    const problems = `${errors} problem${errors === 1 ? '' : 's'}`;
    switch (this.store.saveState()) {
      case 'saving':
        return { tone: 'busy', text: 'Saving…' };
      case 'unsaved':
        return { tone: 'busy', text: 'Unsaved changes' };
      case 'conflict':
        return { tone: 'bad', text: 'Changed elsewhere' };
      case 'read-only':
        return { tone: 'warn', text: 'Read-only agent' };
      case 'failed':
        return { tone: 'bad', text: 'Not saved' };
      case 'draft':
        return {
          tone: 'warn',
          text: errors ? `Draft — ${problems}` : 'Draft',
        };
      default:
        return errors
          ? { tone: 'warn', text: `Saved — ${problems}` }
          : { tone: 'ok', text: 'Saved' };
    }
  });

  protected readonly canSave = computed(() => {
    const state = this.store.saveState();
    return (
      this.store.phase() === 'ready' &&
      (state === 'draft' || state === 'unsaved' || state === 'failed')
    );
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => this.store.destroy());

    if (typeof matchMedia === 'function') {
      const media = matchMedia(SMALL_SCREEN);
      const apply = () => {
        this.small.set(media.matches);
        this.store.orientation.set(media.matches ? 'tb' : 'lr');
        // A phone has no room for the canvas and an open panel at once.
        if (media.matches) this.dockOpen.set(false);
      };
      apply();
      media.addEventListener('change', apply);
      destroyRef.onDestroy(() => media.removeEventListener('change', apply));
    }

    effect(() => {
      const context = this.page.context();
      const id = this.pipelineId();
      if (context && id) untracked(() => void this.store.open(context, id));
    });

    effect((onCleanup) => {
      const ref = this.page.ref();
      if (!ref || !this.page.supported()) return;
      const folder = this.queries.getLoadedQueriesFolder(ref).subscribe({
        next: (root) => this.queryIds.set(flattenQueryIds(root)),
        error: () => this.queryIds.set([]),
      });
      onCleanup(() => folder.unsubscribe());
    });

    // A run that fails brings its findings forward; a run that starts shows itself.
    effect(() => {
      const state = this.store.run()?.state;
      if (state === 'running' || state === 'pending')
        untracked(() => this.show('run'));
    });
  }

  protected show(tab: DockTab): void {
    this.tab.set(tab);
    this.dockOpen.set(true);
  }

  protected toggleTab(tab: DockTab): void {
    if (this.tab() === tab && this.dockOpen()) this.dockOpen.set(false);
    else this.show(tab);
  }

  protected toggleDrawer(which: 'library' | 'inspector'): void {
    this.drawer.update((open) => (open === which ? undefined : which));
  }

  protected add(contract: PipeContract): void {
    const canvas = this.canvas();
    const at = this.store.nextFreePlace();
    if (canvas) canvas.addAt(contract, at);
    else this.store.addPipe(contract, at);
    this.drawer.set(undefined);
    requestAnimationFrame(() => {
      const id = [...this.store.selectedNodes()][0];
      if (id) this.canvas()?.reveal(id);
    });
  }

  protected reveal(nodeId: string): void {
    this.store.select([nodeId]);
    this.drawer.set(undefined);
    this.canvas()?.reveal(nodeId);
  }

  protected showLine(problem: Problem): void {
    this.show('yaml');
    requestAnimationFrame(() => this.yamlView()?.showLine(problem.line ?? 1));
  }

  protected save(): void {
    void this.store.save().then((saved) => {
      if (!saved && this.store.saveRefused()) this.show('problems');
    });
  }

  protected onKeyDown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      this.save();
    }
  }
}
