import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  inject,
  signal,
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
import { GraphActionsComponent } from '../codegrapher/graph-actions.component';
import { CloudProjectActionsComponent } from '../project/cloud-project-actions.component';
import { LocalProjectActionsComponent } from '../project/local-project-actions.component';
import { ProjectAssetsReadService } from '../services/project/project-assets-read.service';
import { ProjectTracker } from '../services/nav/contexts/project.tracker';
import { ProjectTeamsSectionComponent } from './project-teams-section.component';

/**
 * The Project menu: the Teams section plus the project's existing lifecycle actions. Reached from the project
 * overview header's ⋯ button; it is not a standalone Teams page and does not replace the global Teams menu.
 */
@Component({
  selector: 'sneat-datatug-project-menu-page',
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
    GraphActionsComponent,
    CloudProjectActionsComponent,
    LocalProjectActionsComponent,
  ],
  template: `
    <ion-header
      ><ion-toolbar color="light">
        <ion-buttons slot="start"
          ><ion-menu-button /><ion-back-button [defaultHref]="overviewHref()"
        /></ion-buttons>
        <ion-title>Project menu</ion-title>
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
              <sneat-datatug-graph-actions [projectRef]="ref" />
              <sneat-datatug-cloud-project-actions
                [projectRef]="ref"
                [environmentCount]="environmentCount()"
              />
              <sneat-datatug-local-project-actions [projectRef]="ref" />
            } @else {
              <ion-spinner /> Loading project actions…
            }
          </ion-card-content>
        </ion-card>
      </sneat-datatug-page-content></ion-content
    >
  `,
})
export class ProjectMenuPageComponent implements OnDestroy {
  private readonly assets = inject(ProjectAssetsReadService);
  private readonly destroyed = new Subject<void>();
  private readonly scopeChanged = new Subject<void>();
  protected readonly projectRef = signal<IProjectRef | undefined>(undefined);
  protected readonly environmentCount = signal<number | undefined>(undefined);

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
