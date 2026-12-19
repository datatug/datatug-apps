import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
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
  AlertController,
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
 * Below this width of the designer itself (the window less the app's menu) the library and the inspector start
 * collapsed, so the canvas has the room: with both open a canvas narrower than ~650px shows little of a pipeline.
 */
const ROOMY_DESIGNER = 1200;
const PANELS_KEY = 'datatug.pipelines.designer.panels';

interface Panels {
  readonly library: boolean;
  readonly inspector: boolean;
}

/** The side panels as the user last left them; `undefined` until they first choose. */
function storedPanels(): Panels | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(PANELS_KEY) ?? 'null') as Partial<Panels> | null;
    if (saved && typeof saved.library === 'boolean' && typeof saved.inspector === 'boolean')
      return { library: saved.library, inspector: saved.inspector };
  } catch {
    // No storage, or not ours: the default.
  }
  return undefined;
}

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
  private readonly injector = inject(Injector);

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
  /** Wide screens: which side panels are shown next to the canvas (remembered). */
  protected readonly panels = signal<Panels>(
    storedPanels() ?? { library: true, inspector: true },
  );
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

    // Closing or reloading the tab while the agent does not hold every edit: the browser asks first.
    const warn = (event: BeforeUnloadEvent): void => {
      if (!this.store.unsavedWork()) return;
      void this.store.flush();
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    destroyRef.onDestroy(() => window.removeEventListener('beforeunload', warn));

    // Until the user chooses, the panels are open only where the canvas keeps room beside them.
    if (!storedPanels()) {
      const host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
      afterNextRender(() => {
        const roomy = (host.clientWidth || innerWidth) >= ROOMY_DESIGNER;
        this.panels.set({ library: roomy, inspector: roomy });
      });
    }

    if (typeof matchMedia === 'function') {
      const media = matchMedia(SMALL_SCREEN);
      const apply = () => {
        this.small.set(media.matches);
        this.store.compact.set(media.matches);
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

    // A pipeline that opens with nothing to report gives the dock's height to the canvas; one with findings shows
    // them. Decided once per pipeline: after that the dock stays as the user leaves it.
    let dockDecidedFor = '';
    effect(() => {
      if (this.store.phase() !== 'ready') return;
      const id = this.store.pipelineId();
      if (id === dockDecidedFor) return;
      dockDecidedFor = id;
      const findings = untracked(() => this.problemCount());
      untracked(() => this.dockOpen.set(findings > 0 && !this.small()));
    });

    // A run that fails brings its findings forward; a run that starts shows itself.
    effect(() => {
      const state = this.store.run()?.state;
      if (state === 'running' || state === 'pending')
        untracked(() => this.show('run'));
    });
  }

  /**
   * The route guard: leaving sends what is waiting first. Only when the agent cannot take it (a conflict, a
   * read-only agent, a failed save) does the user choose between staying and dropping those edits.
   */
  async canLeave(): Promise<boolean> {
    if (!this.store.unsavedWork()) return true;
    if (await this.store.flush()) return true;
    const why =
      this.store.saveState() === 'conflict'
        ? 'This pipeline was changed elsewhere, so your edits were not saved.'
        : this.store.saveState() === 'read-only'
          ? 'This agent is read-only, so your edits were not saved.'
          : `Your edits could not be saved${this.store.saveError() ? `: ${this.store.saveError()}` : '.'}`;
    const alert = await this.injector.get(AlertController).create({
      header: 'Leave without your edits?',
      message: `${why} If you leave now they are lost.`,
      buttons: [
        { text: 'Stay', role: 'cancel' },
        { text: 'Leave and lose them', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    return role === 'destructive';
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

  /** The panel's button: a drawer over the canvas on a phone, a collapsible column on a wide screen. */
  protected togglePanel(which: 'library' | 'inspector'): void {
    if (this.small()) {
      this.toggleDrawer(which);
      return;
    }
    const next = { ...this.panels(), [which]: !this.panels()[which] };
    this.panels.set(next);
    try {
      localStorage.setItem(PANELS_KEY, JSON.stringify(next));
    } catch {
      // Not remembered: still applies to this page.
    }
  }

  protected panelShown(which: 'library' | 'inspector'): boolean {
    return this.small() ? this.drawer() === which : this.panels()[which];
  }

  protected arrange(): void {
    const canvas = this.canvas();
    if (canvas) canvas.arrange();
    else this.store.autoLayout();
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
