import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
  IonBackButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonItemDivider,
  IonLabel,
  IonMenuButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { Subject, catchError, map, of, switchMap, takeUntil, tap } from 'rxjs';
import { PageContentComponent } from '../components/page-content/page-content.component';
import {
  IProjectRef,
  isPersonalCloudProjectRef,
} from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';
import { CloudProjectActionsComponent } from './cloud-project-actions.component';
import { LocalProjectActionsComponent } from './local-project-actions.component';
import { ProjectAssetsReadService } from '../services/project/project-assets-read.service';
import { ProjectTracker } from '../services/nav/contexts/project.tracker';
import { ProjectTeamsSectionComponent } from '../teams/project-teams-section.component';

/**
 * Project settings: the Teams section plus the project's lifecycle actions (Archive, Restore, Delete). Reached from
 * Settings in the project header's ⋯ menu; `menu`, the page's former address, redirects here.
 */
@Component({
  selector: 'sneat-datatug-project-settings-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonBackButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItemDivider,
    IonLabel,
    IonMenuButton,
    IonSpinner,
    IonTitle,
    IonToolbar,
    PageContentComponent,
    ProjectTeamsSectionComponent,
    CloudProjectActionsComponent,
    LocalProjectActionsComponent,
  ],
  styles: `
    .no-actions {
      margin: 0;
      color: var(--dt-text-muted);
    }
  `,
  template: `
    <ion-header
      ><ion-toolbar color="light">
        <ion-buttons slot="start"
          ><ion-menu-button /><ion-back-button [defaultHref]="overviewHref()"
        /></ion-buttons>
        <ion-title>Project settings</ion-title>
      </ion-toolbar></ion-header
    >
    <ion-content color="light"
      ><sneat-datatug-page-content>
        <sneat-datatug-project-teams-section />
        <ion-card>
          <ion-item-divider color="light"
            ><ion-label>Project actions</ion-label></ion-item-divider
          >
          <ion-card-content>
            @if (projectRef(); as ref) {
              <sneat-datatug-cloud-project-actions
                [projectRef]="ref"
                [environmentCount]="environmentCount()"
              />
              <sneat-datatug-local-project-actions [projectRef]="ref" />
              @if (noActions()) {
                <p class="no-actions" data-testid="project-settings-no-actions">
                  There are no project actions for you here: only the project's
                  owner can archive it.
                </p>
              }
            } @else {
              <ion-spinner /> Loading project actions…
            }
          </ion-card-content>
        </ion-card>
      </sneat-datatug-page-content></ion-content
    >
  `,
})
export class ProjectSettingsPageComponent implements OnDestroy {
  private readonly assets = inject(ProjectAssetsReadService);
  private readonly destroyed = new Subject<void>();
  private readonly scopeChanged = new Subject<void>();
  protected readonly projectRef = signal<IProjectRef | undefined>(undefined);
  protected readonly environmentCount = signal<number | undefined>(undefined);
  private readonly cloudActions = viewChild(CloudProjectActionsComponent);
  private readonly localActions = viewChild(LocalProjectActionsComponent);
  /** Neither lifecycle control offers this viewer anything: the card says why instead of standing empty. */
  protected readonly noActions = computed(
    () =>
      !this.cloudActions()?.showActions() && !this.localActions()?.available(),
  );

  constructor() {
    const route = inject(ActivatedRoute);
    new ProjectTracker(this.destroyed, route).projectRef
      .pipe(
        tap((ref) => {
          this.projectRef.set(ref);
          this.environmentCount.set(undefined);
          this.scopeChanged.next();
        }),
        switchMap((ref) => {
          if (!ref || !isPersonalCloudProjectRef(ref)) return of(undefined);
          // Delete needs a loaded, empty environment list; the same scoped service the overview uses.
          return this.assets.environments(ref).pipe(
            map((items) => items.length),
            catchError(() => of(undefined)),
            takeUntil(this.scopeChanged),
          );
        }),
        takeUntil(this.destroyed),
      )
      .subscribe((count) => this.environmentCount.set(count));
  }

  protected overviewHref(): string {
    return projectPageHref(this.projectRef(), 'overview');
  }

  ngOnDestroy(): void {
    this.scopeChanged.next();
    this.scopeChanged.complete();
    this.destroyed.next();
    this.destroyed.complete();
  }
}
