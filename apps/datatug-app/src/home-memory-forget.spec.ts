import { Subject } from 'rxjs';
import {
  forgetHomeMemoryOnSignOut,
  HOME_PROJECT_MEMORY_KEY,
  IHomeMemoryAuthState,
} from './home-memory-forget';

vi.mock('@sneat/auth-core', () => ({
  SneatAuthStateService: 'SneatAuthStateService',
}));

describe('forgetHomeMemoryOnSignOut', () => {
  const watch = () => {
    const states = new Subject<IHomeMemoryAuthState>();
    forgetHomeMemoryOnSignOut(states);
    return states;
  };
  const remember = (uid: string, count = 3) =>
    localStorage.setItem(
      HOME_PROJECT_MEMORY_KEY,
      JSON.stringify({ uid, count }),
    );
  const kept = () => localStorage.getItem(HOME_PROJECT_MEMORY_KEY);

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('forgets at sign-out, wherever the app is', () => {
    const states = watch();
    remember('u1');
    states.next({ status: 'authenticating' });
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    expect(kept()).not.toBeNull();
    states.next({ status: 'notAuthenticated' });
    expect(kept()).toBeNull();
  });

  it('keeps it for the same user and drops it when another account signs in', () => {
    const states = watch();
    remember('u1');
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    expect(kept()).not.toBeNull();
    states.next({ status: 'authenticated', user: { uid: 'u2' } });
    expect(kept()).toBeNull();
  });

  it('drops a value with no owner or that cannot be read', () => {
    const states = watch();
    localStorage.setItem(HOME_PROJECT_MEMORY_KEY, '3');
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    expect(kept()).toBeNull();
    localStorage.setItem(HOME_PROJECT_MEMORY_KEY, 'not json');
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    expect(kept()).toBeNull();
  });

  it('does nothing while auth is still deciding', () => {
    const states = watch();
    remember('u1');
    states.next({ status: 'authenticating' });
    expect(kept()).not.toBeNull();
  });

  it('never throws when storage is blocked or absent', () => {
    const states = new Subject<IHomeMemoryAuthState>();
    forgetHomeMemoryOnSignOut(states, () => {
      throw new Error('blocked');
    });
    forgetHomeMemoryOnSignOut(states, () => undefined);
    expect(() => states.next({ status: 'notAuthenticated' })).not.toThrow();
  });
});
