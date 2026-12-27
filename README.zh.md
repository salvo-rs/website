# Salvo 文档

[Salvo](https://github.com/salvo-rs/salvo) Web 框架官方文档 <https://salvo.rs> 的源码，提供英文和简体中文两种语言，对应 Salvo 2.0.0-rc.3。

[English](README.md)

## 开发

需要 Node.js 22.18 或更高版本，以及 [pnpm](https://pnpm.io/)。

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm build      # 输出到 doc_build/，有死链时构建失败
```

## 检查

```bash
pnpm check:docs   # 两种语言的结构和代码一致，版本号和 feature 正确
pnpm check:rust   # 用文档对应的 Salvo 版本编译所有 Rust 代码块（需要 Rust）
pnpm test         # 脚本自身的测试
pnpm exec playwright install --only-shell chromium
pnpm test:site    # 在 pnpm build 后检查生成的站点
```

加上页面名可以只检查一个页面：`pnpm check:rust concepts/router`。

## 目录

| 路径 | 内容 |
| --- | --- |
| `docs/en`、`docs/zh-hans` | 文档页面。`_nav.json` 和 `_meta.json` 决定导航和顺序 |
| `docs/public` | 静态文件、重定向和 `robots.txt` |
| `snippets` | 编译 Rust 代码块所需的依赖和公共定义 |
| `scripts` | 各项检查、`llms.txt` 生成和版本升级 |
| `theme` | 配色和首页 |
| `netlify` | 向发送 `Accept: text/markdown` 的客户端返回 Markdown |
| `salvo.json` | 文档对应的 Salvo 版本、最低 Rust 版本和 feature 列表 |

## 参与贡献

[AGENTS.md](AGENTS.md) 说明了页面的写法，对人和编程 Agent 同样适用。请在同一个 PR 中同时修改两种语言。

要让文档对应新的 Salvo 版本，运行 `pnpm bump <版本号>`。
