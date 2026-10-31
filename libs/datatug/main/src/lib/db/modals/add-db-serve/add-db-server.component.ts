import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { IProjectRef, equalProjectRef, isSharedProjectRef } from '../../../core/project-context';
import { ProjectContextService } from '../../../services/project/project-context.service';
import { readGithubProjectId } from '@datatug/project-address';
import { Component, OnDestroy, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonList,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonText,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular';
import { Subject } from 'rxjs';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import { IDbServer } from '../../../models/definition/apis/database';
import { DbServerService } from '../../../services/unsorted/db-server.service';

@Component({
  selector: 'sneat-datatug-add-db-serve',
  templateUrl: './add-db-server.component.html',
  imports: [
    IonHeader,
    IonButtons,
    IonButton,
    IonContent,
    IonFooter,
    IonList,
    IonItem,
    IonSelect,
    IonSelectOption,
    IonInput,
    FormsModule,
    IonIcon,
    IonSpinner,
    IonText,
    IonTitle,
    IonToolbar,
  ],
})
export class AddDbServerComponent implements OnDestroy {
  projectRef?: IProjectRef;
  private readonly context = inject(ProjectContextService);
  readonly mutations = inject(ProjectMutationService);
  async cloneDemo(): Promise<void> { const ref = this.ref; await this.modalCtrl.dismiss(); await this.mutations.fork(ref); }
  isDemo(): boolean { return this.mutations.isDemo(this.ref); }
  readonly formError = signal('');
  private get ref(): IProjectRef | undefined { return this.projectRef ?? this.context.current; }
  readonlyConnection(): boolean { const ref = this.ref; return !ref || isSharedProjectRef(ref) || !!ref.projectApi || !!ref.branch || ['github','github.com'].includes(ref.storeId); }
  repositoryHref(): string | undefined {
    const ref = this.ref;
    if (!ref || this.mutations.isDemo(ref) || !['github','github.com'].includes(ref.storeId)) return undefined;
    const parsed = readGithubProjectId(ref.projectId);
    if (!parsed.ok) return undefined;
    const address = parsed.id;
    return `https://github.com/${encodeURIComponent(address.org)}/${encodeURIComponent(address.repo)}/edit/${encodeURIComponent(ref.branch || address.ref || 'main')}/${address.folder ? address.folder.split('/').map(encodeURIComponent).join('/') + '/' : ''}datatug-project.json`;
  }
  private readonly modalCtrl = inject(ModalController);
  private readonly dbServerService = inject(DbServerService);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);

  readonly dbServer: IDbServer = {
    driver: 'sqlserver',
    host: '',
  };
  // A signal, not a plain field: this app is zoneless
  // (provideZonelessChangeDetection(), main.ts) — the error branch below
  // writes this from inside a `.subscribe()` callback, which never triggers
  // change detection on its own for a plain field. See AGENTS.md's "Change
  // detection & state" section and
  // pages/signed-in/project/project-page.component.ts (PR #95) for the
  // established pattern.
  protected readonly submitting = signal(false);
  private readonly destroyed = new Subject<void>();

  ngOnDestroy() {
    this.destroyed.next();
  }

  close(): void {
    this.modalCtrl.dismiss().catch(this.errorLogger.logErrorHandler);
  }

  submit(): void {
    if (this.readonlyConnection()) { this.formError.set('Database definitions for this connection are managed in its project configuration.'); return; }
    if (!equalProjectRef(this.ref, this.context.current)) { this.formError.set('The selected project changed. Close this dialog and reopen it.'); return; }
    this.submitting.set(true);
    this.dbServerService.addDbServer(this.dbServer).subscribe({
      next: (dbServerSummary) => {
        this.modalCtrl
          .dismiss(dbServerSummary)
          .catch((err) =>
            this.errorLogger.logError(err, 'Failed to dismiss modal'),
          );
      },
      error: (err) => {
        this.errorLogger.logError(err, 'Failed to add server to project');
        this.submitting.set(false);
      },
    });
  }
}
