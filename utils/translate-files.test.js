import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import locales from './locales.json' with { type: 'json' };
import { translateFolder } from './translate-files.js';
import { checkTranslation, completedText } from './translation-structure.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'salvo-docs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const from = join(root, 'from');
  const to = join(root, 'to');
  mkdirSync(from);
  const source = join(from, 'page.mdx');
  const target = join(to, 'page.mdx');
  writeFileSync(source, 'first');
  return {
    from,
    to,
    source,
    target,
    run: (fn) => translateFolder(from, to, 'Deutsch', fn),
  };
}

test('a formatted marker skips the provider and unmarked pages stay manual', async (t) => {
  const { run, source, target } = fixture(t);
  assert.equal((await run(async (text) => text.toUpperCase())).translated, 1);
  writeFileSync(target, readFileSync(target, 'utf8') + '\r\n');
  assert.equal((await run(assert.fail)).unchanged, 1);
  writeFileSync(source, 'changed');
  assert.equal((await run(async () => 'updated')).translated, 1);
  writeFileSync(target, 'edited by hand');
  assert.equal((await run(assert.fail)).manual, 1);
  assert.equal(readFileSync(target, 'utf8'), 'edited by hand');
});

for (const changed of ['source', 'target']) {
  test(
    'a concurrent edit of ' + changed + ' prevents publication',
    async (t) => {
      const { run, source, target, to } = fixture(t);
      t.mock.method(console, 'error', () => {});
      await run(async () => 'original');
      const original = readFileSync(target, 'utf8');
      writeFileSync(source, 'second');
      const result = await run(async () => {
        writeFileSync(changed === 'source' ? source : target, 'third');
        return 'stale';
      });
      assert.equal(result.failed, 1);
      assert.equal(
        readFileSync(target, 'utf8'),
        changed === 'source' ? original : 'third',
      );
      assert.deepEqual(readdirSync(to), ['page.mdx']);
    },
  );
}

test('empty output counts as a failure and does not stop the remaining files', async (t) => {
  const { from, to, run } = fixture(t);
  t.mock.method(console, 'error', () => {});
  writeFileSync(join(from, 'other.md'), 'second');
  writeFileSync(join(from, 'img.png'), 'raw');
  const stats = await run(async (text) => (text === 'first' ? '' : 'ok'));
  assert.equal(stats.failed, 1);
  assert.equal(stats.translated, 1);
  assert.equal(stats.copied, 1);
  assert.deepEqual(readdirSync(to).sort(), ['img.png', 'other.md']);
});

test('each generated locale has a single source maintained by hand', () => {
  assert.equal(
    new Set(locales.map((locale) => locale.lang)).size,
    locales.length,
  );
  const originals = locales
    .filter((locale) => !locale.source)
    .map((locale) => locale.lang);
  assert.deepEqual(originals.sort(), ['en', 'zh-hans']);
  for (const { source, title, lang } of locales) {
    assert.ok(title.replace(/^Salvo - /, '').trim(), lang);
    if (source) assert.ok(originals.includes(source), lang);
  }
});

test('rejects interrupted responses even when the last paragraph looks complete', () => {
  const response = (reason) => ({
    choices: [{ finish_reason: reason, message: { content: 'Einleitung.' } }],
  });
  assert.equal(completedText(response('stop')), 'Einleitung.');
  for (const reason of ['length', 'content_filter', null]) {
    assert.throws(
      () => completedText(response(reason)),
      /Incomplete translation/,
    );
  }
});

test('rejects damaged output before replacing an existing translation', async (t) => {
  const { run, source, target } = fixture(t);
  t.mock.method(console, 'error', () => {});
  await run(async () => 'original');
  const original = readFileSync(target, 'utf8');
  const page = [
    '---',
    'overview: true',
    'title: Examples',
    '---',
    "import { Tab, Tabs } from '@rspress/core/theme';",
    '# Router',
    '```rust',
    '# use salvo::Router;',
    '```',
    '<Tabs>',
    '<Tab label="main.rs">',
    '```rust file="<root>/main.rs"',
    '```',
    '</Tab>',
    '</Tabs>',
    '## Methods',
    '| Method |',
    '|---|',
    '| detect() |',
    '[docs]: https://salvo.rs/',
  ].join('\n');
  writeFileSync(source, page);
  for (const broken of [
    page.replace('overview: true', 'Übersicht: wahr'),
    page.replace('title: Examples', 'Titel: Beispiele'),
    page.replace('import ', ''),
    page.slice(0, page.indexOf('# use')),
    page.replace('</Tab>', ''),
    page.replace('main.rs"', 'file.rs"'),
    page.replace('<root>/main.rs', '<root>/missing.rs'),
    page.replace('## Methods', ''),
    page.replace('| detect() |', '| det'),
    page.split('[docs]')[0],
    page + '\n{/* Auto generated, origin file hash:bad */}',
  ]) {
    assert.equal((await run(async () => broken)).failed, 1, broken);
    assert.equal(readFileSync(target, 'utf8'), original);
  }
  const valid = page
    .replace('Examples', 'Beispiele')
    .replace('Methods', 'Methoden');
  assert.equal((await run(async () => valid)).translated, 1);
  assert.equal((await run(assert.fail)).unchanged, 1);
});

test('a matching source digest does not hide a truncated translation', async (t) => {
  const { run, source, target } = fixture(t);
  t.mock.method(console, 'error', () => {});
  writeFileSync(source, '# Router\n\n```rust\nRouter::new()\n```');
  await run(async (text) => text);
  const damaged = readFileSync(target, 'utf8').replace(
    'Router::new()\n```',
    'Router::',
  );
  writeFileSync(target, damaged);
  let calls = 0;
  const stats = await run(() => calls++);
  assert.equal(calls, 0);
  assert.equal(stats.failed, 1);
  assert.equal(readFileSync(target, 'utf8'), damaged);
});

for (const { lang, source } of locales) {
  const guide = (locale, page) =>
    readFileSync(join('docs', locale, 'guide', page + '.mdx'), 'utf8');

  test(lang + ' quick start embeds the standalone examples in order', () => {
    const text = guide(lang, 'quick-start');
    assert.match(text, /cargo new hello --bin\r?\ncd hello/);
    assert.deepEqual(
      Array.from(text.matchAll(/file="<root>\/codes\/([^"]+)"/g), (m) => m[1]),
      [
        'hello/Cargo.toml',
        'hello/src/main.rs',
        'hello-h3/generate-local-cert.sh',
        'hello-h3/src/main.rs',
        'hello-h3/Cargo.toml',
      ],
    );
  });
  if (!source) continue;
  for (const page of [
    'concepts/router',
    'features/openapi',
    'concepts/index',
    'features/index',
    'topics/index',
  ]) {
    test(lang + '/' + page + ' preserves the source structure', () => {
      const translation = guide(lang, page).replace(
        /\{\/\* Auto generated, origin file hash:\s*[0-9a-f]{32}\s*\*\/\}\s*$/,
        '',
      );
      checkTranslation(guide(source, page), translation);
      if (page === 'concepts/router') assert.match(translation, /`detect\(\)`/);
      if (page === 'features/openapi')
        assert.match(translation, /EndpointOutRegister for Error/);
    });
  }
}
