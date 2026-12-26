import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import locales from './utils/locales.json';
import { defineConfig } from '@rspress/core';
import { shareImage, shareUrl } from './utils/share';

const docRepoBaseUrl = 'https://github.com/salvo-rs/website/tree/main/docs';

export default defineConfig({
  plugins: [
    {
      name: 'localized-publication',
      async afterBuild(config, isProd) {
        if (!isProd) return;
        for (const { lang, title } of locales) {
          const prefix = lang === config.lang ? '' : lang;
          const root = join(config.outDir ?? 'doc_build', prefix);
          // Rspress 2.0.2 uses the global title for every llms.txt. Setting
          // that title would also override localized HTML page titles.
          const index = join(root, 'llms.txt');
          const text = await readFile(index, 'utf8');
          if (!text.startsWith('# '))
            throw new Error(`Missing heading in ${index}`);
          await writeFile(
            index,
            text.replace(/^# .*/u, () => '# ' + title),
          );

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
