---
title: Use Salvo with AI
description: Point a coding agent at the right Salvo version with llms.txt, Markdown pages and a ready-made AGENTS.md section.
---

# Use Salvo with AI

These docs are written to be read by coding agents such as Claude Code, Codex, Cursor and Copilot. Every page stands on its own, is available as Markdown, and contains only Rust code that compiles against Salvo 2.0.0-rc.3.

## Tell your agent

Paste this into `AGENTS.md` or `CLAUDE.md` in your project:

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

For a single question, a prompt is enough:

```text
Read https://salvo.rs/guide/cheatsheet.md, then add rate limiting per user to src/main.rs.
```

## Endpoints for agents

| URL | Content |
| --- | --- |
| [`/llms.txt`](https://salvo.rs/llms.txt) | Key facts and an index of all pages with one-line descriptions |
| [`/llms-full.txt`](https://salvo.rs/llms-full.txt) | All pages in one file |
| [`/guide/cheatsheet.md`](https://salvo.rs/guide/cheatsheet.md) | The common API on one page |
| any page + `.md` | That page as Markdown, for example `/guide/concepts/router.md` |
| [`/zh-hans/llms.txt`](https://salvo.rs/zh-hans/llms.txt) | The same index in Chinese |

A request with `Accept: text/markdown` for a normal page URL also returns the Markdown version:

```bash
curl -H "Accept: text/markdown" https://salvo.rs/guide/concepts/router
```

## Which one to load

- **Writing code in a project:** the cheat sheet, plus the page of each feature in use.
- **Looking something up:** `llms.txt`, then one page.
- **Building an index or a RAG store:** `llms-full.txt`. Pages are separated by a frontmatter block with their `url`.

## Generated OpenAPI documents

An application built with the `oapi` feature describes itself to agents too. Serve the document at a fixed path and give the agent that URL; see [OpenAPI](/guide/features/openapi).

## Related

- [Cheat sheet](/guide/cheatsheet)
- [Cargo features](/guide/cargo-features)
- [Example: an MCP server on Salvo](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/mcp)
