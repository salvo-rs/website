import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../..',
);
export const locales = ['en', 'zh-hans'];

const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;

/** Paths of all pages of a locale, relative to `docs/<locale>`, sorted. */
export function listPages(locale) {
  const root = join(repoRoot, 'docs', locale);
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.mdx?$/.test(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .sort();
}

export function loadPage(locale, page) {
  const file = join('docs', locale, page);
  return {
    locale,
    page,
    file,
    ...parsePage(readFileSync(join(repoRoot, file), 'utf8')),
  };
}

/**
 * Splits a page into frontmatter, headings, code blocks and prose. All line
 * numbers are 1-based and refer to the source file.
 */
export function parsePage(source) {
  const lines = source.split(/\r?\n/);
  const frontmatter = {};
  let start = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    for (const line of lines.slice(1, end)) {
      const match = line.match(/^(\w+):\s*(.*)$/);
      if (match)
        frontmatter[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
    start = end + 1;
  }

  const headings = [];
  const blocks = [];
  const prose = [];
  let open;
  for (let i = start; i < lines.length; i++) {
    const fence = lines[i].match(FENCE);
    if (open) {
      const closes =
        fence && fence[2].startsWith(open.marker) && fence[3].trim() === '';
      if (closes) {
        blocks.push({
          lang: open.lang,
          meta: open.meta,
          line: open.line,
          code: open.code.join('\n'),
        });
        open = undefined;
      } else {
        const { indent } = open;
        const text = lines[i];
        open.code.push(
          text.slice(0, indent.length).trim()
            ? text
            : text.slice(indent.length),
        );
      }
      continue;
    }
    if (fence) {
      const [lang = '', ...meta] = fence[3].trim().split(/\s+/);
      open = {
        indent: fence[1],
        marker: fence[2],
        lang,
        meta: meta.join(' '),
        line: i + 1,
        code: [],
      };
      continue;
    }
    const heading = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      headings.push({
        depth: heading[1].length,
        text: heading[2],
        line: i + 1,
      });
    }
    prose.push({ text: lines[i], line: i + 1 });
  }
  if (open) throw new Error(`Unclosed code block at line ${open.line}`);
  return { frontmatter, headings, blocks, prose, lineCount: lines.length };
}
