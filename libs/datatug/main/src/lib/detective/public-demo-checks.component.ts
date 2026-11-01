import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router, RouterLink, UrlTree } from '@angular/router';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
} from '@ionic/angular';
import { ellipsisVertical, shieldCheckmarkOutline } from 'ionicons/icons';
import { ListCardComponent } from '../components/list-card/list-card.component';
import { matchesListFilter } from '../components/list-card/list-filter';
import {
  ListSortDirection,
  SORT_BY_NAME,
  SORT_BY_NEWEST,
} from '../components/list-card/list-sort';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';
import { sortByNameOrCreatedAt } from '../lists/created-at-sort';
import { CheckSummary, summarizeCheck } from './check-summary';
import { DemoNoticeComponent } from './demo-notice.component';
import { equalProjectRef, IProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';
import { CheckDefinition, CheckRun } from './models';
import {
  PublicDemoChecksService,
  publicCheckUnsupported,
} from './public-demo-checks.service';
import { ValidationRunResultsComponent } from './validation-run-results.component';

@Component({
  selector: 'sneat-public-demo-checks',
  templateUrl: './public-demo-checks.component.html',
  styleUrl: './detective-pages.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonButton,
    IonCard,
    IonCardContent,
    IonIcon,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    DemoNoticeComponent,
    ListCardComponent,
    NoticeCardComponent,
    ValidationRunResultsComponent,
  ],
})
export class PublicDemoChecksComponent {
  readonly project = input.required<IProjectRef>();
  readonly checkId = input<string>();
  /** Title and text of the demo notice; the page that shows the demo can word them for its own project. */
  readonly noticeTitle = input('Public demo');
  readonly noticeParagraphs = input<readonly string[]>([
    'Browse saved Checks and run them in your browser against the demo project’s pinned sample data.',
    'This demo is read-only. Results stay in this visit; they are not saved or shared. Authoring, inputs, nested Checks and other sources require a connected project store.',
  ]);
  protected readonly sortOptions = [SORT_BY_NAME, SORT_BY_NEWEST] as const;
  protected readonly rowIcon = shieldCheckmarkOutline;
  protected readonly manageIcon = ellipsisVertical;
  protected readonly managing = signal(false);
  private readonly lifecycle = inject(ProjectLifecycleService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly loadedProject = signal<IProjectRef | undefined>(undefined);
  protected async manageCheck(): Promise<void> {
    const check = this.current(),
      ref = this.project();
    if (
      !check ||
      !equalProjectRef(this.loadedProject(), ref) ||
      this.busy() ||
      this.managing()
    )
      return;
    const current = () =>
      !this.destroyRef.destroyed &&
      equalProjectRef(ref, this.project()) &&
      equalProjectRef(this.loadedProject(), ref) &&
      this.current()?.id === check.id;
    this.managing.set(true);
    try {
      await this.lifecycle.manage(
        ref,
        { kind: 'check', id: check.id },
        check.title,
        { scopeCurrent: current },
      );
    } catch {
      if (current())
        this.error.set('Item management could not be opened. Try again.');
    } finally {
      this.managing.set(false);
    }
  }
  protected readonly filter = signal('');
  protected readonly sort = signal<string>(SORT_BY_NAME.id);
  protected readonly direction = signal<ListSortDirection>('asc');
  private readonly service = inject(PublicDemoChecksService);
  protected readonly checks = signal<CheckDefinition[]>([]);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly runs = signal<CheckRun[]>([]);
  protected readonly selectedRun = signal<CheckRun | undefined>(undefined);
  /** Rows of the list card: filtered by title, id, description and what the check looks at, then sorted. */
  protected readonly rows = computed(() => {
    const filter = this.filter();
    const matching = this.checks()
      .map((check) => ({
        check,
        summary: summarizeCheck(check) satisfies CheckSummary,
        name: check.title || check.id,
        createdAt: check.createdAt,
      }))
      .filter((row) =>
        matchesListFilter(
          filter,
          row.check.title,
          row.check.id,
          row.check.description,
          row.summary.targets,
          row.summary.expectations,
        ),
      );
    return sortByNameOrCreatedAt(matching, this.sort(), this.direction());
  });
  protected readonly current = computed(() =>
    this.checks().find((check) => check.id === this.checkId()),
  );
  protected readonly unsupported = computed(() =>
    this.current()
      ? publicCheckUnsupported(this.current() as CheckDefinition)
      : '',
  );
  protected readonly history = computed(() =>
    this.runs().filter((run) => run.checkId === this.checkId()),
  );
  protected readonly displayedRun = computed(
    () => this.selectedRun() || this.history()[0],
  );
  private generation = 0;
  private readonly load = effect((onCleanup) => {
    const project = this.project();
    let active = true;
    this.loadedProject.set(undefined);
    this.checks.set([]);
    this.runs.set([]);
    void this.loadChecks(project, () => active);
    onCleanup(() => {
      active = false;
      this.generation++;
    });
  });
  private readonly selection = effect(() => {
    this.checkId();
    this.generation++;
    this.busy.set(false);
    this.error.set('');
    this.selectedRun.set(undefined);
  });
  protected url(id?: string): UrlTree {
    return this.router.parseUrl(
      projectPageHref(this.project(), id ? ['checks', id] : 'checks'),
    );
  }
  protected queryUrl(id: string): UrlTree {
    const url = this.router.parseUrl(
      projectPageHref(this.project(), ['query', id]),
    );
    url.queryParams = { ...url.queryParams, id };
    return url;
  }
  protected expected(check: CheckDefinition): string {
    return check.steps
      .flatMap((step) => step.validators || [])
      .map(
        (v) =>
          `${v.id}: ${v.kind} ${v.expected?.type === 'integer' ? v.expected.value : ''}`,
      )
      .join(' · ');
  }
  private async loadChecks(
    project: IProjectRef,
    active: () => boolean,
  ): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const checks = await this.service.load(project);
      if (active() && equalProjectRef(project, this.project())) {
        this.loadedProject.set(structuredClone(project));
        this.checks.set(checks);
      }
    } catch (error) {
      if (active())
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Could not load public Checks.',
        );
    } finally {
      if (active()) this.loading.set(false);
    }
  }
  protected retry(): void {
    const generation = this.generation;
    void this.loadChecks(this.project(), () => generation === this.generation);
  }
  protected async run(): Promise<void> {
    const check = this.current();
    if (!check || this.busy() || this.unsupported()) return;
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      const run = await this.service.run(this.project(), check);
      if (generation !== this.generation) return;
      this.runs.update((runs) => [run, ...runs].slice(0, 12));
      this.selectedRun.set(run);
    } catch (error) {
      if (generation === this.generation)
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Could not run this public Check.',
        );
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
