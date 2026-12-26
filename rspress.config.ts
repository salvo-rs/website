import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import locales from './utils/locales.json';
import { defineConfig } from '@rspress/core';
import { pluginOpenGraph } from 'rsbuild-plugin-open-graph';

const siteUrl = 'https://salvo.rs/';
const docRepoBaseUrl = 'https://github.com/salvo-rs/website/tree/main/docs';

export default defineConfig({
  plugins: [
    {
      name: 'legacy-donation-links',
      async afterBuild(config, isProd) {
        if (!isProd) return;
        for (const { lang } of locales) {
          const prefix = lang === config.lang ? '' : lang;
          const dir = join(config.outDir ?? 'doc_build', prefix, 'donate');
          await mkdir(dir, { recursive: true });
          await writeFile(
            join(dir, 'index.html'),
            '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=../donate.html"><a href="../donate.html">Salvo</a>',
          );
        }
      },
    },
    pluginOpenGraph({
      title: 'Salvo - A perfect web framework written in Rust',
      type: 'website',
      url: siteUrl,
      image: 'https://salvo.rs/images/logo-text.svg',
      description: 'Salvo - A perfect web framework written in Rust',
      // twitter: {
      //   site: '@salvo',
      //   card: 'summary_large_image',
      // },
    }),
  ],
  root: 'docs',
  // title: 'Salvo - A perfect web framework written in Rust',
  lang: 'en',
  // Site level i18n config. Theme text (pagination, outline, search, ...) is
  // configured in i18n.json, keyed by the same `lang` values.
  locales: locales.map(({ lang, label, title }) => ({
    lang,
    label,
    title,
    description: title,
  })),
  icon: '/images/icons/icon.png',
  logo: {
    light: '/images/icons/icon.png',
    dark: '/images/icons/icon.png',
  },
  themeConfig: {
    hideNavbar: 'auto',
    enableContentAnimation: true,
    enableScrollToTop: true,
    editLink: {
      docRepoBaseUrl,
    },
    lastUpdated: true,
    footer: {
      message: 'MIT Licensed | Copyright © 2019-present Salvo Team',
    },
    socialLinks: [
      {
        icon: 'github',
        mode: 'link',
        content: 'https://github.com/salvo-rs/salvo',
      },
      {
        icon: 'qq',
        mode: 'link',
        content: 'https://qm.qq.com/q/IfBy8ezZEk',
      },
      {
        icon: 'discord',
        mode: 'link',
        content: 'https://discord.gg/G8KfmS6ByH',
      },
    ],
  },
  markdown: {
    mermaid: true,
  },
  llms: true,
  // NOTE: `themePlugins` is a Rspress v1 option and is ignored by v2. To keep
  // Google Analytics working, move it to
  // `builderConfig.plugins: [pluginGoogleAnalytics({ id: 'G-X828N63WC8' })]`
  // from 'rsbuild-plugin-google-analytics'.
  themePlugins: {
    ga: {
      id: 'G-X828N63WC8',
    },
  },
});
