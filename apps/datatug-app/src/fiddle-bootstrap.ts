import { bootstrapApplication } from '@angular/platform-browser';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideIonicAngular } from '@ionic/angular/provide';

/** Local only: no authenticated application, Firestore, tracking or interceptors. */
export async function bootstrapFiddle() {
  const { FiddleEntryComponent } =
    await import('./fiddle/fiddle-entry.component');
  const root = document.createElement('datatug-fiddle-entry');
  document.body.replaceChildren(root);
  return bootstrapApplication(FiddleEntryComponent, {
    providers: [provideZonelessChangeDetection(), provideIonicAngular()],
  });
}
