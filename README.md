# Salvo Website

This is the official documentation project of Salvo, built on [Rspress](https://rspress.dev/).

## Environment Preparation

This project uses [pnpm](https://pnpm.io/) as the package manager and runtime environment. Before you begin, make sure pnpm is installed:

```bash
# Install pnpm
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

## Install dependencies

Use pnpm to install project dependencies:

```bash
pnpm install
```

## Project structure

This project contains the following main directories:

- `docs`: Document source file directory, containing all official Salvo documentation
- `utils`: Utility script directory, various scripts for assisting document generation and maintenance
- `codes`: Sample code in the Salvo library repository, copied directly from the Salvo main repository

## Translating documentation

Preview the destination, model and pending page counts with `pnpm translate --provider deepseek --dry-run`. This reads local files without writing or sending anything. Choose `moonshot`, `deepseek` or `openai` and set the corresponding `MOONSHOT_API_KEY`, `DEEPSEEK_API_KEY` or `OPENAI_API_KEY`. You may omit `--provider` when exactly one key is configured. Removing `--dry-run` sends each pending source page to that service. Review the diff and preview the site before committing.

`utils/locales.json` lists the source language for each generated locale. Existing pages without a trailing source digest are treated as manually maintained. Remove the marker to protect a page from regeneration. A failed translation or an edit during translation makes the command exit unsuccessfully. Run `pnpm test:utils` for offline tests.

Incomplete provider responses and changes to front matter keys, heading levels, code fences, tabs, table rows or reference labels fail the translation before it replaces the current page. A matching source digest also triggers a structural check. If that check fails, repair the saved translation against its source and run `pnpm test:utils` again. Review translated prose separately.

The first run seeds missing `_nav.json` and `_meta.json` files. Edit their labels locally. Subsequent runs preserve those files and list differing paths in `localizedDifferences`, including during preview. Review those paths when the source navigation changes. The tool synchronizes images across locales and copies Markdown from `LLMs/` verbatim. It skips other non-document files.

## Development Guide

Start the development server:

```bash
pnpm run dev
```

Build the production version:

```bash
pnpm run build
```

Preview the production build locally:

```bash
pnpm run preview
```

## Contribution Guide

We welcome every developer interested in Salvo to participate in the improvement and improvement of the documentation. You can contribute in the following ways:

- Submit bug fixes or document updates
- Improve the content and structure of existing documents

Before submitting a contribution, please make sure your changes meet the style and standards of the project.

Thank you for your support of the Salvo project!
