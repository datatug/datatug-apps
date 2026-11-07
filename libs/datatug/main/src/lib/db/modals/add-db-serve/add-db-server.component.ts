import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { IProjectRef } from '../../../core/project-context';
import { ProjectContextService } from '../../../services/project/project-context.service';
import { readGithubProjectId } from '@datatug/project-address';
import { Component, inject, signal } from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonText,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular';
import { ErrorLogger, IErrorLogger } from '@sneat/core';

@Component({
  selector: 'sneat-datatug-add-db-serve',
  templateUrl: './add-db-server.component.html',
  imports: [
    IonHeader,
    IonButtons,
    IonButton,
    IonContent,
    IonFooter,
    IonIcon,
    IonText,
    IonTitle,
    IonToolbar,
  ],
})
export class AddDbServerComponent {
  projectRef?: IProjectRef;
  private readonly context = inject(ProjectContextService);
  readonly mutations = inject(ProjectMutationService);
  private readonly modalCtrl = inject(ModalController);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  readonly formError = signal('');
  readonly unavailableReason =
    'Database server creation is not available in this dialog. Existing server definitions remain readable; configure them in the project files outside this form.';
  private get ref(): IProjectRef | undefined {
    return this.projectRef ?? this.context.current;
  }

  async cloneDemo(): Promise<void> {
    const ref = this.ref;
    await this.modalCtrl.dismiss();
    await this.mutations.fork(ref);
  }
  isDemo(): boolean {
    return this.mutations.isDemo(this.ref);
  }
  /** No complete create contract is wired here. A local address is not proof that the legacy empty-body call is safe. */
  readonlyConnection(): boolean {
    return true;
  }
  repositoryHref(): string | undefined {
    const ref = this.ref;
    if (
      !ref ||
      this.mutations.isDemo(ref) ||
      !['github', 'github.com'].includes(ref.storeId)
    )
      return undefined;
    const parsed = readGithubProjectId(ref.projectId);
    if (!parsed.ok) return undefined;
    const address = parsed.id;
    const repo = `https://github.com/${encodeURIComponent(address.org)}/${encodeURIComponent(address.repo)}`;
    const branch = ref.branch || address.ref;
    return branch
      ? `${repo}/tree/${encodeURIComponent(branch)}${address.folder ? '/' + address.folder.split('/').map(encodeURIComponent).join('/') : ''}`
      : repo;
  }
  close(): void {
    this.modalCtrl.dismiss().catch(this.errorLogger.logErrorHandler);
  }
  /** Retain a fail-closed method boundary for stale or programmatic submit events. */
  submit(): void {
    this.formError.set(this.unavailableReason);
  }
}
