import { feedbackOriginAllowed } from './improveit-embed';

const at = (url: string) => {
  const { origin, hostname } = new URL(url);
  return { origin, hostname };
};

describe('feedbackOriginAllowed', () => {
  const origins = ['https://datatug.app'];
  const datatug = { origins, loopback: true };

  it('allows a registered origin and refuses another site', () => {
    expect(feedbackOriginAllowed(datatug, at('https://datatug.app/x'))).toBe(
      true,
    );
    expect(feedbackOriginAllowed(datatug, at('https://evil.example/'))).toBe(
      false,
    );
    expect(
      feedbackOriginAllowed(datatug, at('https://datatug.app.evil.example/')),
    ).toBe(false);
  });

  it('allows loopback development origins on any port', () => {
    for (const url of [
      'http://localhost:4200/',
      'http://127.0.0.1:4382/',
      'http://[::1]:8080/',
      'http://datatug.localhost:4200/',
    ])
      expect(feedbackOriginAllowed(datatug, at(url))).toBe(true);
    expect(
      feedbackOriginAllowed(datatug, at('http://localhost.evil.example/')),
    ).toBe(false);
  });

  it('refuses loopback origins for a product that did not opt in', () => {
    expect(
      feedbackOriginAllowed({ origins }, at('http://127.0.0.1:4200/')),
    ).toBe(false);
    expect(feedbackOriginAllowed({ origins }, at('http://localhost/'))).toBe(
      false,
    );
  });
});
