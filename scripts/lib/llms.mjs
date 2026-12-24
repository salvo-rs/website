import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './pages.mjs';

const { version, msrv } = JSON.parse(
  readFileSync(join(repoRoot, 'salvo.json'), 'utf8'),
);

const INTRO = {
  en: (url) => `# Salvo

> Salvo is a Rust web framework built on Hyper and Tokio. This documentation covers Salvo ${version}, which needs Rust ${msrv} or later.

Start with the [cheat sheet](${url}guide/cheatsheet.md): the whole API on one page. Every link below is a self-contained Markdown page, and every Rust block in it is compiled against ${version}. All pages in one file: ${url}llms-full.txt. 中文版：${url}zh-hans/llms.txt

Facts that are easy to get wrong:

- Install with \`cargo add salvo@${version}\`. \`cargo add salvo\` without a version installs another release. API reference: https://docs.rs/salvo/${version}/salvo/
- Middleware lives behind Cargo features that are off by default, see [Cargo features](${url}guide/cargo-features.md).
- Path parameters are written \`{id}\`, wildcards \`{*path}\` or \`{**path}\`.
- Middleware is an ordinary \`#[handler]\` attached with \`Router::hoop\`.
- Values in \`Depot\` are stored by type with \`insert_typed\` and \`get_typed\`, or by key with \`insert\` and \`get\`.
- Start the server with \`Server::new(TcpListener::new("127.0.0.1:8698").bind().await).serve(router).await\`.`,
  'zh-hans': (url) => `# Salvo

> Salvo 是基于 Hyper 和 Tokio 的 Rust Web 框架。本文档对应 Salvo ${version}，需要 Rust ${msrv} 或更高版本。

建议先读[速查表](${url}guide/cheatsheet.md)，一页看完整套 API。下面每个链接都是可以单独阅读的 Markdown 页面，其中的 Rust 代码都用 ${version} 编译过。合并为一个文件的全部页面：${url}llms-full.txt。English: https://salvo.rs/llms.txt

容易写错的地方：

- 用 \`cargo add salvo@${version}\` 安装。不带版本号的 \`cargo add salvo\` 会装成其他版本。API 参考：https://docs.rs/salvo/${version}/salvo/
- 中间件由 Cargo feature 控制，默认不启用，见 [Cargo features](${url}guide/cargo-features.md)。
- 路径参数写作 \`{id}\`，通配写作 \`{*path}\` 或 \`{**path}\`。
- 中间件就是普通的 \`#[handler]\`，用 \`Router::hoop\` 挂载。
- \`Depot\` 中的值可以按类型存取（\`insert_typed\`、\`get_typed\`），也可以按键存取（\`insert\`、\`get\`）。
- 启动服务器：\`Server::new(TcpListener::new("127.0.0.1:8698").bind().await).serve(router).await\`。`,
};

/**
 * Renders llms.txt: what an agent has to know first, then the page index. The
 * tables of contents of the sections are left out, they would only repeat it.
 */
export function renderLlmsTxt({ lang, siteOrigin, sections }) {
  const home = `${siteOrigin}/${lang === 'en' ? '' : `${lang}/`}`;
  const index = sections.map(
    ({ title, pages }) =>
      `## ${title === 'Others' ? 'Optional' : title}\n\n${pages
        .filter(({ routePath }) => !/\/guide\/\w+\/$/.test(routePath))
        .map(({ title, link, description }) =>
          description
            ? `- [${title}](${link}): ${description}`
            : `- [${title}](${link})`,
        )
        .join('\n')}`,
  );
  return `${[INTRO[lang](home), ...index].join('\n\n')}\n`;
}
