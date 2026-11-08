import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  examplesDescription,
  homeDescription,
  localizedDocument,
  structuredData,
} from './documents.mjs';
import { socialImage } from './icons.mjs';

const shell = `<!doctype html><html lang="en"><head><title>Fixture</title><meta name="description" content="old"></head><body><querydock-root></querydock-root></body></html>`;

test('home JSON-LD states the free browser app without ratings or invented counts', () => {
  for (const locale of ['en', 'ru']) {
    const html = localizedDocument(shell, locale);
    const raw = html.match(
      /<script type="application\/ld\+json">([^<]*)<\/script>/,
    )?.[1];
    assert.equal(raw, structuredData(locale));
    const data = JSON.parse(raw);
    const types = data['@graph'].map((node) => node['@type']);
    assert.deepEqual(types, ['Organization', 'WebSite', 'SoftwareApplication']);
    const app = data['@graph'][2];
    assert.equal(app.applicationCategory, 'DeveloperApplication');
    assert.equal(app.operatingSystem, 'Web browser');
    assert.equal(app.inLanguage, locale);
    assert.equal(app.offers.price, '0');
    assert.equal(app.offers.priceCurrency, 'USD');
    assert.equal(app.description, homeDescription(locale));
    assert.equal(
      app.url,
      locale === 'ru' ? 'https://querydock.run/ru/' : 'https://querydock.run/',
    );
    assert.equal(data['@graph'][0].name, 'DataTug');
    assert.equal(data['@graph'][0].url, 'https://datatug.app');
    assert.equal(data['@graph'][1].inLanguage, locale);
    assert.equal(JSON.stringify(data).includes('aggregateRating'), false);
    assert.match(
      html,
      /rel="canonical" href="https:\/\/querydock.run\/(?:ru\/)?"/,
    );
    assert.match(html, /hreflang="en"/);
    assert.match(html, /hreflang="ru"/);
    assert.match(html, /hreflang="x-default"/);
  }
  assert.doesNotMatch(localizedDocument(shell, 'en', 'examples'), /ld\+json/);
});

test('examples pages keep a unique 120-160 character description and a self canonical', () => {
  for (const locale of ['en', 'ru']) {
    const description = examplesDescription(locale);
    assert.ok(description.length >= 120 && description.length <= 160);
    assert.notEqual(description, homeDescription(locale));
    const html = localizedDocument(shell, locale, 'examples');
    assert.match(
      html,
      new RegExp(
        `name="description" content="${description.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`,
      ),
    );
    assert.match(
      html,
      new RegExp(
        `rel="canonical" href="https://querydock.run/${locale}/examples/"`,
      ),
    );
    assert.match(
      html,
      /property="og:image" content="https:\/\/querydock.run\/_querydock\/og.png"/,
    );
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.match(html, /property="og:title"/);
    assert.match(html, /property="og:description"/);
    assert.match(
      html,
      new RegExp(
        `property="og:url" content="https://querydock.run/${locale}/examples/"`,
      ),
    );
  }
});

test('social card is a 1200 by 630 PNG of the dock mark', () => {
  const png = socialImage();
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});
