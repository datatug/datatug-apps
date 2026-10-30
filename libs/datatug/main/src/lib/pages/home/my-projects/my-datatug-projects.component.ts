import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  ensureImagePlaceholderStyles,
  ImagePlaceholderDirective,
} from '../image-placeholder.directive';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  OnDestroy,
  inject,
  input,
  signal,
} from '@angular/core';
import { addIcons } from 'ionicons';
import { archiveOutline, chevronDown, chevronUp } from 'ionicons/icons';
import {
  IonButton,
  IonButtons,
  IonCard,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
} from '@ionic/angular';
import {
  allUserProjectsAsFlatList,
  IDatatugProjectBriefWithIdAndStoreRef,
  IProjectAndStore,
} from '../../../models/interfaces';
import { uniqueProjectsByRef } from '../../../models/project-list';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import {
  DatatugUserService,
  IDatatugUserState,
} from '../../../services/base/datatug-user-service';
import { takeUntil } from 'rxjs/operators';
import { Subject } from 'rxjs';
import { Router } from '@angular/router';
import { ISneatAuthState, SneatAuthStateService } from '@sneat/auth-core';
import { STORE_TYPE_GITHUB } from '@sneat/core';
import { NewProjectService } from '../../../project/new-project/new-project.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import {
  DEMO_PROJECT_REF,
  MY_DATA_PROJECT_REF,
} from '../../../nav/github-project-address';
import { IProjectContext } from '../../../nav/nav-models';
import {
  forgetProjectCount,
  rememberedProjectCount,
  rememberProjectCount,
} from '../home-memory';
import { LoadingItemsComponent } from '../loading-items-component';
import { DetectiveDemoStarterComponent } from '../../../detective/detective-demo-starter.component';

const skeletonRowsFor = (count: number): readonly number[] =>
  Array.from({ length: count }, (_, i) => i);

interface DemoProjectOption {
  readonly project: IDatatugProjectBriefWithIdAndStoreRef;
  /** Stable slot id: `data-demo-slot` and the `open-demo-<provider>` test id. */
  readonly provider: string;
  /** Small caps line above the title. */
  readonly label: string;
  readonly summary: string;
  readonly action: string;
  readonly visual: string;
}

@Component({
  selector: 'sneat-datatug-my-projects',
  templateUrl: './my-datatug-projects.component.html',
  styleUrl: './my-datatug-projects.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    ImagePlaceholderDirective,
    LoadingItemsComponent,
    IonCard,
    IonItem,
    IonLabel,
    IonButtons,
    IonButton,
    IonIcon,
    IonItemDivider,
    IonList,
    DetectiveDemoStarterComponent,
  ],
})
export class MyDatatugProjectsComponent implements OnDestroy {
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly navService = inject(DatatugNavService);
  private readonly sneatAuthStateService = inject(SneatAuthStateService);
  private readonly datatugUserService = inject(DatatugUserService);
  private readonly newProjectService = inject(NewProjectService);
  private readonly router = inject(Router);
  private readonly changeDetectorRef = inject(ChangeDetectorRef);

  readonly title = input<string>();

  public datatugUserState?: IDatatugUserState;
  public userRecordLoaded = false;

  public authState?: ISneatAuthState;

  /**
   * Skeleton rows shown while a returning user's record loads: as many as the projects that user had last
   * time, so the list keeps its final height. Empty when nothing is remembered (the usual loading row is
   * shown). Before auth settles it is the last remembered user's count; once the user is known, theirs.
   */
  public skeletonRows: readonly number[] = skeletonRowsFor(
    rememberedProjectCount(),
  );

