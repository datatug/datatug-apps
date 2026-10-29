import { bootstrapApplication } from '@angular/platform-browser';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideIonicAngular } from '@ionic/angular/provide';

/** Local only: no authenticated application, Firestore, tracking or interceptors. */
export async function bootstrapFiddle() {
  const { FiddleComponent } = await import('./fiddle/fiddle.component');
  const root = document.createElement('datatug-fiddle-root');
  document.body.replaceChildren(root);
  return bootstrapApplication(FiddleComponent, {
    providers: [provideZonelessChangeDetection(), provideIonicAngular()],
  });
}
