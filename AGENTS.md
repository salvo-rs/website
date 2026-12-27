# Working on the Salvo documentation

This repository is the source of <https://salvo.rs>. It documents one version of Salvo, the one
named in `salvo.json`, in English (`docs/en`) and Simplified Chinese (`docs/zh-hans`).

## Who reads it

Most readers are AI agents. An agent usually fetches a single page as Markdown
(`https://salvo.rs/guide/concepts/router.md`), copies the code and leaves. It does not see the
sidebar, open tabs or scroll back. People read the same pages in a browser. Both need the same
thing: the answer near the top, code that works as pasted, and no filler.

- A page stands on its own. Repeat the dependency line and the imports instead of referring to
  another page for them.
- State facts plainly: defaults, limits, status codes, what happens on failure, what order things
  run in. Those are what a reader cannot guess.
- Leave out history. Do not mention earlier versions, renamed functions, migrations or "new in".
- Leave out marketing, jokes, comparisons with other frameworks, and general tutorials on things
  that are not Salvo (what CORS is gets one sentence and an MDN link).

## Source of truth

Write from the Salvo source at the tag in `salvo.json`, not from memory. Clone it next to this
repository:

```bash
git clone --branch v2.0.0-rc.3 https://github.com/salvo-rs/salvo ../salvo
```

Read the implementation and its tests (`crates/<name>/src`) for signatures, defaults and behavior,
and `examples/` for working programs. If the source does not support a claim, delete the claim.

## Pages

Pages are plain Markdown (`.md`): no JSX, no imports, no tabs, no HTML. Every page starts like this:

```markdown
---
title: Rate limiter
description: Limit how many requests a client can make in a period, with fixed or sliding windows and per-user quotas.
---

# Rate limiter

One or two sentences: what it does and when to use it.
```

`description` goes into `llms.txt`, where an agent decides from it whether to open the page. Say what
the page lets the reader do, in one sentence (at most 180 characters, 90 in Chinese).

A feature page then follows this order. Skip a section that has nothing to say.

1. **Dependencies** as a `toml` block, if anything beyond the default features is needed. List every
   crate the example uses.
2. **A complete example**: one `rust` block with all imports and `main` that can be pasted into
   `src/main.rs` and run. Follow it with the command to try it and the result, if that is useful.
3. **Tasks** ("Limit by user", "Allow several origins"): one heading per thing a reader wants to do,
   each with a short snippet.
4. **Options** as a table: method, default, effect.
5. **Behavior**: status codes, headers, ordering, limits, security notes, interaction with other
   middleware. Short bullets.
6. **Related**: links to at most four pages, and to the example in the Salvo repository.

Use descriptive headings, since agents jump by heading. Prefer a table for reference data and a short
paragraph for reasoning. Do not wrap prose at a fixed width inside `docs/`.

The order of the sidebar is in `_meta.json`. A new page also needs a line in the `index.md` of its
section, in both languages; `pnpm check:docs` reports pages that are missing there.

### The home page

`index.mdx` is Markdown as well; `theme/home` arranges it. Each `##` section becomes a row with its text
on the left and its code block or list on the right. The animation draws the router of the first program,
so change `HOOPS` and `ROUTES` in `theme/home/HeroScene.tsx` together with it. Blue hoops run before the
handler, green ones after it. The heading of a section states its point, one or two sentences explain it
and the code proves it.

### Links

- Between pages: root-relative without locale or extension, `[Router](/guide/concepts/router)`. The
  locale prefix is added by the build.
- API docs: pinned to the version, `https://docs.rs/salvo/2.0.0-rc.3/salvo/routing/struct.Router.html`.
  Use the `salvo` facade path where one exists and check that the URL exists.
- Examples: `https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/hello`.

### Code

- Every `rust` block is compiled by `pnpm check:rust` against the release on crates.io. `salvo::prelude::*`
  is always in scope for the check, so short snippets do not have to repeat it. A block may contain
  items, or statements, which are wrapped in an async function that has `req`, `depot`, `res` and
  `ctrl`.
- If a short snippet uses something defined elsewhere on the page (a handler, a type, a pool), put a
  stub in `snippets/context/<page>.rs`, for example `snippets/context/concepts/router.rs`. Items must
  be `pub`.
- Files that a block reads while compiling (templates, embedded assets) are in `snippets/assets`. Keep
  them equal to the text on the page.
- Do not use `rust ignore` unless the block is meant not to compile.
- Bind to `127.0.0.1:8698`. Handle errors the way production code would; no `unwrap()` on anything a
  client controls. `unwrap()` and `expect()` are fine during startup.
- Names are ordinary: `User`, `Article`, `list_users`, `show_user`.
- Every dependency block uses `salvo = { version = "2.0.0-rc.3", ... }`. `cargo add salvo` without a
  version installs a different release, so write `cargo add salvo@2.0.0-rc.3`.

### Callouts

`:::tip`, `:::warning` and `:::danger`, with an optional title. Reserve them for things that cause
bugs or security problems. At most two per page.

## Two languages

The English and Chinese versions of a page have the same headings, the same code blocks and the same
facts. Code may differ only in comments. Write the Chinese page as a Chinese developer would explain
it; do not translate sentence by sentence.

Chinese text uses full-width punctuation (，。：；？！（）), a space between Chinese and Latin text or
numbers, and keeps API names and established terms in English (Handler, Router, Depot, Feature). Do not
use 您; use 你 or no pronoun.

## Checks

```bash
pnpm check:docs             # structure, versions, features, both languages in step
pnpm check:rust             # compile every Rust block; add a page name to check only that page
pnpm check:rust testing --test   # also run the tests in the blocks
pnpm build                  # dead links and anchors fail the build
pnpm check                  # everything except the build
```

## Moving to another Salvo release

`pnpm bump 2.0.0-rc.4` rewrites the version in the docs, `salvo.json` and `snippets/`, and refreshes the
feature list. Then run `pnpm check`, read the Salvo changelog and update the pages it affects.
