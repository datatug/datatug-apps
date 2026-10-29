import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { isEmbedPath, isHashEmbedPath } from './app/embed/route';

async function start() {
  const component = isHashEmbedPath(location.pathname)
    ? (await import('./app/embed/hash-viewer.component')).HashEmbedViewer
    : isEmbedPath(location.pathname)
      ? (await import('./app/embed/viewer.component')).EmbedViewer
      : (await import('./app/app')).App;
  await bootstrapApplication(component, appConfig);
}
void start().catch((err) => console.error(err));
