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
import {
  createTranslator,
  translationOptions,
} from './translation-provider.js';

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

test('navigation is seeded once and human edits survive subsequent runs', async (t) => {
  const { from, to, run } = fixture(t);
  mkdirSync(join(from, 'guide'));
  const paths = ['_nav.json', join('guide', '_meta.json')];
  for (const path of paths) writeFileSync(join(from, path), '["开发指南"]');
  const initial = await run(async () => 'Einleitung');
  assert.equal(initial.copied, 2);
  assert.deepEqual(initial.localizedDifferences, []);
  for (const path of paths)
    assert.equal(readFileSync(join(to, path), 'utf8'), '["开发指南"]');
  const repeated = await run(assert.fail);
  assert.equal(repeated.copied, 0);
  assert.deepEqual(repeated.localizedDifferences, []);
  for (const path of paths) {
    writeFileSync(join(to, path), '["開発ガイド"]');
    writeFileSync(join(from, path), '["指南"]');
  }
  for (const dryRun of [true, false]) {
    const stats = await translateFolder(from, to, '日本語', assert.fail, {
      dryRun,
    });
    assert.equal(stats.copied, 0);
    assert.equal(stats.failed, 0);
    assert.deepEqual(stats.localizedDifferences.sort(), paths);
    for (const path of paths)
      assert.equal(readFileSync(join(to, path), 'utf8'), '["開発ガイド"]');
  }
});

test('only explicitly shared resources are synchronized', async (t) => {
  const { from, to, run } = fixture(t);
  mkdirSync(join(from, 'LLMs'));
  writeFileSync(join(from, 'LLMs', 'guide.md'), 'shared');
  writeFileSync(join(from, 'img.png'), 'image');
  writeFileSync(join(from, 'custom.json'), 'source');
  writeFileSync(join(from, 'LLMs', 'custom.json'), 'source');
  const stats = await run(async () => 'translated');
  assert.equal(stats.failed, 0);
  assert.equal(stats.copied, 2);
  assert.equal(stats.skipped, 2);
  assert.equal(readFileSync(join(to, 'LLMs', 'guide.md'), 'utf8'), 'shared');
  assert.equal(readFileSync(join(to, 'img.png'), 'utf8'), 'image');
  assert.deepEqual(readdirSync(join(to, 'LLMs')), ['guide.md']);
  writeFileSync(join(to, 'custom.json'), 'local');
  await run(assert.fail);
  assert.equal(readFileSync(join(to, 'custom.json'), 'utf8'), 'local');
});

test('provider selection is explicit when multiple keys exist', async (t) => {
  const keys = {
    OPENAI_API_KEY: 'one',
    MOONSHOT_API_KEY: 'two',
    DEEPSEEK_API_KEY: 'three',
  };
  assert.throws(() => translationOptions([], {}), /provider/);
  assert.throws(() => translationOptions([], keys), /provider/);
  assert.throws(
    () => translationOptions(['--provider', 'other'], keys),
    /provider/,
  );
  assert.throws(
    () => translationOptions(['--provider', 'openai'], {}),
    /OPENAI_API_KEY/,
  );
  const write = t.mock.method(process.stdout, 'write', () => true);
  const output = t.mock.method(console, 'log', () => {});
  for (const [provider, key, baseURL] of [
    ['moonshot', 'MOONSHOT_API_KEY', 'https://api.moonshot.cn/v1'],
    ['deepseek', 'DEEPSEEK_API_KEY', 'https://api.deepseek.com/v1'],
    ['openai', 'OPENAI_API_KEY', 'https://api.openai.com/v1'],
  ]) {
    const options = translationOptions(['--provider', provider], keys);
    assert.deepEqual(options, translationOptions([], { [key]: keys[key] }));
    class MockClient {
      constructor(config) {
        assert.equal(config.apiKey, keys[key]);
        assert.equal(config.baseURL, baseURL);
        assert.equal(config.logLevel, 'off');
      }
      chat = {
        completions: {
          stream: (request) => ({
            finalChatCompletion: async () => ({
              choices: [
                {
                  finish_reason: 'stop',
                  message: { content: request.messages[1].content },
                },
              ],
            }),
          }),
        },
      };
    }
    const text = await createTranslator(options, MockClient)(
      'private text',
      'Italiano',
    );
    assert.match(text, /private text/);
  }
  assert.equal(output.mock.callCount(), 0);
  assert.equal(write.mock.callCount(), 0);
});

test('a dry run counts pending documents without writes, keys or requests', async (t) => {
  const { from, to } = fixture(t);
  writeFileSync(join(from, 'image.png'), 'bytes');
  const options = translationOptions(['--provider', 'openai', '--dry-run'], {});
  const translate = createTranslator(options, assert.fail);
  const stats = await translateFolder(from, to, 'Italiano', translate, options);
  assert.equal(stats.pending, 1);
  assert.equal(stats.failed, 0);
  assert.throws(() => readdirSync(to), { code: 'ENOENT' });
});

test('provider error payloads do not reach file diagnostics', async (t) => {
  const { run } = fixture(t);
  const error = t.mock.method(console, 'error', () => {});
  class MockClient {
    chat = {
      completions: {
        stream: () => {
          throw new Error('private request');
        },
      },
    };
  }
  const options = translationOptions([], { OPENAI_API_KEY: 'one' });
  assert.equal((await run(createTranslator(options, MockClient))).failed, 1);
  assert.equal(error.mock.callCount(), 1);
  assert.equal(
    error.mock.calls[0].arguments[1].message,
    'openai translation request failed',
  );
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
