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
} from '@angular/core';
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
import { DEMO_PROJECT_REF } from '../../../nav/github-project-address';
import { IProjectContext } from '../../../nav/nav-models';
import { rememberedProjectCount, rememberProjectCount } from '../home-memory';
import { LoadingItemsComponent } from '../loading-items-component';
import { DetectiveDemoStarterComponent } from '../../../detective/detective-demo-starter.component';

interface DemoProjectOption {
  readonly project: IDatatugProjectBriefWithIdAndStoreRef;
  readonly provider: string;
  readonly summary: string;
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
   * Skeleton rows shown while a returning user's record loads: as many as the projects they had last time,
   * so the list keeps its final height. Empty when nothing is remembered (the usual loading row is shown).
   */
  public readonly skeletonRows: readonly number[] = Array.from(
    { length: rememberedProjectCount() },
    (_, i) => i,
  );

  private readonly destroyed = new Subject<void>();
  public projects?: IProjectAndStore[];
  // The shared demo lives in datatug/datatug-demo-project/demo-project-1.
  // Its nested project id and address come from DEMO_PROJECT_REF.
  public demoProjects: IDatatugProjectBriefWithIdAndStoreRef[] = [
    {
      id: DEMO_PROJECT_REF.projectId,
      access: 'public',
      store: { ref: { type: STORE_TYPE_GITHUB, id: 'github.com' } },
      title: 'DataTug public demo',
    },
  ];

  // Add another option here when a real hosted demo is ready. Each slot owns
  // its provider label, honest capabilities, and the existing project target.
  public readonly demoOptions: readonly DemoProjectOption[] = [
    {
      project: this.demoProjects[0],
      provider: 'GitHub',
      summary: 'Browse the project and three saved Chinook SQL examples.',
    },
  ];

  public showDemoProjects = true;

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }

  constructor() {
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
            this.projects = allUserProjectsAsFlatList(record?.datatug?.stores);
          }
          if (datatugUserState.status === 'notAuthenticated') {
            rememberProjectCount(undefined);
          } else if (
            datatugUserState.status === 'authenticated' &&
            this.userRecordLoaded
          ) {
            rememberProjectCount(this.projects?.length);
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
