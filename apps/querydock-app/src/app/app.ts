import {
  ChangeDetectionStrategy,
  Component,
  computed,
  signal,
} from '@angular/core';
import {
  IonApp,
  IonButton,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonItemDivider,
  IonLabel,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { SAMPLE_SNAPSHOT } from './sample';
@Component({
  selector: 'querydock-root',
  imports: [
    IonApp,
    IonButton,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItemDivider,
    IonLabel,
    IonTitle,
    IonToolbar,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly snapshot = signal(SAMPLE_SNAPSHOT);
  readonly activeQuery = computed(() => {
    const snapshot = this.snapshot();
    const query = snapshot.queries.find((q) => q.id === snapshot.activeQueryId);
    if (!query) throw new Error('Validated snapshot has no active query');
    return query;
  });
  readonly seedSql = computed(() => {
    const seed = this.snapshot().seed;
    return seed.format === 'sql' ? seed.sql : '';
  });
  selectQuery(id: string): void {
    if (this.snapshot().queries.some((q) => q.id === id))
      this.snapshot.update((snapshot) => ({ ...snapshot, activeQueryId: id }));
  }
}
