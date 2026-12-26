import OpenAI from 'openai';
import locales from './locales.json' with { type: 'json' };
import { translateFolder } from './translate-files.js';
import { completedText } from './translation-structure.js';

let config;
if (process.env.MOONSHOT_API_KEY) {
  console.log('使用 Moonshot API Key 进行翻译');
  config = {
    apiKey: process.env.MOONSHOT_API_KEY,
    baseURL: 'https://api.moonshot.cn/v1',
    model: 'kimi-k2-turbo-preview',
  };
} else if (process.env.DEEPSEEK_API_KEY) {
  console.log('使用 DeepSeek API Key 进行翻译');
  config = {
    apiKey: process.env.DEEPSEEK_API_KEY,
    baseURL: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  };
} else if (process.env.OPENAI_API_KEY) {
  console.log('使用 OpenAI API Key 进行翻译');
  config = {
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: 'https://api.openai.com/v1',
    model: 'gpt-3.5-turbo',
  };
}
if (!config)
  throw new Error('Set MOONSHOT_API_KEY, DEEPSEEK_API_KEY or OPENAI_API_KEY');
const client = new OpenAI(config);

async function translate(text, targetLanguage) {
  console.log(`开始翻译到 ${targetLanguage}...`);

  const stream = client.chat.completions
    .stream({
      model: config.model,
      messages: [
        {
          role: 'system',
          content:
            '只翻译文档中的自然语言。保留 YAML 键、布尔值、路径、代码块、MDX 标签、链接引用、表格行和标题层级。完整翻译到文末，不要添加说明或外层代码块。',
        },
        {
          role: 'user',
          content: `我在做Salvo框架技术多语言文档,请你信达雅的翻译,Translate the following text to ${targetLanguage}: ${text}`,
        },
      ],
    })
    .on('content', (contentChunk) => {
      process.stdout.write(contentChunk);
    });

  const translatedContent = completedText(await stream.finalChatCompletion());
  console.log('\n翻译完成!');

  return translatedContent;
}

for (const { lang, label, source } of locales) {
  if (!source) continue;
  const stats = await translateFolder(
    'docs/' + source,
    'docs/' + lang,
    label,
    translate,
  );
  console.log(lang, stats);
  if (stats.failed > 0) process.exitCode = 1;
}
