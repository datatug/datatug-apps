import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnDestroy,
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
import { Subject, takeUntil } from 'rxjs';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { projectPageHref } from '../nav/project-page-href';
import { ProjectTracker } from '../services/nav/contexts/project.tracker';
import { IProjectRef } from '../core/project-context';
import { ProjectTeamsSectionComponent } from './project-teams-section.component';

/**
 * Compatibility page for the former project Teams address. The Project menu page owns the Teams section now;
 * `/teams` redirects there, and this page stays as the standalone surface the existing page specs exercise.
 */
@Component({
  selector: 'sneat-datatug-project-teams-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonBackButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonMenuButton,
    IonTitle,
    IonToolbar,
    PageContentComponent,
    ProjectTeamsSectionComponent,
  ],
  template: `
    <ion-header
      ><ion-toolbar color="light">
        <ion-buttons slot="start"
          ><ion-menu-button /><ion-back-button [defaultHref]="overviewHref()"
        /></ion-buttons>
        <ion-title>Project teams</ion-title>
      </ion-toolbar></ion-header
    >
    <ion-content color="light"
      ><sneat-datatug-page-content>
        <sneat-datatug-project-teams-section
          [legacyOnly]="true"
        /> </sneat-datatug-page-content
    ></ion-content>
  `,
})
export class ProjectTeamsPageComponent implements OnDestroy {
  private readonly destroyed = new Subject<void>();
  private readonly projectRef = signal<IProjectRef | undefined>(undefined);

  constructor() {
    new ProjectTracker(this.destroyed, inject(ActivatedRoute)).projectRef
      .pipe(takeUntil(this.destroyed))
      .subscribe((ref) => this.projectRef.set(ref));
  }

  protected overviewHref(): string {
    return projectPageHref(this.projectRef(), 'overview');
  }

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }
}
