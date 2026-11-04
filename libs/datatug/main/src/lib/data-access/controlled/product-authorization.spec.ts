import {
  controlledConfig,
  PRODUCT_ISSUER,
  PRODUCT_SCOPES,
} from './controlled-access-config';
import {
  accessReturnPath,
  beginProductAuthorization,
  consumeProductAuthorization,
  pkceChallenge,
  PRODUCT_STATE_KEY,
} from './product-authorization';

import {
  connection,
  profile,
  requiredFixture,
} from './controlled-access.spec-helper';
const path = '/space/S1/store/firestore/project/P1/access?connectionId=C1';
function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (i) => [...values.keys()][i] ?? null,
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}
describe('private controlled product authorization', () => {
  it('uses the RFC7636 S256 vector, not a hex digest', async () => {
    expect(
      await pkceChallenge(
        'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
        crypto,
      ),
    ).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
  it('accepts only the fixed private profile and exact bounded connection cohort', () => {
    expect(controlledConfig(profile)).toBeDefined();
    for (const invalid of [
      undefined,
      { ...profile, version: 2 },
      { ...profile, issuer: 'https://evil.test' },
      { ...profile, scopes: [...PRODUCT_SCOPES, 'admin'] },
      { ...profile, accessApiOrigin: 'https://access.example.test/' },
      { ...profile, accessApiOrigin: 'https://user@access.example.test' },
      { ...profile, connections: [connection, { ...connection }] },
      { ...profile, connections: [{ ...connection, permission: true }] },
      { ...profile, mode: 'product' },
    ])
      expect(controlledConfig(invalid)).toBeUndefined();
  });
  it('pins MODE, verifier, config and canonical return scope and consumes state before exchange', async () => {
    const config = requiredFixture(
        controlledConfig(profile),
        'controlled profile',
      ),
      store = storage();
    const url = new URL(
      await beginProductAuthorization(
        config,
        connection,
        path,
        store,
        crypto,
        100,
      ),
    );
    expect(url.origin + url.pathname).toBe(PRODUCT_ISSUER + '/oauth/authorize');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const callback = {
      state: requiredFixture(
        url.searchParams.get('state'),
        'authorization state',
      ),
      code: 'synthetic-code',
    };
    expect(
      consumeProductAuthorization(config, callback, store, 101).returnPath,
    ).toBe(path);
    expect(store.getItem(PRODUCT_STATE_KEY)).toBeNull();
    expect(() =>
      consumeProductAuthorization(config, callback, store, 102),
    ).toThrow('Restart');
  });
  it.each(['state', 'mode', 'config', 'issuedAt', 'returnPath'])(
    'consumes and refuses tampered %s without a usable retry',
    async (field) => {
      const config = requiredFixture(
          controlledConfig(profile),
          'controlled profile',
        ),
        store = storage();
      const url = new URL(
        await beginProductAuthorization(
          config,
          connection,
          path,
          store,
          crypto,
          100,
        ),
      );
      const value = JSON.parse(
        requiredFixture(
          store.getItem(PRODUCT_STATE_KEY),
          'pending authorization record',
        ),
      );
      value[field] = field === 'issuedAt' ? -500000 : 'foreign';
      store.setItem(PRODUCT_STATE_KEY, JSON.stringify(value));
      expect(() =>
        consumeProductAuthorization(
          config,
          {
            state: requiredFixture(
              url.searchParams.get('state'),
              'authorization state',
            ),
            code: 'synthetic',
          },
          store,
          101,
        ),
      ).toThrow();
      expect(store.getItem(PRODUCT_STATE_KEY)).toBeNull();
    },
  );
  it('rejects denial, expiry, duplicate scope and external/action continuations', async () => {
    const config = requiredFixture(
        controlledConfig(profile),
        'controlled profile',
      ),
      store = storage();
    for (const invalid of [
      'https://evil.test',
      '//evil.test',
      path + '&connectionId=C1',
      path + '&run=true',
      '/space/S2/store/firestore/project/P1/access?connectionId=C1',
      path + '#code=secret',
      '/space/S1/store/firestore/project/P1/query/q?connectionId=C1',
    ])
      expect(accessReturnPath(invalid, connection)).toBe(false);
    const url = new URL(
      await beginProductAuthorization(
        config,
        connection,
        path,
        store,
        crypto,
        100,
      ),
    );
    expect(() =>
      consumeProductAuthorization(
        config,
        {
          state: requiredFixture(
            url.searchParams.get('state'),
            'authorization state',
          ),
          error: 'denied',
        },
        store,
        101,
      ),
    ).toThrow('not completed');
    const expired = new URL(
      await beginProductAuthorization(
        config,
        connection,
        path,
        store,
        crypto,
        100,
      ),
    );
    expect(() =>
      consumeProductAuthorization(
        config,
        {
          state: requiredFixture(
            expired.searchParams.get('state'),
            'expired authorization state',
          ),
          code: 'x',
        },
        store,
        300100,
      ),
    ).toThrow('Restart');
  });
  it('fails closed when browser storage cannot persist PKCE state', async () => {
    const store = storage();
    store.setItem = () => {
      throw new Error('unavailable');
    };
    await expect(
      beginProductAuthorization(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
        connection,
        path,
        store,
        crypto,
        100,
      ),
    ).rejects.toThrow('unavailable');
  });
});
