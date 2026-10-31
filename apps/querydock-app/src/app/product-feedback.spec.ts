import { productFeedbackAllowed, QUERYDOCK_FEEDBACK } from './product-feedback';

it.each([
  '/',
  '/?token=ROOT_QUERY_CANARY#ROOT_HASH_CANARY',
  '/?token=private',
  '/#q=private',
  '/en/',
  '/ru/',
  '/en/examples/',
  '/ru/sql/sqlite/run/',
  '/sql/',
  '/sql/duckdb',
  '/sql/abcdefghijklmnop',
  '/sql/abcdefghijklmnop/3',
  '/sql/?token=QUERY_CANARY#SQL_CANARY',
  '/en/#q=private',
  '/sql/#q=%E0%A4%A',
  '/sql/#q=vessels&token=private',
  `/sql/example/${'a'.repeat(64)}/joins/${'b'.repeat(64)}`,
])('admits the local launcher on recognized full page %s', (address) => {
  expect(
    productFeedbackAllowed(new URL(address, 'https://querydock.run')),
  ).toBe(true);
});
it.each([
  '/sql/abcdefghijklmnop/3/embed',
  '/sql/embed',
  '/login',
  '/sso/callback',
  '/sql/example/joins',
  '/sql/bad',
  '/sql/abcdefghijklmnop/0',
  '/unknown',
])('keeps invalid routes and embed viewers excluded %s', (address) => {
  expect(
    productFeedbackAllowed(new URL(address, 'https://querydock.run')),
  ).toBe(false);
});
it.each(['/', '/sql/'])(
  'does not access search/hash or alter the address on %s',
  (pathname) => {
    const location = {
      pathname,
      get search(): string {
        throw new Error('Private query accessed');
      },
      get hash(): string {
        throw new Error('Private fragment accessed');
      },
    };
    expect(productFeedbackAllowed(location)).toBe(true);
  },
);
it('uses QueryDock identity and only its registered origin', () => {
  expect(QUERYDOCK_FEEDBACK).toEqual({
    space: 'ao58m',
    app: '68be5a2b72bb6213ed8378a2aa3814c0',
    origins: ['https://querydock.run'],
  });
});

it('keeps root to SQL to root eligibility without reading private URL fields', () => {
  const location = {
    pathname: '/',
    get search(): string {
      throw new Error('Private query accessed');
    },
    get hash(): string {
      throw new Error('Private fragment accessed');
    },
  };
  for (const pathname of ['/', '/sql/', '/']) {
    location.pathname = pathname;
    expect(productFeedbackAllowed(location)).toBe(true);
  }
});
