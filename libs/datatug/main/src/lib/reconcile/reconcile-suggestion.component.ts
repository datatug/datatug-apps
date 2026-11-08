import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink, UrlTree } from '@angular/router';
import { IonButton, IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { closeOutline, gitCompareOutline } from 'ionicons/icons';
import { IProjectRef, isLocalProjectRef } from '../core/project-context';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import { ProjectService } from '../services/project/project.service';
import { reconcileCandidates, sharedFamilies } from './reconcile-presentation';

addIcons({ closeOutline, gitCompareOutline });

const DISMISS_KEY = 'datatug.reconcile-suggestion.dismissed';

function readDismissed(): readonly string[] {
  try {
    const value = JSON.parse(localStorage.getItem(DISMISS_KEY) ?? '[]');
    return Array.isArray(value)
      ? value.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    return [];
  }
}

/**
 * The Overview's one contextual Reconcile entry (ai-onboarding "many databases" branch,
 * web form): shown only when two or more environments of a local-agent project hold
 * catalogs of one database model. A project with one database never sees it. It opens
 * Reconcile prefilled with that model; it reads only the project definition, no records.
 */
@Component({
  selector: 'sneat-datatug-reconcile-suggestion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonButton, IonIcon],
  template: `
    @if (suggestion(); as s) {
      <p class="reconcile-suggestion" data-testid="reconcile-suggestion">
        <ion-icon name="git-compare-outline" aria-hidden="true" />
        <a [routerLink]="s.link" data-testid="reconcile-suggestion-link"
          >{{ s.count }} databases share the {{ s.family }} model — check that
          their reference data agrees</a
        >
        <ion-button
          fill="clear"
          size="small"
          color="medium"
          aria-label="Hide this suggestion"
          (click)="dismiss(s.key)"
          ><ion-icon slot="icon-only" name="close-outline"
        /></ion-button>
      </p>
    }
  `,
  styles: `
    .reconcile-suggestion {
      display: flex;
      gap: 6px;
      align-items: center;
      margin: 4px 0 0;
      font-size: 0.9rem;
    }
    .reconcile-suggestion > ion-icon {
      flex: none;
      color: var(--ion-color-primary);
    }
    .reconcile-suggestion a {
      flex: 0 1 auto;
      min-width: 0;
    }
    .reconcile-suggestion ion-button {
      flex: none;
      margin: 0;
      --padding-start: 4px;
      --padding-end: 4px;
    }
  `,
})
export class ReconcileSuggestionComponent {
  private readonly projects = inject(ProjectService);
  private readonly router = inject(Router);

  readonly projectRef = input<IProjectRef | undefined>();

  private readonly families = signal<ReturnType<typeof sharedFamilies>>([]);
  private readonly dismissed = signal<readonly string[]>(readDismissed());

  protected readonly suggestion = computed(
    ():
      | { key: string; family: string; count: number; link: UrlTree }
      | undefined => {
      const ref = this.projectRef();
      const top = this.families()[0];
      if (!ref || !top) return undefined;
      const key = JSON.stringify([ref.storeId, ref.projectId, top.family]);
      if (this.dismissed().includes(key)) return undefined;
      const href = projectPageHref(ref, 'reconcile');
      if (href === '/') return undefined;
      return {
        key,
        family: top.family,
        count: top.environments.length,
        link: this.router.parseUrl(
          withQuery(href, `family=${encodeURIComponent(top.family)}`),
        ),
      };
    },
  );

  constructor() {
    effect((onCleanup) => {
      const ref = this.projectRef();
      untracked(() => this.families.set([]));
      // Reconcile runs on the local agent: no suggestion for Space, GitHub, cloud or branch projects.
      if (!ref || !isLocalProjectRef(ref) || ref.projectApi || ref.branch)
        return;
      const subscription = this.projects.getFull(ref).subscribe({
        next: (project) =>
          this.families.set(sharedFamilies(reconcileCandidates(project))),
        error: () => this.families.set([]),
      });
      onCleanup(() => subscription.unsubscribe());
    });
  }

  protected dismiss(key: string): void {
    const next = [...new Set([...this.dismissed(), key])];
    this.dismissed.set(next);
    try {
      localStorage.setItem(DISMISS_KEY, JSON.stringify(next));
    } catch {
      // Private mode or blocked storage: hidden for this visit only.
    }
  }
}
