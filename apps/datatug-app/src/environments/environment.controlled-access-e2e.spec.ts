import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  datatugEnvironmentProviders as nativeProviders,
  datatugAppEnvironmentConfig as nativeEnvironment,
} from './environment.access-e2e';
import {
  datatugEnvironmentProviders,
  datatugAppEnvironmentConfig,
} from './environment.controlled-access-e2e';
import { controlledBrowserFixtureProfile } from './environment.controlled-access-e2e.profile';
import { datatugEnvironmentProviders as productionProviders } from './environment.prod';

const runtime = await import('@sneat/datatug-main/app-runtime');
const {
  CONTROLLED_ACCESS_CONFIG,
  CONTROLLED_NATIVE_AUTH_INITIALIZER,
  ControlledProductSessionService,
} = await runtime.loadControlledDataAccessSessionBindings();

describe('test-only controlled browser composition', () => {
  it('awaits the real reviewed factory and provides the exact deterministic fixture target without authorizing a session', () => {
    TestBed.configureTestingModule({ providers: datatugEnvironmentProviders });
    try {
      expect(TestBed.inject(CONTROLLED_ACCESS_CONFIG)).toBe(
        controlledBrowserFixtureProfile,
      );
      const initialize = TestBed.inject(CONTROLLED_NATIVE_AUTH_INITIALIZER);
      const connect = vi.fn();
      const auth = {} as Parameters<typeof initialize>[0];
      expect(initialize(auth, connect)).toBeUndefined();
      expect(connect).toHaveBeenCalledExactlyOnceWith(
        auth,
        'http://127.0.0.1:19199',
      );
      const session = TestBed.inject(ControlledProductSessionService);
      expect(session.config?.firebaseProject).toBe('demo-datatug-access');
      expect(session.config?.accessApiOrigin).toBe(
        'https://access.datatug.test',
      );
      expect(session.config?.connections).toEqual([
        {
          spaceID: 'sp65e47f4e2fbdfd758dd1',
          projectId: 'cpbc269ddf406d7e57685010a91223fb84',
          connectionId: 'product-browser',
        },
      ]);
      expect(
        Object.keys(controlledBrowserFixtureProfile.connections[0]).sort(),
      ).toEqual(['connectionId', 'projectId', 'spaceID']);
      expect(session.currentIdentity()).toBeUndefined();
      expect(
        session.signedIn(controlledBrowserFixtureProfile.connections[0]),
      ).toBe(false);
    } finally {
      TestBed.resetTestingModule();
    }
  });
  it('retains the existing native emulator realm/providers and leaves production providers absent', () => {
    expect(datatugAppEnvironmentConfig).toBe(nativeEnvironment);
    expect(
      datatugEnvironmentProviders.slice(0, nativeProviders.length),
    ).toEqual(nativeProviders);
    expect(datatugAppEnvironmentConfig.firebaseConfig.emulator.authPort).toBe(
      19199,
    );
    expect(
      datatugAppEnvironmentConfig.firebaseConfig.emulator.firestorePort,
    ).toBe(19180);
    expect(productionProviders).toEqual([]);
    TestBed.configureTestingModule({ providers: nativeProviders });
    try {
      expect(
        TestBed.inject(CONTROLLED_NATIVE_AUTH_INITIALIZER, null),
      ).toBeNull();
    } finally {
      TestBed.resetTestingModule();
    }
    TestBed.configureTestingModule({ providers: productionProviders });
    try {
      expect(
        TestBed.inject(CONTROLLED_NATIVE_AUTH_INITIALIZER, null),
      ).toBeNull();
    } finally {
      TestBed.resetTestingModule();
    }
  });
  it('adds only an explicit named build environment replacement and preserves normal main/routes', () => {
    const project = JSON.parse(
      readFileSync(resolve('apps/datatug-app/project.json'), 'utf8'),
    );
    const build = project.targets.build;
    expect(build.options.browser).toBe('apps/datatug-app/src/main.ts');
    const variant = build.configurations['controlled-access-e2e'];
    expect(variant.fileReplacements).toContainEqual({
      replace: 'apps/datatug-app/src/environments/environment.ts',
      with: 'apps/datatug-app/src/environments/environment.controlled-access-e2e.ts',
    });
    expect(
      variant.fileReplacements.some((item: { replace: string }) =>
        // The app entry point and route tables only: libs/datatug/main/... is a
        // library path, not the app's main.ts.
        /src\/main\.ts$|fixture-routes|datatug-app-routes/.test(item.replace),
      ),
    ).toBe(false);
    expect(
      build.configurations.production.fileReplacements.some(
        (item: { with: string }) => item.with.includes('controlled-access'),
      ),
    ).toBe(false);
  });
});
