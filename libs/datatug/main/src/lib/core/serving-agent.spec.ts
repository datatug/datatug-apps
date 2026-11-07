import { describe, expect, it } from 'vitest';
import { isLocalWebUi, isServingAgentStoreId } from './serving-agent';

const tag = (content: string | null) => ({
  querySelector: () => ({ getAttribute: () => content }) as unknown as Element,
});
const withTag = tag('{"mode":"local","agentPath":"/datatug","localApi":"1.0"}');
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
    [
      'a tag of another mode',
      'http-datatug-app.localhost:8989',
      tag('{"mode":"cloud"}'),
    ],
    ['a tag that is not JSON', 'http-datatug-app.localhost:8989', tag('{')],
    [
      'a tag that is not an object',
      'http-datatug-app.localhost:8989',
      tag('null'),
    ],
    ['an empty tag', 'http-datatug-app.localhost:8989', tag(null)],
  ])('is not %s', (_, id, doc) => {
    expect(isServingAgentStoreId(id, doc, loc)).toBe(false);
  });
  it('is false without a document or location', () => {
    expect(isServingAgentStoreId('x', undefined, loc)).toBe(false);
    expect(isServingAgentStoreId('x', withTag, undefined)).toBe(false);
  });
});

describe('isLocalWebUi', () => {
  it('is true only for a valid local-mode runtime tag', () => {
    expect(isLocalWebUi(withTag)).toBe(true);
    expect(isLocalWebUi(withoutTag)).toBe(false);
    expect(isLocalWebUi(tag('{"mode":"cloud"}'))).toBe(false);
    expect(isLocalWebUi(tag('{'))).toBe(false);
    expect(isLocalWebUi(undefined)).toBe(false);
  });
});
