import { effect, inject, Injectable, Injector } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { NavigationStart, Router } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { Subscription } from 'rxjs';
import { IProjectRef } from '../../core/project-context';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
import { lifecycleObjectLabel, ProjectObjectRef } from './project-lifecycle-contract';
import { ProjectLifecycleDialogComponent } from './project-lifecycle-dialog.component';
import { agentBaseUrl } from '../../services/repo/agent-url';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';

export interface ProjectLifecycleOptions {
  readonly environment?: string;
  /** Checked synchronously before reads/writes as well as reactively for UI. */
  readonly scopeCurrent?: () => boolean;
  readonly unavailableReason?: string;
}

export interface ProjectLifecycleResult { readonly refresh?: boolean; readonly action?: 'archive' | 'restore' | 'delete'; }
@Injectable({providedIn: 'root'})
export class ProjectLifecycleService {
  private readonly mutations = inject(ProjectMutationService);
  private readonly injector = inject(Injector);
  private opening = false;
  async manage(ref: IProjectRef | undefined, object: ProjectObjectRef, title: string, options: ProjectLifecycleOptions = {}): Promise<ProjectLifecycleResult | undefined> {
    if (!ref || this.opening) return undefined;
    const projectRef = structuredClone(ref), target = {...object};
    this.opening = true;
    const subscriptions = new Subscription();
    try {
      const state: {current: boolean; modal?: HTMLIonModalElement} = {current: true};
      const invalidate = () => {
        if (!state.current) return;
        state.current = false;
        void state.modal?.dismiss(undefined, 'scope-changed').catch(() => undefined);
      };
      const agent = this.injector.get(AgentContextService, null);
      const local = !['github', 'github.com', 'firestore'].includes(projectRef.storeId);
      const securityContext = () => local ? agent?.contextFor(agentBaseUrl(projectRef.storeId)).securityContextId() : undefined;
      const acceptedSecurityContext = securityContext();
      const scopeCurrent = () => state.current && securityContext() === acceptedSecurityContext && (options.scopeCurrent?.() ?? true);
      const scopeEffect = effect(() => { if (!scopeCurrent()) invalidate(); }, {injector: this.injector});
      subscriptions.add(() => scopeEffect.destroy());
      let environmentReady = false, environment: string | undefined;
      subscriptions.add(this.injector.get(DatatugNavContextService, null)?.currentEnv?.subscribe(next => {
        const id = next?.id;
        if (environmentReady && id !== environment) invalidate();
        environmentReady = true; environment = id;
      }));
      subscriptions.add(this.injector.get(Router).events.subscribe(event => {
        if (event instanceof NavigationStart) invalidate();
      }));
      let initialized = false, actor: string | undefined;
      subscriptions.add(this.injector.get(SneatAuthStateService, null)?.authState.subscribe(state => {
        const next = state.user?.uid;
        if (initialized && next !== actor) invalidate();
        initialized = true; actor = next;
      }));
      if (!(await this.mutations.allow(projectRef, `Manage ${lifecycleObjectLabel(target.kind)}`)) || !scopeCurrent()) return undefined;
      const modal = await this.injector.get(ModalController).create({
        id: 'project-lifecycle-dialog', component: ProjectLifecycleDialogComponent,
        cssClass: options.unavailableReason ? 'project-lifecycle-dialog project-lifecycle-unavailable-dialog' : 'project-lifecycle-dialog',
        backdropDismiss: false,
        componentProps: {projectRef, object: target, title, scopeCurrent,
          permissionContext: options.environment ? {environment: options.environment} : undefined,
          unavailableReason: options.unavailableReason},
      });
      state.modal = modal;
      if (!scopeCurrent()) { modal.remove(); return undefined; }
      const dismissed = modal.onDidDismiss<ProjectLifecycleResult>();
      await modal.present();
      if (!scopeCurrent()) await modal.dismiss(undefined, 'scope-changed');
      const result = await dismissed;
      return scopeCurrent() ? result.data : undefined;
    } finally { subscriptions.unsubscribe(); this.opening = false; }
  }
}
