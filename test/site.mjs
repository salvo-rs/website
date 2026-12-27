import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import salvo from '../salvo.json' with { type: 'json' };

const locales = [
  { lang: 'en', title: 'Salvo' },
  { lang: 'zh-hans', title: 'Salvo' },
];
const labels = {
  markdownActions: { en: 'Markdown actions', 'zh-hans': 'Markdown 操作' },
  copyMarkdownLinkText: {
    en: 'Copy Markdown link',
    'zh-hans': '复制 Markdown 链接',
  },
};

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

async function openPage(t, width, locale = 'en-US') {
  const page = await browser.newPage({
    locale,
    viewport: { width, height: 880 },
  });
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

test('each llms.txt uses the same localized title as the home page', () => {
  for (const { lang, title } of locales) {
    const root = join('doc_build', lang === 'en' ? '' : lang);
    const index = readFileSync(join(root, 'llms.txt'), 'utf8');
    const home = readFileSync(join(root, 'index.html'), 'utf8');
    assert.ok(title.trim(), lang);
    assert.equal(index.split(/\r?\n/, 1)[0], '# ' + title, lang);
    assert.ok(index.includes('/guide/quick-start.md'), lang);
    assert.ok(home.includes('<title>' + title + '</title>'), lang);
  }
});

test('all generated HTML pages share their public URL and an existing image', () => {
  for (const file of files) {
    if (!file.endsWith('.html')) continue;
    const html = readFileSync(join('doc_build', file), 'utf8');
    const head = html.split('</head>', 1)[0];
    const meta = (key) => {
      const tags = Array.from(
        head.matchAll(/<meta property="og:(url|image)" content="([^"]+)"/g),
      ).filter(([, name]) => name === key);
      assert.equal(tags.length, 1, file + ' og:' + key);
      return new URL(tags[0][2]);
    };
    // Share the destination of each legacy redirect.
    const canonical = file
      .replace(/donate\/index\.html$/, 'donate.html')
      .replace(/index\.html$/, '');
    assert.equal(meta('url').href, 'https://salvo.rs/' + canonical, file);
    const image = meta('image');
    assert.equal(image.origin, 'https://salvo.rs', file);
    assert.match(image.pathname, /\.(?:png|jpe?g)$/);
    assert.ok(files.has(pathFor(image)), file);
  }
});

test('donation page supports navigation, refresh, direct links and old bookmarks', async (t) => {
  const page = await openPage(t, 1440);
  await page.goto(origin + '/guide/quick-start.html', {
    waitUntil: 'networkidle',
  });
  await page.getByText(salvo.version, { exact: true }).first().hover();
  await page.getByRole('link', { name: 'Donate', exact: true }).first().click();
  await page.waitForURL(origin + '/donate.html');
  await page.getByRole('heading', { name: 'Donate' }).waitFor();
  await page
    .locator(
      'head meta[property="og:url"][content="https://salvo.rs/donate.html"]',
    )
    .waitFor({ state: 'attached' });
  assert.equal(await page.locator('head meta[property="og:url"]').count(), 1);
  assert.equal((await page.reload()).status(), 200);
  assert.equal(
    (await page.goto(origin + '/zh-hans/donate.html')).status(),
    200,
  );
  await page.goto(origin + '/zh-hans/donate/index.html');
  await page.waitForURL(origin + '/zh-hans/donate.html');
});

for (const [lang, width] of [
  ['en', 1440],
  ['zh-hans', 375],
]) {
  test(lang + ' Markdown actions support keyboard navigation', async (t) => {
    const page = await openPage(t, width, lang === 'en' ? 'en-US' : 'zh-CN');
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
    const markdown = group.locator('a[href$=".md"]');
    assert.ok(await markdown.evaluate((el) => el === document.activeElement));
    assert.equal(
      await markdown.getAttribute('href'),
      origin + prefix + '/guide/quick-start.md',
    );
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
