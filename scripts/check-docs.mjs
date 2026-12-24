// Checks the rules in AGENTS.md that a build does not: both locales have the
// same pages with the same structure and code, every page has a title and a
// description, and all versions and Cargo features match salvo.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listPages, loadPage, repoRoot } from './lib/pages.mjs';
import { stripComments } from './lib/rust.mjs';

const salvo = JSON.parse(readFileSync(join(repoRoot, 'salvo.json'), 'utf8'));
const features = new Set(['default', ...salvo.features]);
const filters = process.argv.slice(2);
const wanted = (page) =>
  !filters.length || filters.some((filter) => page.includes(filter));

const DESCRIPTION_LIMIT = { en: 180, 'zh-hans': 90 };
const CJK = '\\u4e00-\\u9fff';
const PROSE_RULES = [
  [/docs\.rs\/[\w-]+\/latest/, `pin docs.rs links to ${salvo.version}`],
  [/\b(?:0|1)\.x\b|\bsalvo 1\b|\bsince (?:v?\d|salvo)/i, 'describe 2.0 only'],
  [
    new RegExp(`[${CJK}][,;:!?](?=\\s|$|[${CJK}])|[${CJK}]\\.(?=\\s|$)`),
    'use full-width punctuation after Chinese characters',
  ],
];

const problems = [];
const report = (file, line, message) =>
  problems.push(`${file}:${line} ${message}`);

const [en, zh] = ['en', 'zh-hans'].map(listPages);
for (const page of en)
  if (!zh.includes(page)) report(`docs/zh-hans/${page}`, 1, 'page is missing');
for (const page of zh)
  if (!en.includes(page)) report(`docs/en/${page}`, 1, 'page is missing');

for (const locale of ['en', 'zh-hans'])
  for (const page of listPages(locale).filter(wanted))
    checkPage(loadPage(locale, page));

for (const page of en.filter((page) => zh.includes(page) && wanted(page)))
  comparePages(loadPage('en', page), loadPage('zh-hans', page));

for (const locale of ['en', 'zh-hans'])
  for (const section of ['concepts', 'topics', 'features'])
    checkContents(locale, section);

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s) found.`);
  process.exit(1);
}
console.log(`Checked ${en.filter(wanted).length} pages in 2 languages.`);

function checkPage({ locale, file, frontmatter, headings, blocks, prose }) {
  if (frontmatter.pageType !== 'home') {
    const { title, description = '' } = frontmatter;
    if (!title) report(file, 1, 'frontmatter needs a title');
    if (!description) report(file, 1, 'frontmatter needs a description');
    if (description.length > DESCRIPTION_LIMIT[locale])
      report(
        file,
        1,
        `description has ${description.length} characters, at most ${DESCRIPTION_LIMIT[locale]} are allowed`,
      );
    const top = headings.filter(({ depth }) => depth === 1);
    if (top.length !== 1) report(file, 1, 'page needs exactly one h1');
    headings.forEach(({ depth, line }, index) => {
      if (index && depth > headings[index - 1].depth + 1)
        report(file, line, 'heading skips a level');
    });
  }

  for (const { text, line } of prose)
    for (const [pattern, message] of PROSE_RULES)
      if (
        pattern.test(text.replace(/`[^`]*`/g, '``')) ||
        (message.startsWith('pin') && pattern.test(text))
      )
        report(file, line, message);

  for (const block of blocks) {
    if (!block.lang) report(file, block.line, 'code block needs a language');
    if (block.lang === 'toml') checkManifest(file, block);
    for (const [, version] of block.code.matchAll(
      /cargo add salvo(?:@(\S+))?(?=\s|$)/g,
    ))
      if (version !== salvo.version)
        report(file, block.line, `use \`cargo add salvo@${salvo.version}\``);
    for (const [, list] of block.code.matchAll(
      /cargo add salvo\S*.*?(?:--features|-F)[ =]"?([\w,-]+)/g,
    ))
      checkFeatures(file, block.line, list.split(','));
  }
}

/** The index page of a section links to every page in its sidebar group. */
function checkContents(locale, section) {
  const root = join('docs', locale, 'guide', section);
  const index = readFileSync(join(repoRoot, root, 'index.md'), 'utf8');
  const meta = JSON.parse(
    readFileSync(join(repoRoot, root, '_meta.json'), 'utf8'),
  );
  for (const entry of meta)
    if (
      typeof entry === 'string' &&
      !index.includes(`(/guide/${section}/${entry})`)
    )
      report(join(root, 'index.md'), 1, `does not link to "${entry}"`);
  for (const page of listPages(locale)) {
    const [, name] = page.match(`^guide/${section}/([^/]+)\\.mdx?$`) ?? [];
    if (name && name !== 'index' && !meta.includes(name))
      report(join(root, '_meta.json'), 1, `does not list "${name}"`);
  }
}

function checkManifest(file, { code, line }) {
  code.split('\n').forEach((text, index) => {
    const dependency = text.match(/^\s*salvo\s*=\s*(.*)$/);
    if (!dependency) return;
    const at = line + index + 1;
    const version = dependency[1].match(/^"([^"]*)"|version\s*=\s*"([^"]*)"/);
    if ((version?.[1] ?? version?.[2]) !== salvo.version)
      report(file, at, `salvo version must be "${salvo.version}"`);
    const list = code
      .split('\n')
      .slice(index)
      .join('\n')
      .match(/^[^\]\n]*features\s*=\s*\[([^\]]*)\]/);
    if (list)
      checkFeatures(
        file,
        at,
        [...list[1].matchAll(/"([^"]+)"/g)].map(([, name]) => name),
      );
  });
}

function checkFeatures(file, line, names) {
  for (const name of names)
    if (!features.has(name)) report(file, line, `unknown feature "${name}"`);
}

function comparePages(source, translation) {
  const { file } = translation;
  const outline = ({ headings }) => headings.map(({ depth }) => depth).join();
  if (outline(source) !== outline(translation))
    report(file, 1, `headings differ from ${source.file}`);
  if (source.blocks.length !== translation.blocks.length) {
    report(
      file,
      1,
      `has ${translation.blocks.length} code blocks, ${source.file} has ${source.blocks.length}`,
    );
    return;
  }
  source.blocks.forEach((block, index) => {
    const other = translation.blocks[index];
    if (block.lang === 'mermaid' || block.lang === 'text') return;
    if (
      block.lang !== other.lang ||
      stripComments(block.code, block.lang) !==
        stripComments(other.code, other.lang)
    )
      report(
        file,
        other.line,
        `code differs from ${source.file}:${block.line} (only comments may)`,
      );
  });
}
