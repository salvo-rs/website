import OpenAI from 'openai';
import locales from './locales.json' with { type: 'json' };
import { translateFolder } from './translate-files.js';
import {
  createTranslator,
  translationOptions,
} from './translation-provider.js';

const options = translationOptions(process.argv.slice(2), process.env);
const { name, baseURL, model, dryRun } = options;
console.log({ name, baseURL, model, dryRun });
const translate = createTranslator(options, OpenAI);

for (const { lang, label, source } of locales) {
  if (!source) continue;
  const stats = await translateFolder(
    'docs/' + source,
    'docs/' + lang,
    label,
    translate,
    { dryRun },
  );
  console.log(lang, stats);
  if (stats.failed > 0) process.exitCode = 1;
}
