---
title: 与 AI 配合使用
description: 通过 llms.txt、Markdown 页面和现成的 AGENTS.md 片段，让编程 Agent 使用正确版本的 Salvo。
---

# 与 AI 配合使用

这份文档就是写给 Claude Code、Codex、Cursor、Copilot 这类编程 Agent 看的。每个页面都能单独阅读，都有 Markdown 版本，其中的 Rust 代码全部用 Salvo 2.0.0-rc.3 编译过。

## 告诉你的 Agent

把下面这段放进项目的 `AGENTS.md` 或 `CLAUDE.md`：

```markdown
## Salvo

This project uses the Salvo web framework, version 2.0.0-rc.3 (Rust 1.95 or later).

- Before writing Salvo code, read https://salvo.rs/guide/cheatsheet.md. For anything it does not
  cover, pick a page from https://salvo.rs/llms.txt. Do not rely on memory for method names.
- API reference: https://docs.rs/salvo/2.0.0-rc.3/salvo/
- Add dependencies with an explicit version: `cargo add salvo@2.0.0-rc.3 --features cors`.
  Middleware is behind features, see https://salvo.rs/guide/cargo-features.md.
- Path parameters are written `{id}`, wildcards `{**path}`.
- Middleware is a `#[handler]` attached with `Router::hoop`.
- Handlers return `Result<T, E>` where both types implement `Writer`. Do not `unwrap()` request data.
- Test with `salvo::test::TestClient` and the `test` feature, without opening a port.
- Run `cargo check` after each change and fix errors by reading the signature on docs.rs.
```

只问一个问题时，一句提示词就够了：

```text
先读 https://salvo.rs/zh-hans/guide/cheatsheet.md，然后给 src/main.rs 加上按用户限流。
```

## 面向 Agent 的地址

| 地址 | 内容 |
| --- | --- |
| [`/zh-hans/llms.txt`](https://salvo.rs/zh-hans/llms.txt) | 关键事实，以及带一句话说明的全部页面索引 |
| [`/zh-hans/llms-full.txt`](https://salvo.rs/zh-hans/llms-full.txt) | 合并为一个文件的全部页面 |
| [`/zh-hans/guide/cheatsheet.md`](https://salvo.rs/zh-hans/guide/cheatsheet.md) | 一页看完常用 API |
| 任意页面加 `.md` | 该页面的 Markdown 版本，例如 `/zh-hans/guide/concepts/router.md` |
| [`/llms.txt`](https://salvo.rs/llms.txt) | 英文索引 |

访问普通页面地址时带上 `Accept: text/markdown`，同样会得到 Markdown 版本：

```bash
curl -H "Accept: text/markdown" https://salvo.rs/guide/concepts/router
```

## 该加载哪一个

- **在项目里写代码：** 速查表，加上用到的每个功能的页面。
- **查某个问题：** 先看 `llms.txt`，再打开对应的一页。
- **建立索引或 RAG 知识库：** `llms-full.txt`。页面之间用带 `url` 的 frontmatter 分隔。

## 应用自己的 OpenAPI 文档

启用 `oapi` feature 的应用也能向 Agent 描述自己。把文档放在固定路径，再把地址告诉 Agent 即可，见 [OpenAPI](/guide/features/openapi)。

## 相关内容

- [速查表](/guide/cheatsheet)
- [Cargo Feature](/guide/cargo-features)
- [示例：用 Salvo 实现 MCP 服务器](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/mcp)
