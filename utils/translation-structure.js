import { isDeepStrictEqual } from 'node:util';

// Compare the structural elements used by the guides. Ignore translated prose
// and comments inside examples, including Rust's hidden "# use ..." lines.
function structure(text) {
  const lines = text.trimEnd().split(/\r?\n/);
  const tokens = [];
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end < 0) throw new Error('Unclosed front matter');
    for (const line of lines.splice(0, end + 1)) {
      const field = line.match(/^\s*(?:- )?([\w-]+):\s*(.*)$/);
      if (!field) continue;
      const [, key, value] = field;
      const fixed = ['overview', 'pageType', 'link', 'theme'].includes(key);
      tokens.push(['field', key, fixed ? value : Boolean(value)]);
    }
  }

  let fence;
  for (const line of lines) {
    const trimmed = line.trim();
    if (fence) {
      if (fence.test(trimmed)) fence = undefined;
      continue;
    }
    const start = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (start) {
      const [, delimiter, info] = start;
      fence = new RegExp('^' + delimiter[0] + '{' + delimiter.length + ',}$');
      tokens.push(['code', info.trim()]);
      continue;
    }
    const heading = trimmed.match(/^(#{1,6})\s+\S/);
    if (heading) tokens.push(heading[1]);
    if (trimmed.startsWith('import ')) tokens.push(trimmed);
    const tab = trimmed.match(/^<\/?Tabs?\b[^>]*>/);
    if (tab) tokens.push(tab[0]);
    const ref = trimmed.match(/^\[([^\]]+)\]:\s+\S/);
    if (ref) tokens.push(['reference', ref[1]]);
    if (trimmed.startsWith('|')) {
      if (!trimmed.endsWith('|')) throw new Error('Incomplete table row');
      tokens.push('row');
    }
  }
  if (fence) throw new Error('Unclosed code block');
  return tokens;
}

export function checkTranslation(source, translation) {
  if (!translation.trim()) throw new Error('Empty translation');
  if (translation.includes('Auto generated, origin file hash:')) {
    throw new Error('Unexpected translation marker');
  }
  if (!isDeepStrictEqual(structure(source), structure(translation))) {
    throw new Error('Translated Markdown structure differs from the source');
  }
}

export function completedText(completion) {
  const choice = completion.choices[0];
  if (choice?.finish_reason !== 'stop') {
    throw new Error('Incomplete translation: ' + choice?.finish_reason);
  }
  return choice.message.content ?? '';
}
