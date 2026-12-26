import { createHash, randomUUID } from 'node:crypto';
import {
  constants,
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { checkTranslation } from './translation-structure.js';

// Seed navigation once for a new language. Existing labels and ordering
// belong to that locale, even if the source later changes.
function seedConfig(input, output, dryRun) {
  if (!dryRun) {
    try {
      copyFileSync(input, output, constants.COPYFILE_EXCL);
      return 'copied';
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const local = readTarget(output);
  if (local === null) return 'missing';
  return local === readFileSync(input, 'utf8') ? 'same' : 'different';
}

function readTarget(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Keep the existing marker so old translations remain incremental after formatting.
const marker =
  /\{\/\* Auto generated, origin file hash:\s*([0-9a-f]{32})\s*\*\/\}\s*$/;

async function translatePage(source, target, language, translate, dryRun) {
  const input = readFileSync(source, 'utf8');
  const digest = createHash('md5').update(input).digest('hex');
  const previous = readTarget(target);
  if (previous !== null) {
    const match = previous.match(marker);
    if (!match) return 'manual';
    if (match[1] === digest) {
      checkTranslation(input, previous.slice(0, match.index));
      return 'unchanged';
    }
  }

  if (dryRun) return 'pending';
  const result = await translate(input, language);
  checkTranslation(input, result);
  const content =
    result +
    (result.endsWith('\n') ? '' : '\n') +
    '{/* Auto generated, origin file hash:' +
    digest +
    ' */}\n';
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, content, { flag: 'wx' });
    if (
      readFileSync(source, 'utf8') !== input ||
      readTarget(target) !== previous
    ) {
      throw new Error('Source or translation changed during translation');
    }
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
  return 'translated';
}

export async function translateFolder(
  source,
  target,
  language,
  translate,
  { dryRun = false } = {},
) {
  const stats = {
    translated: 0,
    unchanged: 0,
    manual: 0,
    copied: 0,
    localizedDifferences: [],
    skipped: 0,
    failed: 0,
    ...(dryRun ? { pending: 0 } : {}),
  };

  async function visit(from, to, copyOnly = false) {
    if (!dryRun) mkdirSync(to, { recursive: true });
    for (const file of readdirSync(from, { withFileTypes: true })) {
      const input = join(from, file.name);
      const output = join(to, file.name);
      try {
        if (file.isDirectory()) {
          await visit(input, output, copyOnly || file.name === 'LLMs');
        } else if (file.isFile()) {
          const markdown = /\.mdx?$/i.test(file.name);
          if (file.name === '_nav.json' || file.name === '_meta.json') {
            const status = seedConfig(input, output, dryRun);
            if (status === 'copied') stats.copied++;
            if (status === 'different') {
              stats.localizedDifferences.push(relative(target, output));
            }
          } else if (markdown && !copyOnly) {
            stats[
              await translatePage(input, output, language, translate, dryRun)
            ]++;
          } else if (
            markdown ||
            /\.(png|jpe?g|gif|svg|webp|avif)$/i.test(file.name)
          ) {
            if (!dryRun) {
              copyFileSync(input, output);
              stats.copied++;
            }
          } else {
            stats.skipped++;
          }
        }
      } catch (error) {
        console.error(input, error);
        stats.failed++;
      }
    }
  }

  await visit(source, target);
  return stats;
}
