import assert from 'node:assert/strict';
import { test } from 'node:test';
import serveMarkdown from '../../netlify/edge-functions/markdown.ts';
import { markdownPath } from './markdown-path.mjs';
import { listPages, locales } from './pages.mjs';

test('maps every URL of every page to its Markdown file', () => {
  for (const locale of locales) {
    const prefix = locale === 'en' ? '' : `/${locale}`;
    for (const page of listPages(locale)) {
      const name = `${prefix}/${page.replace(/\.mdx?$/, '')}`;
      const url = name.replace(/(^|\/)index$/, '');
      const expected = `${name}.md`;
      assert.equal(markdownPath(url), expected);
      assert.equal(markdownPath(`${url}/`), expected);
      assert.equal(markdownPath(`${name}.html`), expected);
    }
  }
});

test('leaves other files alone', () => {
  for (const path of ['/llms.txt', '/guide/ai.md', '/images/logo.svg'])
    assert.equal(markdownPath(path), undefined);
});

test('the edge function never leaves the site', () => {
  const rewrite = (url) => serveMarkdown(new Request(url))?.href;
  assert.equal(
    rewrite('https://salvo.rs/guide/ai?a=b'),
    'https://salvo.rs/guide/ai.md?a=b',
  );
  assert.equal(
    rewrite('https://salvo.rs//example.com/page'),
    'https://salvo.rs//example.com/page.md',
  );
  assert.equal(rewrite('https://salvo.rs/llms.txt'), undefined);
});
