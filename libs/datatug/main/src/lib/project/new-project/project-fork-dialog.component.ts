import { ProjectForkReadService } from './project-fork-read.service';
import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  inject,
  Injector,
  OnDestroy,
  OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonInput,
  IonItem,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular';
import {
  DEMO_PROJECT_REF,
  formatGithubProjectId,
  GITHUB_OWNER_PATTERN,
  GITHUB_REPO_PATTERN,
  readGithubProjectId,
} from '@datatug/project-address';
import { IProjectRef } from '../../core/project-context';
import { projectPageHref } from '../../nav/project-page-href';
import { isReadOnlyDemoProject } from '../../services/project/project-mutation-policy';
import {
  GithubOAuthService,
  GithubSignInRedirecting,
} from '../../services/repo/github/github-oauth.service';

/** GitHub forks the repository; DataTug opens the same project folder in the user's fork. */
@Component({
  selector: 'sneat-datatug-project-fork-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    IonButton,
    IonButtons,
    IonContent,
    IonFooter,
    IonHeader,
    IonInput,
    IonItem,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
  template: `<ion-header
      ><ion-toolbar
        ><ion-title>Fork project</ion-title
        ><ion-buttons slot="end"
          ><ion-button (click)="cancel()">Cancel</ion-button></ion-buttons
        ></ion-toolbar
      ></ion-header
    >
    <ion-content class="ion-padding">
      <h2>{{ action }}</h2>
      @if (isDemo()) {
        <p>
          The demo project is read-only. Fork it to make changes in your own
          repository.
        </p>
      }
      <p>
        GitHub creates a fork of the whole repository. This project stays in the
        same folder; its queries, boards and definitions stay together.
      </p>
      <p>{{ requirements() }}</p>
      <ion-button [href]="forkHref()" target="_blank" rel="noopener noreferrer"
        >Fork on GitHub</ion-button
      >
      <p>
        GitHub handles sign-in and repository permissions. Private repositories
        can be forked when their owner permits it.
      </p>
      <h3>Open your fork in DataTug</h3>
      <p>After GitHub creates the fork, enter its owner and repository name.</p>
      <ion-item
        ><ion-input
          label="Fork owner"
          labelPlacement="stacked"
          [(ngModel)]="owner"
          [disabled]="busy()"
          placeholder="Your GitHub account or organization"
      /></ion-item>
      <ion-item
        ><ion-input
          label="Repository"
          labelPlacement="stacked"
          [(ngModel)]="repository"
          [disabled]="busy()"
      /></ion-item>
      <ion-item
        ><ion-input
          label="Branch or tag (optional)"
          labelPlacement="stacked"
          [(ngModel)]="revision"
          [disabled]="busy()"
          helperText="Keep the selected ref in your fork, or leave blank for its default branch."
      /></ion-item>
      @if (error()) {
        <p role="alert">{{ error() }}</p>
      }
      @if (error()) {
        <p>
          If your fork is private, connect GitHub to let this tab read it.
          GitHub requests repository access for your account.
        </p>
        <ion-button fill="outline" (click)="connectGithub()" [disabled]="busy()"
          >Connect GitHub</ion-button
        >
      }
      @if (notice()) {
        <p role="status">{{ notice() }}</p>
      }
    </ion-content>
    <ion-footer>
      <ion-toolbar>
        <ion-buttons slot="end">
          <ion-button
            (click)="openFork()"
            [disabled]="busy() || !owner.trim() || !repository.trim()"
          >
            @if (busy()) {
              <ion-spinner slot="start" />
            }
            Open fork
          </ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-footer>`,
})
export class ProjectForkDialogComponent implements OnInit, OnDestroy {
  projectRef: IProjectRef = DEMO_PROJECT_REF;
  action = 'Fork project';
  scopeCurrent?: () => boolean;
  owner = '';
  repository = '';
  revision = '';
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  private readonly injector = inject(Injector);
  private readonly forks = inject(ProjectForkReadService);
  private readonly router = inject(Router);
  private readonly modals = inject(ModalController);
  private readonly origin = this.router.url;
  private generation = 0;
  private disposed = false;
  private closing = false;
  private current(generation = this.generation): boolean {
    return (
      !this.disposed &&
      !this.closing &&
      generation === this.generation &&
      (!this.scopeCurrent || this.scopeCurrent())
    );
  }
  @HostListener('document:ionModalWillDismiss', ['$event'])
  protected modalWillDismiss(event: Event): void {
    if (
      event.target instanceof HTMLElement &&
      event.target.id === 'project-fork-dialog'
    ) {
      this.closing = true;
      this.generation++;
    }
  }
  ngOnDestroy(): void {
    this.disposed = true;
    this.generation++;
  }
  ngOnInit(): void {
    const source = readGithubProjectId(this.projectRef.projectId);
    if (source.ok) {
      this.repository = source.id.repo;
      this.revision = this.projectRef.branch || source.id.ref || '';
    }
  }
  isDemo(): boolean {
    return isReadOnlyDemoProject(this.projectRef);
  }
  forkHref(): string | undefined {
    const source = readGithubProjectId(this.projectRef.projectId);
    return source.ok
      ? `https://github.com/${encodeURIComponent(source.id.org)}/${encodeURIComponent(source.id.repo)}/fork`
      : undefined;
  }
  requirements(): string {
    const action = this.action.toLowerCase();
    if (action.includes('data model'))
      return 'Published data models remain in their owning catalog. Configure your project to reference the catalog; forking does not change ownership of published models.';
    if (action.includes('work'))
      return 'Work items require a Space-owned cloud project. Forking the repository does not create a cloud workspace.';
    if (action.includes('watch'))
      return 'Watches also need a connected coordinator and notification setup.';
    if (action.includes('session') || action.includes('incident'))
      return 'Saving Sessions and Incidents requires a connected project store. Forking the repository does not provision cloud services.';
    return 'To edit the project files, connect your fork to a DataTug agent. Database connections and cloud services are configured separately.';
  }
  async cancel(): Promise<void> {
    this.closing = true;
    this.generation++;
    await this.modals.dismiss(undefined, 'cancel', 'project-fork-dialog');
  }
  async connectGithub(): Promise<void> {
    if (this.busy() || !this.current() || this.router.url !== this.origin)
      return;
    const generation = ++this.generation;
    this.busy.set(true);
    this.notice.set('');
    try {
      await this.injector.get(GithubOAuthService).signIn();
      if (!this.current(generation) || this.router.url !== this.origin) return;
      this.error.set('');
      this.notice.set('GitHub connected. Open your fork when ready.');
    } catch (error) {
      if (
        !this.current(generation) ||
        this.router.url !== this.origin ||
        error instanceof GithubSignInRedirecting
      )
        return;
      this.error.set(
        'GitHub connection was not completed. You can retry, or cancel and return to the project.',
      );
    } finally {
      if (this.current(generation)) this.busy.set(false);
    }
  }
  async openFork(): Promise<void> {
    if (this.busy() || !this.current()) return;
    const source = readGithubProjectId(this.projectRef.projectId);
    const org = this.owner.trim(),
      repo = this.repository.trim(),
      ref = this.revision.trim();
    if (
      !source.ok ||
      !GITHUB_OWNER_PATTERN.test(org) ||
      !GITHUB_REPO_PATTERN.test(repo) ||
      (org.toLowerCase() === source.id.org.toLowerCase() &&
        repo.toLowerCase() === source.id.repo.toLowerCase())
    ) {
      this.error.set(
        'Enter the owner and name of your fork, different from the original repository.',
      );
      return;
    }
    const id = formatGithubProjectId({
      org,
      repo,
      folder: source.id.folder,
      ...(ref ? { ref } : {}),
    });
    if (!readGithubProjectId(id).ok) {
      this.error.set(
        'Enter a valid branch or tag, or leave it blank for the default branch.',
      );
      return;
    }
    if (this.router.url !== this.origin) {
      await this.cancel();
      return;
    }
    const generation = ++this.generation;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await this.forks.verify(this.projectRef, org, repo, ref || undefined);
      if (!this.current(generation)) return;
      if (this.router.url !== this.origin) {
        await this.cancel();
        return;
      }
      const href = projectPageHref({ storeId: 'github.com', projectId: id });
      if (href === '/') throw new Error('Invalid fork address');
      const opened = await this.router.navigateByUrl(href);
      if (!opened) throw new Error('Navigation canceled');
      if (!this.current(generation)) return;
      await this.modals.dismiss(undefined, 'opened', 'project-fork-dialog');
    } catch {
      if (this.current(generation))
        this.error.set(
          'We could not verify this fork, project folder or branch. Check that GitHub finished creating it and that you have GitHub access, then try again.',
        );
    } finally {
      if (this.current(generation)) this.busy.set(false);
    }
  }
}
