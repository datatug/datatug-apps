import { productFeedbackAllowed, QUERYDOCK_FEEDBACK } from './product-feedback';
import { SAMPLE_SNAPSHOT } from './sample';

it.each(['/sql/#q=vessels', '/en/#q=count', '/ru/#q=1'])(
  'admits validated local query selection %s',
  (address) => {
    expect(
      productFeedbackAllowed(
        new URL(address, 'https://querydock.run'),
        SAMPLE_SNAPSHOT,
      ),
    ).toBe(true);
  },
);
it.each([
  '/sql/#q=private',
  '/sql/#q=vessels&token=private',
  '/sql/#q=vessels&q=count',
  '/sql/#s=private&q=vessels',
  '/sql/#q=%E0%A4%A',
])('excludes unvalidated or mixed fragment context %s', (address) => {
  expect(
    productFeedbackAllowed(
      new URL(address, 'https://querydock.run'),
      SAMPLE_SNAPSHOT,
    ),
  ).toBe(false);
});

it.each([
  '/',
  '/en/',
  '/ru/',
  '/en/examples/',
  '/ru/sql/sqlite/run/',
  '/sql/',
  '/sql/duckdb',
  '/sql/example/joins',
])('admits ordinary product page %s', (pathname) => {
  expect(productFeedbackAllowed({ pathname, search: '', hash: '' })).toBe(true);
});
it.each([
  '/sql/abcdefghijklmnop/3',
  '/sql/abcdefghijklmnop/3/embed',
  '/login',
  '/?token=private',
  '/#q=private',
  '/sso/callback',
  '/en/?token=private',
  '/sql/#snapshot=private',
  '/en/#q=private',
])('excludes protected address %s', (address) => {
  const location = new URL(address, 'https://querydock.run');
  expect(productFeedbackAllowed(location)).toBe(false);
});
it('uses QueryDock identity and only its registered origin', () => {
  expect(QUERYDOCK_FEEDBACK).toEqual({
    space: 'ao58m',
    app: '68be5a2b72bb6213ed8378a2aa3814c0',
    origins: ['https://querydock.run'],
  });
});
