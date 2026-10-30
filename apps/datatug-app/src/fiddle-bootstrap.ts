import { bootstrapApplication } from '@angular/platform-browser';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideIonicAngular } from '@ionic/angular/provide';

/** Bootstraps the disposable local workspace with its two required UI providers. */
export async function bootstrapFiddle() {
  const { FiddleEntryComponent } =
    await import('./fiddle/fiddle-entry.component');
  const root = document.createElement('datatug-fiddle-entry');
  document.body.replaceChildren(root);
  return bootstrapApplication(FiddleEntryComponent, {
    providers: [provideZonelessChangeDetection(), provideIonicAngular()],
  });
}
