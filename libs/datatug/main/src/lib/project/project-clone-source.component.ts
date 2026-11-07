import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { IonItem, IonLabel } from '@ionic/angular';
import {
  readProjectCloneSource,
  type ProjectCloneSource,
} from '../models/definition/project';

@Component({
  selector: 'sneat-datatug-project-clone-source',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonItem, IonLabel],
  template: `@if (verified(); as source) {
    <ion-item lines="full"
      ><ion-label class="ion-text-wrap" data-testid="project-clone-source">
        <h2>Copied from {{ source.owner }}/{{ source.name }}</h2>
        <p>Project folder: {{ source.folder }}</p>
        <p>
          Version:
          {{
            source.versionStatus === 'declared'
              ? source.version
              : 'not declared by the source'
          }}
        </p>
        <p>
          Commit:
          <a [href]="commitHref()" target="_blank" rel="noopener noreferrer">{{
            source.commit
          }}</a>
        </p>
      </ion-label></ion-item
    >
  }`,
  styles: 'ion-label { overflow-wrap: anywhere; }',
})
export class ProjectCloneSourceComponent {
  readonly source = input<ProjectCloneSource>();
  readonly verified = computed(() => readProjectCloneSource(this.source()));
  readonly commitHref = computed(() => {
    const source = this.verified();
    return source
      ? `https://github.com/${source.owner}/${source.name}/commit/${source.commit}`
      : undefined;
  });
}
