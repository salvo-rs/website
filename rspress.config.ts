import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { shareImage, shareUrl } from './utils/share';
import { defineConfig } from '@rspress/core';
import { renderLlmsTxt } from './scripts/lib/llms.mjs';
import salvo from './salvo.json' with { type: 'json' };

const siteOrigin = 'https://salvo.rs';

export default defineConfig({
  plugins: [
    {
      name: 'localized-publication',
      async afterBuild(config, isProd) {
        if (!isProd) return;
        for (const { lang } of config.locales ?? []) {
          const prefix = lang === config.lang ? '' : lang;
          const root = join(config.outDir ?? 'doc_build', prefix);
          const dir = join(root, 'donate');
          const url = shareUrl(prefix ? `/${prefix}/donate` : '/donate');
          await mkdir(dir, { recursive: true });
          await writeFile(
            join(dir, 'index.html'),
            `<!doctype html><meta charset="utf-8"><meta property="og:url" content="${url}"><meta property="og:image" content="${shareImage}"><meta http-equiv="refresh" content="0;url=../donate.html"><a href="../donate.html">Salvo</a>`,
          );
        }
      },
    },
  ],
  root: 'docs',
  route: { cleanUrls: false },
  siteOrigin,
  lang: 'en',
  title: 'Salvo',
  description: `Salvo is a Rust web framework built on Hyper and Tokio. Documentation for ${salvo.version}.`,
  locales: [
    {
      lang: 'en',
      label: 'English',
      title: 'Salvo',
      description: `Salvo is a Rust web framework built on Hyper and Tokio. Documentation for ${salvo.version}.`,
    },
    {
      lang: 'zh-hans',
      label: '简体中文',
      title: 'Salvo',
      description: `Salvo 是基于 Hyper 和 Tokio 的 Rust Web 框架。本文档对应 ${salvo.version}。`,
    },
  ],
  // Rspress ships Chinese UI texts under `zh`; this site uses `zh-hans` in URLs.
  i18nSource: (texts) => ({
    markdownActions: { en: 'Markdown actions', 'zh-hans': 'Markdown 操作' },
    ...Object.fromEntries(
      Object.entries(texts).map(([key, text]) => [
        key,
        { ...text, 'zh-hans': text.zh },
      ]),
    ),
  }),
  icon: '/images/icons/icon.png',
  logo: '/images/icons/icon.png',
  logoText: 'Salvo',
  globalStyles: `${import.meta.dirname}/theme/index.css`,
  head: [
    ['meta', { property: 'og:site_name', content: 'Salvo' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { name: 'twitter:card', content: 'summary' }],
  ],
  llms: { llmsTxt: renderLlmsTxt },
  markdown: {
    link: { checkDeadLinks: true, checkAnchors: true },
  },
  themeConfig: {
    lastUpdated: true,
    enableScrollToTop: true,
    editLink: {
      docRepoBaseUrl: 'https://github.com/salvo-rs/website/tree/main/docs',
    },
    llmsUI: { placement: 'title' },
    socialLinks: [
      {
        icon: 'github',
        mode: 'link',
        content: 'https://github.com/salvo-rs/salvo',
      },
      {
        icon: 'discord',
        mode: 'link',
        content: 'https://discord.gg/G8KfmS6ByH',
      },
      { icon: 'qq', mode: 'link', content: 'https://qm.qq.com/q/IfBy8ezZEk' },
    ],
    footer: {
      message: 'Apache-2.0 licensed. © 2019-present Salvo contributors.',
    },
  },
});
