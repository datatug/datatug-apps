import { describe, expect, it } from 'vitest';
import { isServingAgentStoreId } from './serving-agent';

const withTag = { querySelector: () => ({}) as Element };
const withoutTag = { querySelector: () => null };
const loc = { protocol: 'http:', host: 'datatug-app.localhost:8989' };

describe('isServingAgentStoreId', () => {
  it('is the agent that served the page in local mode', () => {
    expect(
      isServingAgentStoreId('http-datatug-app.localhost:8989', withTag, loc),
    ).toBe(true);
  });
  it.each([
    ['another port', 'http-datatug-app.localhost:8990', withTag],
    ['another host', 'http-evil.localhost:8989', withTag],
    [
      'no runtime tag (datatug.app)',
      'http-datatug-app.localhost:8989',
      withoutTag,
    ],
    ['no store', undefined, withTag],
  ])('is not %s', (_, id, doc) => {
    expect(isServingAgentStoreId(id, doc, loc)).toBe(false);
  });
  it('is false without a document or location', () => {
    expect(isServingAgentStoreId('x', undefined, loc)).toBe(false);
    expect(isServingAgentStoreId('x', withTag, undefined)).toBe(false);
  });
});
