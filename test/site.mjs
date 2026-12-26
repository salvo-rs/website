import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import labels from '../i18n.json' with { type: 'json' };
import locales from '../utils/locales.json' with { type: 'json' };

// Serve only the generated files. No network requests or SPA fallback.
const origin = 'https://docs.invalid';
const files = new Set(
  readdirSync('doc_build', { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name).split(sep).slice(1).join('/'),
    ),
);
const pathFor = (url) =>
  decodeURIComponent(url.pathname.slice(1)) +
  (url.pathname.endsWith('/') ? 'index.html' : '');

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

async function openPage(t, width) {
  const page = await browser.newPage({ viewport: { width, height: 880 } });
  t.after(() => page.close());
  page.setDefaultTimeout(10000);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = pathFor(url);
    if (url.origin !== origin || !files.has(file)) {
      return route.fulfill({ status: 404, body: 'Not found' });
    }
    return route.fulfill({ path: join('doc_build', file) });
  });
  return page;
}

test('static documentation links and fragments resolve without rewrites', () => {
  const pages = new Map();
  for (const file of files) {
    if (!file.endsWith('.html')) continue;
    const html = readFileSync(join('doc_build', file), 'utf8');
    // Rspress serializes anchor attributes with double quotes.
    pages.set(file, {
      links: Array.from(
        html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g),
        (m) => m[1],
      ),
      ids: new Set(Array.from(html.matchAll(/\sid="([^"]+)"/g), (m) => m[1])),
    });
  }
  const missing = new Set();
  for (const [file, { links }] of pages) {
    for (const link of links) {
      const url = new URL(link, origin + '/' + file);
      if (url.origin !== origin) continue;
      const target = pathFor(url);
      const id = decodeURIComponent(url.hash.slice(1));
      if (!files.has(target) || (id && !pages.get(target)?.ids.has(id))) {
        missing.add(file + ' -> ' + link);
      }
    }
  }
  assert.deepEqual([...missing].slice(0, 10), []);
  for (const { lang } of locales) {
    const prefix = lang === 'en' ? '' : lang + '/';
    const page = pages.get(prefix + 'guide/quick-start.html');
    assert.ok(page.links.includes('/' + prefix + 'donate.html'));
    assert.ok(page.links.includes('/guide/quick-start.html'));
  }
});

test('donation page supports navigation, refresh, direct links and old bookmarks', async (t) => {
  const page = await openPage(t, 1440);
  await page.goto(origin + '/guide/quick-start.html', {
    waitUntil: 'networkidle',
  });
  await page.getByRole('link', { name: 'Donate', exact: true }).first().click();
  await page.waitForURL(origin + '/donate.html');
  await page.getByRole('heading', { name: 'Sponsorship Project' }).waitFor();
  assert.equal((await page.reload()).status(), 200);
  assert.equal((await page.goto(origin + '/ja/donate.html')).status(), 200);
  await page.goto(origin + '/ja/donate/index.html');
  await page.waitForURL(origin + '/ja/donate.html');
});

for (const [lang, width] of [
  ['en', 1440],
  ['zh-hans', 375],
]) {
  test(lang + ' Markdown actions support keyboard navigation', async (t) => {
    const page = await openPage(t, width);
    const prefix = lang === 'en' ? '' : '/' + lang;
    await page.goto(origin + prefix + '/guide/quick-start.html', {
      waitUntil: 'networkidle',
    });
    const name = labels.markdownActions[lang];
    const button = page.getByRole('button', { name, exact: true });
    await button.press('Enter');
    const group = page.getByRole('group', { name });
    await group.waitFor();
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    assert.equal(
      await button.getAttribute('aria-controls'),
      await group.getAttribute('id'),
    );
    await page.keyboard.press('Tab');
    const copy = group.getByRole('button', {
      name: labels.copyMarkdownLinkText[lang],
    });
    assert.ok(await copy.evaluate((el) => el === document.activeElement));
    await page.keyboard.press('Tab');
    const link = group.getByRole('link', { name: /ChatGPT/ });
    assert.ok(await link.evaluate((el) => el === document.activeElement));
    assert.ok(
      new URL(await link.getAttribute('href')).searchParams
        .get('q')
        .includes(prefix + '/guide/quick-start.md'),
    );
    await page.keyboard.press('Escape');
    await group.waitFor({ state: 'hidden' });
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.ok(await button.evaluate((el) => el === document.activeElement));
  });
}
