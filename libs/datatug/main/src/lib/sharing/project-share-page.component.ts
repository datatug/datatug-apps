import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonMenuButton,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { Subject, of } from 'rxjs';
import {
  catchError,
  distinctUntilChanged,
  map,
  switchMap,
  takeUntil,
  tap,
} from 'rxjs/operators';
import { IProjectRef, equalProjectRef } from '../core/project-context';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { projectPageHref } from '../nav/project-page-href';
import { ProjectTracker } from '../services/nav/contexts/project.tracker';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { ProjectShareComponent } from './project-share.component';

/** The `share` page of a DataTug Cloud Space project (journey REQ share-with-a-friend). */
@Component({
  selector: 'sneat-datatug-project-share-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonBackButton,
    IonTitle,
    IonContent,
    PageContentComponent,
    ProjectShareComponent,
  ],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start">
          <ion-menu-button />
          <ion-back-button [defaultHref]="overviewHref()" />
        </ion-buttons>
        <ion-title>Share {{ title() || 'project' }}</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content color="light">
      <sneat-datatug-page-content>
        <sneat-datatug-project-share
          [projectRef]="projectRef()"
          [projectTitle]="title()"
        />
      </sneat-datatug-page-content>
    </ion-content>
  `,
})
export class ProjectSharePageComponent implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly projectQueries = inject(ProjectQueryApiService);
  private readonly destroyed = new Subject<void>();

  protected readonly projectRef = signal<IProjectRef | undefined>(undefined);
  protected readonly title = signal<string | undefined>(undefined);
  protected readonly overviewHref = computed(() =>
    projectPageHref(this.projectRef(), 'overview'),
  );

  constructor() {
    new ProjectTracker(this.destroyed, this.route).projectRef
      .pipe(
        distinctUntilChanged((a, b) => equalProjectRef(a, b)),
        tap((ref) => {
          this.projectRef.set(ref);
          this.title.set(undefined);
        }),
        // The title is only for the page header and the invite message: a failed read keeps the id.
        switchMap((ref) =>
          this.projectQueries.summary(ref).pipe(
            map((summary) => summary?.title || undefined),
            catchError(() => of(undefined)),
          ),
        ),
        takeUntil(this.destroyed),
      )
      .subscribe((title) => this.title.set(title));
  }

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }
}
