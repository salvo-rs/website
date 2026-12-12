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
