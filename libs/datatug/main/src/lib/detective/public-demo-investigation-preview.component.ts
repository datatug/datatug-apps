import { DemoMutationActionsComponent } from '../project/new-project/demo-mutation-actions.component';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonNote,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { tap } from 'rxjs/operators';
import { searchOutline } from 'ionicons/icons';
import { ListCardComponent } from '../components/list-card/list-card.component';
import { matchesListFilter } from '../components/list-card/list-filter';
import {
  ListSortDirection,
  SORT_BY_NAME,
  SORT_BY_NEWEST,
} from '../components/list-card/list-sort';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { sortByNameOrCreatedAt } from '../lists/created-at-sort';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { projectPageHref } from '../nav/project-page-href';
import { isCanonicalPublicDemo } from './public-scenario-catalog';
import { DetectiveDemoStarterComponent } from './detective-demo-starter.component';

export type PublicDemoInvestigationSection = 'sessions' | 'incidents';

const SAMPLES = {
  sessions: {
    id: 'customer-coverage-investigation',
    title: 'Customer coverage investigation',
    description:
      'A sample Session that groups the Chinook customer inventory query with its coverage Checks.',
    story:
      'This pre-recorded example groups the saved inventory query and coverage Checks. The demo baseline comparison expects 60 customers and observes 59; it is not a fresh server result.',
  },
  incidents: {
    id: 'customer-coverage-gap',
    title: 'Customer coverage is one below expected',
    description:
      'A sample Incident example linked to an intentional customer coverage failure.',
    story:
      'This pre-recorded example compares the Chinook demo baseline with the expected count of 60 and observed count of 59. It is not a fresh server result, and opening a Check does not create an Incident.',
  },
} as const;

/** Curated public examples. These objects are display-only and never enter workspace services. */
@Component({
  selector: 'sneat-public-demo-investigation-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DemoMutationActionsComponent,
    RouterLink,
    NgTemplateOutlet,
    IonBackButton,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonMenuButton,
    IonNote,
    IonTitle,
    IonToolbar,
    DetectiveDemoStarterComponent,
    ListCardComponent,
    NoticeCardComponent,
    PageContentComponent,
  ],
  templateUrl: './public-demo-investigation-preview.component.html',
  styleUrl: './public-demo-investigation-preview.component.scss',
})
export class PublicDemoInvestigationPreviewComponent {
  readonly section = input<PublicDemoInvestigationSection | undefined>();
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly navContext = inject(DatatugNavContextService);
  protected readonly projectReady = signal(false);
  private readonly project = toSignal(
    this.navContext.currentProject.pipe(
      tap((project) => {
        if (project?.ref) this.projectReady.set(true);
      }),
    ),
    { initialValue: undefined },
  );
  private readonly routeParams = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  protected readonly sectionKind = computed<PublicDemoInvestigationSection>(
    () =>
      this.section() ??
      (this.route.snapshot.data['section'] === 'incidents'
        ? 'incidents'
        : 'sessions'),
  );
  protected readonly exampleId = computed(
    () => this.routeParams().get('exampleId') ?? undefined,
  );
  protected readonly projectRef = computed(() => this.project()?.ref);
  protected readonly isCanonicalDemo = computed(() =>
    isCanonicalPublicDemo(this.projectRef()),
  );
  protected readonly sample = computed(() => SAMPLES[this.sectionKind()]);
  protected readonly example = computed(() =>
    this.exampleId() === this.sample().id ? this.sample() : undefined,
  );
  protected readonly listing = computed(() => !this.exampleId());
  protected readonly sortOptions = [SORT_BY_NAME, SORT_BY_NEWEST] as const;
  protected readonly sampleIcon = searchOutline;
  protected readonly filter = signal('');
  protected readonly sort = signal<string>(SORT_BY_NAME.id);
  protected readonly direction = signal<ListSortDirection>('asc');
  /** The curated examples of this section (one today); the list card still filters and sorts them. */
  protected readonly samples = computed(() => [this.sample()]);
  protected readonly rows = computed(() => {
    const filter = this.filter();
    return sortByNameOrCreatedAt(
      this.samples()
        .filter((sample) =>
          matchesListFilter(filter, sample.title, sample.description, sample.id),
        )
        .map((sample) => ({ sample, name: sample.title, createdAt: undefined })),
      this.sort(),
      this.direction(),
    );
  });

  protected projectHref(page: string) {
    return this.router.parseUrl(projectPageHref(this.projectRef(), page));
  }

  protected listHref() {
    return this.projectHref(this.sectionKind());
  }

  protected exampleHref(id: string = this.sample().id) {
    return this.projectHref(`${this.sectionKind()}/examples/${id}`);
  }

  protected queryHref() {
    const queryId = 'demodb/chinook-customer-inventory';
    const tree = this.router.parseUrl(
      projectPageHref(this.projectRef(), ['query', queryId]),
    );
    tree.queryParams = { ...tree.queryParams, id: queryId };
    return tree;
  }

  protected checkHref(id: string) {
    return this.projectHref(`checks/${id}`);
  }
}
