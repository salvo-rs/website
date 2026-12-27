# Salvo documentation

The source of <https://salvo.rs>, the documentation of the [Salvo](https://github.com/salvo-rs/salvo) web framework, in English and Simplified Chinese. It covers Salvo 2.0.0-rc.3.

[简体中文](README.zh.md)

## Development

You need Node.js 22.18 or later and [pnpm](https://pnpm.io/).

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm build      # writes doc_build/, fails on dead links
```

## Checks

```bash
pnpm check:docs   # both languages have the same structure and code; versions and features are right
pnpm check:rust   # compiles every Rust block against the documented Salvo release (needs Rust)
pnpm test         # tests of the scripts
pnpm exec playwright install --only-shell chromium
pnpm test:site    # checks the built site after pnpm build
```

Add a page name to check only that page: `pnpm check:rust concepts/router`.

## Layout

| Path | Content |
| --- | --- |
| `docs/en`, `docs/zh-hans` | The pages. `_nav.json` and `_meta.json` define navigation and order |
| `docs/public` | Static files, redirects and `robots.txt` |
| `snippets` | Dependencies and shared definitions for compiling the Rust blocks |
| `scripts` | The checks, the `llms.txt` renderer and the version bump |
| `theme` | Colors and the home page |
| `netlify` | Serves Markdown to clients that send `Accept: text/markdown` |
| `salvo.json` | The documented Salvo version, its minimum Rust version and its features |

## Contributing

[AGENTS.md](AGENTS.md) describes how pages are written. It applies to people and coding agents alike. Change both languages in the same pull request.

To document another Salvo release, run `pnpm bump <version>`.
