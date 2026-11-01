import bootstrap from './fiddle-bootstrap.ts?raw';
import entry from './fiddle/fiddle-entry.component.ts?raw';
import root from './app/datatug-app.component.html?raw';

it('keeps the Fiddle injector minimal and wraps the existing local workspace', () => {
  expect(bootstrap).toContain("import('./fiddle/fiddle-entry.component')");
  expect(bootstrap).toContain(
    'provideZonelessChangeDetection(), provideIonicAngular()',
  );
  expect(entry).toContain('<datatug-fiddle-root />');
  expect(entry).toContain("screen: 'datatug-fiddle'");
  expect(entry).toContain("transport: 'local-frame'");
  expect(entry).toContain('[theme]="feedbackTheme()"');
  expect(bootstrap + entry).not.toMatch(
    /provideRouter|provideHttpClient|provideAnalytics|provideSentry|Firestore|withInterceptors|location\.|document\.title|window\.|ThemeService|@datatug\/query-ui\/theme/,
  );
});
it('does not gate the root feedback launcher on checkout while preserving the menu gate', () => {
  expect(root).toContain(
    '<datatug-improveit-feedback [config]="profile.feedback" [launcher]="false" />',
  );
  expect(root).toContain('[disabled]="checkout()"');
});
