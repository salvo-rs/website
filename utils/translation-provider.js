import { parseArgs } from 'node:util';
import { completedText } from './translation-structure.js';

const providers = {
  moonshot: {
    key: 'MOONSHOT_API_KEY',
    baseURL: 'https://api.moonshot.cn/v1',
    model: 'kimi-k2-turbo-preview',
  },
  deepseek: {
    key: 'DEEPSEEK_API_KEY',
    baseURL: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  openai: {
    key: 'OPENAI_API_KEY',
    baseURL: 'https://api.openai.com/v1',
    model: 'gpt-3.5-turbo',
  },
};

export function translationOptions(args, env) {
  const { values } = parseArgs({
    args,
    options: {
      provider: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  const available = Object.keys(providers).filter((name) =>
    env[providers[name].key]?.trim(),
  );
  const name =
    values.provider ?? (available.length === 1 ? available[0] : undefined);
  if (!name || !Object.hasOwn(providers, name)) {
    throw new Error('Choose one --provider: moonshot, deepseek or openai');
  }
  const { key, baseURL, model } = providers[name];
  const dryRun = values['dry-run'];
  const apiKey = env[key]?.trim();
  if (!dryRun && !apiKey) throw new Error('Set ' + key);
  return { name, baseURL, model, apiKey, dryRun };
}

export function createTranslator(
  { name, baseURL, model, apiKey, dryRun },
  Client,
) {
  if (dryRun) return;
  const client = new Client({ baseURL, apiKey, logLevel: 'off' });
  return async (text, language) => {
    let completion;
    try {
      const stream = client.chat.completions.stream({
        model,
        messages: [
          {
            role: 'system',
            content:
              '只翻译文档中的自然语言。保留 YAML 键、布尔值、路径、代码块、MDX 标签、链接引用、表格行和标题层级。完整翻译到文末，不要添加说明或外层代码块。',
          },
          {
            role: 'user',
            content: `Translate this Salvo document to ${language}: ${text}`,
          },
        ],
      });
      completion = await stream.finalChatCompletion();
    } catch {
      // Some SDK errors contain the request or a partial completion.
      throw new Error(`${name} translation request failed`);
    }
    return completedText(completion);
  };
}
