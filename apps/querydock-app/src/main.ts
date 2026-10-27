import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { isEmbedPath } from './app/embed/route';

async function start() {
  const component = isEmbedPath(location.pathname)
    ? (await import('./app/embed/viewer.component')).EmbedViewer
    : (await import('./app/app')).App;
  await bootstrapApplication(component, appConfig);
}
void start().catch((err) => console.error(err));