  private readonly destroyed = new Subject<void>();
  public projects?: IProjectAndStore[];
  /** Archived personal cloud projects, listed apart under a collapsed "Archived" row. */
  protected readonly archivedProjects = signal<IProjectAndStore[]>([]);
  protected readonly showArchived = signal(false);
  // The shared demo lives in datatug/datatug-demo-project/demo-project-1 and "My DataTug Data" in datatug/my-data.
  // Their project ids and addresses come from DEMO_PROJECT_REF and MY_DATA_PROJECT_REF.
  public demoProjects: IDatatugProjectBriefWithIdAndStoreRef[] = [
    {
      id: DEMO_PROJECT_REF.projectId,
      access: 'public',
      store: { ref: { type: STORE_TYPE_GITHUB, id: 'github.com' } },
      title: 'DataTug public demo',
    },
    {
      id: MY_DATA_PROJECT_REF.projectId,
      access: 'public',
      store: { ref: { type: STORE_TYPE_GITHUB, id: 'github.com' } },
      title: 'My DataTug Data',
    },
  ];

  // Add another option here when a real hosted demo is ready. Each slot owns
  // its provider label, honest capabilities, and the existing project target.
  public readonly demoOptions: readonly DemoProjectOption[] = [
    {
      project: this.demoProjects[0],
      provider: 'GitHub',
      label: 'Public · GitHub',
      summary: 'Browse the project and three saved Chinook SQL examples.',
      action: 'Open public demo',
      visual: 'assets/home/demo-public-pencil.webp',
    },
    {
      project: this.demoProjects[1],
      provider: 'Account',
      label: 'Your account',
      summary: 'View your DataTug data with DataTug',
      action: 'Open my data',
      visual: 'assets/home/demo-my-data-pencil.webp',
    },
  ];

  public showDemoProjects = true;

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }

  constructor() {
    addIcons({ archiveOutline, chevronDown, chevronUp });
    ensureImagePlaceholderStyles(inject(DOCUMENT));
    // OnPush + markForCheck: state is driven by an observable, so the component
    // is only re-checked when its own data emits (not when an unrelated change
    // detection pass — e.g. the lazy menu activating — runs), which avoids
    // ExpressionChangedAfterItHasBeenChecked (NG0100).
    this.datatugUserService.datatugUserState
      .pipe(takeUntil(this.destroyed))
      .subscribe({
        next: (datatugUserState) => {
          this.authState = datatugUserState;
          this.userRecordLoaded =
            !!datatugUserState?.record || datatugUserState.record === null;
          const { record } = datatugUserState;
          if (record || record == null) {
            const all = uniqueProjectsByRef(
              allUserProjectsAsFlatList(record?.datatug?.stores),
              (item) => item.ref,
            );
            this.projects = all.filter((item) => !item.project.archived);
            this.archivedProjects.set(
              all.filter((item) => item.project.archived),
            );
          }
          if (datatugUserState.status === 'notAuthenticated') {
            forgetProjectCount();
            this.skeletonRows = [];
          } else if (datatugUserState.status === 'authenticated') {
            const uid = datatugUserState.user?.uid;
            if (this.userRecordLoaded) {
              if (uid) {
                rememberProjectCount(uid, this.projects?.length ?? 0);
              }
            } else {
              // The user is known now: only their own remembered count may reserve space.
              this.skeletonRows = skeletonRowsFor(
                uid ? rememberedProjectCount(uid) : 0,
              );
            }
          }
          this.changeDetectorRef.markForCheck();
        },
        error: this.errorLogger.logErrorHandler(
          'Failed to get datatug user state',
        ),
      });
  }

  goDemoProject(project: IDatatugProjectBriefWithIdAndStoreRef): void {
    const projectContext: IProjectContext = {
      ref: { projectId: project.id, storeId: project.store.ref.type },
      brief: project,
      store: project.store,
    };
    this.navService.goProject(projectContext);
  }

  goProject(project: IProjectAndStore): void {
    const projectContext: IProjectContext = {
      ref: project.ref,
      brief: project.project,
      store: { ref: project.store, brief: project.store },
    };
    this.navService.goProject(projectContext);
  }

  addProject(): void {
    if (this.authState?.status === 'authenticated') {
      this.newProjectService.navigateToNewProjectPage();
      return;
    }

    const newProjectUrl = this.router.serializeUrl(
      this.router.createUrlTree(['/new-project'], {
        queryParams: { returnUrl: this.router.url },
      }),
    );
    void this.router.navigateByUrl(
      this.router.createUrlTree(['/login'], {
        queryParams: { returnTo: newProjectUrl },
      }),
    );
  }
}
