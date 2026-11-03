import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  inject,
  signal,
  viewChild,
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
import { ISpaceRoleAssignment } from '@sneat/space-models';
import { Subject, takeUntil } from 'rxjs';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { IProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';
import { ProjectTracker } from '../services/nav/contexts/project.tracker';
import { ProjectSpaceAccessPanelComponent } from './project-space-access-panel.component';

/**
 * Compatibility page for the former project team access address. The native access panel is embedded in the
 * Project menu's Teams section now; this shell keeps the standalone address working without nested headers,
 * contents or cards, and exposes the panel's controller to the existing page specs.
 */
@Component({
  selector: 'sneat-datatug-project-space-access-page',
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
    ProjectSpaceAccessPanelComponent,
  ],
  template: `
    <ion-header
      ><ion-toolbar color="light"
        ><ion-buttons slot="start"
          ><ion-menu-button /><ion-back-button
            [defaultHref]="teamsHref()" /></ion-buttons
        ><ion-title>Project team access</ion-title></ion-toolbar
      ></ion-header
    >
    <ion-content color="light"
      ><sneat-datatug-page-content
        ><sneat-datatug-project-space-access-panel /></sneat-datatug-page-content
    ></ion-content>
  `,
})
export class ProjectSpaceAccessPageComponent implements OnDestroy {
  private readonly destroyed = new Subject<void>();
  private readonly panel = viewChild(ProjectSpaceAccessPanelComponent);
  protected readonly projectRef = signal<IProjectRef | undefined>(undefined);

  constructor() {
    const route = inject(ActivatedRoute);
    new ProjectTracker(this.destroyed, route).projectRef
      .pipe(takeUntil(this.destroyed))
      .subscribe((ref) => this.projectRef.set(ref));
  }

  protected teamsHref(): string {
    return projectPageHref(this.projectRef(), 'settings');
  }

  reload(): void {
    this.panel()?.reload();
  }

  edit(id: string): void {
    this.panel()?.edit(id);
  }

  confirm(): Promise<void> {
    return this.panel()?.confirm() ?? Promise.resolve();
  }

  cancelPreview(): void {
    this.panel()?.cancelPreview();
  }

  refreshPreview(): Promise<void> {
    return this.panel()?.refreshPreview() ?? Promise.resolve();
  }

  readmit(row: ISpaceRoleAssignment): Promise<void> {
    return this.panel()?.readmit(row) ?? Promise.resolve();
  }

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }
}
