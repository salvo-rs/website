import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { checkTranslation } from './translation-structure.js';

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
          if (copyOnly || !/\.mdx?$/i.test(file.name)) {
            if (!dryRun) {
              copyFileSync(input, output);
              stats.copied++;
            }
          } else {
            stats[
              await translatePage(input, output, language, translate, dryRun)
            ]++;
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
