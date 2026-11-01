import { readFileSync } from 'node:fs';
import { fixtureRoutes } from './fixture-routes';
import { fixtureRoutes as accessRoutes } from './fixture-routes.access-e2e';

describe('fixture route isolation', () => {
  it('ships no fixture route by default and only replaces it in the access-e2e build', () => {
    expect(fixtureRoutes).toEqual([]);
    expect(accessRoutes.map((route) => route.path)).toEqual([
      'access-device-consent',
    ]);
    const project = JSON.parse(
      readFileSync('apps/datatug-app/project.json', 'utf8'),
    );
    const configurations = project.targets.build.configurations;
    const owners = Object.entries(configurations).filter(([, config]) =>
      (
        config as { fileReplacements?: { replace: string }[] }
      ).fileReplacements?.some((replacement) =>
        replacement.replace.endsWith('/fixture-routes.ts'),
      ),
    );
    expect(owners.map(([name]) => name)).toEqual(['access-e2e']);
    const standard = readFileSync(
      'apps/datatug-app/src/fixture-routes.ts',
      'utf8',
    );
    expect(standard).not.toContain('access-e2e');
    expect(standard).not.toContain('device-consent');
  });
});
