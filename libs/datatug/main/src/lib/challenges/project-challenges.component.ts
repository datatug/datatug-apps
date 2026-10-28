import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import {
  IonCard,
  IonCardContent,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonSpinner,
} from '@ionic/angular';
import type { IProjectRef } from '../core/project-context';
import { recordedInvestigationLinks } from '../walkthroughs/walkthrough-story-discovery';
import { WALKTHROUGH_STORY_REGISTRY_ENTRIES } from '../walkthroughs/walkthrough-story-registry';
import {
  ChallengeCatalogService,
  type ChallengeCatalogEntry,
} from './challenge-catalog.service';

@Component({
  selector: 'sneat-datatug-project-challenges',
  imports: [
    IonCard,
    IonCardContent,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonSpinner,
  ],
  template: `<ion-card data-testid="project-challenges">
    <ion-item-divider color="light">
      <ion-label>Challenges</ion-label>
    </ion-item-divider>
    <ion-card-content>
      @if (recordedInvestigations().length) {
        <ion-list lines="none" data-testid="recorded-investigations">
          <ion-item lines="none">
            <ion-label class="ion-text-wrap">
              <h2>Recorded investigations</h2>
            </ion-label>
          </ion-item>
          @for (
            investigation of recordedInvestigations();
            track investigation.storyId + '@' + investigation.revision
          ) {
            <ion-item>
              <ion-label class="ion-text-wrap">
                <a
                  data-testid="recorded-investigation-link"
                  [href]="investigation.href"
                  >{{ investigation.label }} · revision
                  {{ investigation.revision }}</a
                >
                <p data-testid="recorded-investigation-kind">
                  Recorded investigation · pinned to commit
                  {{ investigation.commit.slice(0, 10) }}
                </p>
              </ion-label>
            </ion-item>
          }
        </ion-list>
      }
      @if (challengesLoading()) {
        <ion-item lines="none">
          <ion-spinner name="dots" slot="start" />
          <ion-label role="status"
            >Finding published challenge revisions…</ion-label
          >
        </ion-item>
      } @else if (challengesError(); as error) {
        <ion-item
          lines="none"
          color="warning"
          data-testid="standalone-challenges-error"
        >
          <ion-label class="ion-text-wrap"
            ><p role="alert">{{ error }}</p></ion-label
          >
        </ion-item>
      } @else if (!challenges().length) {
        <ion-item lines="none" data-testid="standalone-challenges-empty">
          <ion-label class="ion-text-wrap"
            >No published challenge revision was found in this project's
            <code>challenges/</code> folder at its pinned commit.</ion-label
          >
        </ion-item>
      } @else {
        <ion-list lines="none">
          @for (
            challenge of challenges();
            track challenge.challengeId + '@' + challenge.revision
          ) {
            <ion-item>
              <ion-label class="ion-text-wrap">
                <a [href]="challenge.href"
                  >{{ challenge.challengeId }} · revision
                  {{ challenge.revision }}</a
                >
                <p>Pinned to commit {{ challenge.commit.slice(0, 10) }}</p>
              </ion-label>
            </ion-item>
          }
        </ion-list>
      }
    </ion-card-content>
  </ion-card>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectChallengesComponent {
  readonly projectRef = input<IProjectRef | undefined>();
  private readonly catalog = inject(ChallengeCatalogService);
  readonly recordedInvestigations = computed(() =>
    recordedInvestigationLinks(
      this.projectRef(),
      WALKTHROUGH_STORY_REGISTRY_ENTRIES,
    ),
  );
  readonly challenges = signal<readonly ChallengeCatalogEntry[]>([]);
  readonly challengesLoading = signal(false);
  readonly challengesError = signal<string | undefined>(undefined);
  constructor() {
    effect((onCleanup) => {
      const ref = this.projectRef();
      this.challenges.set([]);
      this.challengesError.set(undefined);
      this.challengesLoading.set(true);
      const subscription = this.catalog.list(ref).subscribe({
        next: (result) => {
          this.challenges.set(result.entries);
          this.challengesError.set(result.error);
          this.challengesLoading.set(false);
        },
        error: (error) => {
          this.challengesError.set(
            error instanceof Error
              ? error.message
              : 'Challenges could not be listed.',
          );
          this.challengesLoading.set(false);
        },
      });
      onCleanup(() => subscription.unsubscribe());
    });
  }
}
