import { test as base, expect } from '../helpers/demodb-guard';
import {
  checkoutAppOrigin,
  installCheckoutProviderGuard,
} from './checkout-provider-guard';
import { SIGN_IN_BUTTON } from '../helpers/sign-in-button';

const project = 'sneat-eur3-1';

function matchesBuyerToken(authorization: string | null, expectedUID: string) {
  const match =
    /^Bearer [A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/.exec(
      authorization ?? '',
    );
  if (!match) return false;
  try {
    const claims = JSON.parse(
      Buffer.from(match[1], 'base64url').toString('utf8'),
    );
    return (
      claims.sub === expectedUID &&
      claims.aud === project &&
      claims.iss === `https://securetoken.google.com/${project}` &&
      typeof claims.firebase?.sign_in_provider === 'string' &&
      claims.firebase.sign_in_provider !== 'anonymous'
    );
  } catch {
    return false;
  }
}

/** Normal dedicated-account authentication; never admin tokens or impersonation.
 * Passwords are injected privately by CI/local environment, never persisted.
 * Failure messages deliberately contain neither identity nor response bodies. */
export const test = base.extend<{
  signedInTestBuyer: Awaited<ReturnType<typeof installCheckoutProviderGuard>>;
}>({
  signedInTestBuyer: [
    async ({ page }, use, testInfo) => {
      if (
        process.env['DATATUG_CHECKOUT_PROVIDER_TEST'] !== '1' ||
        testInfo.project.use.trace !== 'off' ||
        testInfo.project.use.video !== 'off' ||
        testInfo.project.use.screenshot !== 'off'
      )
        throw new Error(
          'Dedicated TEST authentication requires explicit opt-in and disabled traces, video and screenshots.',
        );
      const expectedUID = process.env['DATATUG_CHECKOUT_TEST_BUYER_UID'];
      const email = process.env['DATATUG_CHECKOUT_TEST_EMAIL'];
      const password = process.env['DATATUG_CHECKOUT_TEST_PASSWORD'];
      if (
        !expectedUID ||
        (!process.env['DATATUG_CHECKOUT_TEST_STORAGE_STATE'] &&
          (!email || !password))
      )
        throw new Error(
          'Dedicated TEST buyer credentials and expected UID are required. No interactive fallback.',
        );
      const guard = await installCheckoutProviderGuard(page, async (request) =>
        matchesBuyerToken(
          await request.headerValue('authorization'),
          expectedUID,
        ),
      );
      // Login has no Pro continuation, so the guard can treat every
      // checkout attempt before buyer verification as a test failure.
      const signIn = new URL('/login', checkoutAppOrigin);
      try {
        guard.allowDocument(signIn);
        await page.goto(signIn.href);
        if (!process.env['DATATUG_CHECKOUT_TEST_STORAGE_STATE']) {
          const login = page.locator('sneat-login');
          await login
            .locator('ion-input[name="email"] input')
            .fill(email ?? '');
          await login
            .locator('ion-input[type="password"] input:not(.cloned-input)')
            .fill(password ?? '');
          await login.getByRole('button', { name: SIGN_IN_BUTTON }).click();
        }
        await expect
          .poll(
            async () => {
              // Read the actual Firebase record: Playwright storage exports
              // can use valueEncoded rather than plain record.value.
              return page.evaluate(
                async ({ expectedUID, project }) => {
                  const database = await new Promise<IDBDatabase | null>(
                    (resolve) => {
                      const request = indexedDB.open('firebaseLocalStorageDb');
                      request.onupgradeneeded = () =>
                        request.transaction?.abort();
                      request.onerror = () => resolve(null);
                      request.onsuccess = () => resolve(request.result);
                    },
                  );
                  if (!database) return false;
                  try {
                    if (
                      !database.objectStoreNames.contains(
                        'firebaseLocalStorage',
                      )
                    )
                      return false;
                    const records = await new Promise<
                      Array<{
                        value?: {
                          uid?: string;
                          isAnonymous?: boolean;
                          stsTokenManager?: { accessToken?: string };
                        };
                      }>
                    >((resolve, reject) => {
                      const request = database
                        .transaction('firebaseLocalStorage', 'readonly')
                        .objectStore('firebaseLocalStorage')
                        .getAll();
                      request.onsuccess = () => resolve(request.result);
                      request.onerror = () => reject(request.error);
                    });
                    return records.some((record) => {
                      const user = record.value;
                      try {
                        const jwt = user?.stsTokenManager?.accessToken;
                        if (!jwt) return false;
                        const claims = JSON.parse(
                          atob(
                            jwt
                              .split('.')[1]
                              .replace(/-/g, '+')
                              .replace(/_/g, '/'),
                          ),
                        );
                        return (
                          user.uid === expectedUID &&
                          user.isAnonymous === false &&
                          claims.sub === expectedUID &&
                          claims.aud === project &&
                          claims.iss ===
                            `https://securetoken.google.com/${project}`
                        );
                      } catch {
                        return false;
                      }
                    });
                  } finally {
                    database.close();
                  }
                },
                { expectedUID, project },
              );
            },
            {
              message:
                'Dedicated TEST buyer identity and Firebase project must match',
              timeout: 20000,
            },
          )
          .toBe(true);
      } catch {
        // Playwright fill failures may include the supplied value in their
        // call log. Its automatic error-context snapshot can also retain form
        // values even with screenshots disabled. Destroy the auth view first.
        try {
          await page.goto('about:blank', { timeout: 5000 });
        } catch {
          await page.close().catch(() => undefined);
        }
        // Never propagate the original error or attach its cause.
        throw new Error(
          'Dedicated TEST authentication failed. Check the private fixture credentials and expected UID.',
        );
      }
      // Destroy the login document before admitting checkout traffic.
      await page.goto('about:blank');
      await use(guard);
      await page.close().catch(() => undefined);
      guard.assertNoBlockedRequests();
    },
    { auto: false },
  ],
});
export { expect } from '../helpers/demodb-guard';
