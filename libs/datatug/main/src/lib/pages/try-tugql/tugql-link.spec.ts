// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  decodeTugqlLink,
  encodeTugqlFragment,
  TUGQL_LINK_FRAGMENT_MAX_CHARS,
  TUGQL_LINK_TEXT_MAX_BYTES,
  TugqlLinkError,
} from './tugql-link';

const base64url = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString('base64url');

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const failure = async (search: string, hash: string) => {
  try {
    await decodeTugqlLink(search, hash);
  } catch (error) {
    expect(error).toBeInstanceOf(TugqlLinkError);
    return (error as TugqlLinkError).code;
  }
  throw new Error('expected a failure');
};

describe('TugQL links', () => {
  const text = "-- ünïcode\ndatabases (\n  c = 'x'\n)\nfrom c::T as t\nselect t.a\n";

  it('round-trips the query text through #tugql=', async () => {
    const fragment = await encodeTugqlFragment(text);
    expect(fragment).toMatch(/^#tugql=[A-Za-z0-9_-]+$/);
    expect(await decodeTugqlLink('', fragment)).toBe(text);
  });

  it('decodes a payload made by another encoder (unpadded base64url of gzip UTF-8)', async () => {
    const payload = base64url(await gzip(new TextEncoder().encode(text)));
    expect(await decodeTugqlLink('', `#tugql=${payload}`)).toBe(text);
  });

  it('has no query when the address has no fragment', async () => {
    expect(await decodeTugqlLink('', '')).toBeUndefined();
    expect(await decodeTugqlLink('', '#')).toBeUndefined();
  });

  it('rejects a query string, even next to a valid fragment', async () => {
    const fragment = await encodeTugqlFragment(text);
    expect(await failure('?tugql=abc', fragment)).toBe('query-string');
  });

  it('rejects another fragment key, padding and non-canonical trailing bits', async () => {
    expect(await failure('', '#s=abc')).toBe('fragment');
    expect(await failure('', '#tugql=')).toBe('fragment');
    expect(await failure('', '#tugql=ab+c')).toBe('fragment');
    expect(await failure('', '#tugql=abc=')).toBe('fragment');
    expect(await failure('', '#tugql=a')).toBe('fragment');
    expect(await failure('', '#tugql=ab')).toBe('fragment'); // "b" leaves non-zero bits
  });

  it('caps the fragment before decoding it', async () => {
    expect(await failure('', '#tugql=' + 'A'.repeat(TUGQL_LINK_FRAGMENT_MAX_CHARS))).toBe('encoded-limit');
  });

  it('caps the decoded text (a small link that expands too far)', async () => {
    const bomb = base64url(await gzip(new Uint8Array(TUGQL_LINK_TEXT_MAX_BYTES + 1).fill(32)));
    expect(bomb.length).toBeLessThan(TUGQL_LINK_FRAGMENT_MAX_CHARS);
    expect(await failure('', `#tugql=${bomb}`)).toBe('decoded-limit');
    await expect(encodeTugqlFragment(' '.repeat(TUGQL_LINK_TEXT_MAX_BYTES + 1))).rejects.toMatchObject({ code: 'decoded-limit' });
  });

  it('rejects corrupt or truncated gzip and invalid UTF-8', async () => {
    const whole = await gzip(new TextEncoder().encode(text));
    expect(await failure('', `#tugql=${base64url(whole.subarray(0, whole.length - 4))}`)).toBe('gzip');
    expect(await failure('', `#tugql=${base64url(new TextEncoder().encode('plain text'))}`)).toBe('gzip');
    expect(await failure('', `#tugql=${base64url(await gzip(new Uint8Array([0xff, 0xfe])))}`)).toBe('utf8');
  });
});
