/**
 * Finds comments and literals. `masked` is the code with string contents, char
 * literals and comments replaced by spaces, every other character (and all
 * newlines) staying at its original offset. `comments` lists comment ranges.
 */
export function scanRust(code) {
  const out = code.split('');
  const comments = [];
  const blank = (from, to) => {
    for (let k = from; k < to && k < out.length; k++)
      if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < code.length) {
    const rest = code.slice(i);
    let match;
    if (rest.startsWith('//')) {
      const end = code.indexOf('\n', i);
      const stop = end < 0 ? code.length : end;
      blank(i, stop);
      comments.push([i, stop]);
      i = stop;
    } else if (rest.startsWith('/*')) {
      let depth = 0;
      let j = i;
      do {
        if (code.startsWith('/*', j)) (depth++, (j += 2));
        else if (code.startsWith('*/', j)) (depth--, (j += 2));
        else j++;
      } while (depth > 0 && j < code.length);
      blank(i, j);
      comments.push([i, j]);
      i = j;
    } else if (
      (match = rest.match(/^(?:br|cr|r)(#*)"/)) &&
      !/\w/.test(code[i - 1] ?? '')
    ) {
      const close = code.indexOf(`"${match[1]}`, i + match[0].length);
      const stop = close < 0 ? code.length : close + 1 + match[1].length;
      blank(i + match[0].length, stop - 1 - match[1].length);
      i = stop;
    } else if (code[i] === '"') {
      let j = i + 1;
      while (j < code.length && code[j] !== '"') j += code[j] === '\\' ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
    } else if ((match = rest.match(/^'(?:\\.[^']*|[^\\'])'/u))) {
      blank(i + 1, i + match[0].length - 1);
      i += match[0].length;
    } else {
      i++;
    }
  }
  return { masked: out.join(''), comments };
}

const ITEM =
  /^(?:#!?\[|(?:pub(?:\([^)]*\))?\s+)?(?:(?:use|mod|fn|async\s+fn|unsafe|extern|struct|enum|union|trait|impl|type|static)\b|const\s+(?:fn|async|unsafe|[A-Z_]\w*)\b|macro_rules!)|\w+!\s*[{(])/;

/**
 * Whether a snippet consists of items only (functions, types, `use`, ...). If
 * not, it contains statements and has to be wrapped in a function to compile.
 */
export function isItemLevel(code) {
  const { masked } = scanRust(code);
  let depth = 0;
  let atStart = true;
  for (let i = 0; i < masked.length; i++) {
    const char = masked[i];
    if (/\s/.test(char)) continue;
    if (depth === 0 && atStart && char !== ';') {
      if (!ITEM.test(masked.slice(i))) return false;
      atStart = false;
      if (masked.startsWith('#', i)) {
        i = skipAttribute(masked, i);
        atStart = true;
        continue;
      }
    }
    if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char)) depth--;
    if (depth === 0 && (char === ';' || char === '}')) atStart = true;
  }
  return true;
}

function skipAttribute(masked, from) {
  let depth = 0;
  for (let i = masked.indexOf('[', from); i < masked.length; i++) {
    if (masked[i] === '[') depth++;
    else if (masked[i] === ']' && --depth === 0) return i;
  }
  return masked.length;
}

const HASH_COMMENTS = new Set(['toml', 'bash', 'sh', 'yaml', 'dockerfile']);

/** Code without comments and blank lines, for comparing translated snippets. */
export function stripComments(code, lang) {
  let text = code;
  if (lang === 'rust') {
    for (const [from, to] of scanRust(code).comments.reverse())
      text = text.slice(0, from) + text.slice(to);
  } else if (HASH_COMMENTS.has(lang)) {
    text = text.replace(/(^|\s)#.*$/gm, '$1');
  } else if (['js', 'ts', 'nginx', 'html', 'text', 'json'].includes(lang)) {
    text = text.replace(/(^|\s)\/\/.*$/gm, '$1');
  }
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .join('\n');
}
