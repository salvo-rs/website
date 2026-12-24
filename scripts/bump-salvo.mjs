// Moves the documentation to another Salvo release:
//
//   pnpm bump 2.0.0-rc.4
//
// Rewrites the version in the pages, the theme, AGENTS.md and the snippet crate,
// and refreshes the MSRV and the feature list in salvo.json from the tag on
// GitHub. Pages still have to be updated by hand for changes in the release.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './lib/pages.mjs';

const next = process.argv[2]?.replace(/^v/, '');
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(next ?? '')) {
  console.error('Usage: pnpm bump <version>, for example pnpm bump 2.0.0-rc.4');
  process.exit(1);
}

const infoFile = join(repoRoot, 'salvo.json');
const { version: current, msrv } = JSON.parse(readFileSync(infoFile, 'utf8'));

async function manifest(path) {
  const url = `https://raw.githubusercontent.com/salvo-rs/salvo/v${next}/${path}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}
const [workspace, facade] = await Promise.all([
  manifest('Cargo.toml'),
  manifest('crates/salvo/Cargo.toml'),
]);
const table = facade.split(/^\[features\]$/m)[1].split(/^\[/m)[0];
const info = {
  version: next,
  msrv: workspace.match(/^rust-version = "([^"]+)"/m)[1],
  features: [...table.matchAll(/^([a-z][\w-]*) =/gm)].map(([, name]) => name),
};
writeFileSync(infoFile, `${JSON.stringify(info, null, 2)}\n`);

const files = [
  'AGENTS.md',
  'README.md',
  'README.zh.md',
  'snippets/Cargo.toml',
  ...readdirSync(join(repoRoot, 'docs'), { recursive: true })
    .filter((file) => /\.(mdx?|json)$/.test(file))
    .map((file) => join('docs', file)),
];
let changed = 0;
for (const file of files) {
  const path = join(repoRoot, file);
  const before = readFileSync(path, 'utf8');
  const after = before.replaceAll(current, next);
  if (after === before) continue;
  writeFileSync(path, after);
  changed++;
}
console.log(`${current} -> ${next}: updated ${changed} files.`);

// Cargo only needs a crate root to resolve the new version.
const crate = join(repoRoot, 'target/snippets/lock');
mkdirSync(join(crate, 'src'), { recursive: true });
for (const file of ['Cargo.toml', 'Cargo.lock'])
  writeFileSync(
    join(crate, file),
    readFileSync(join(repoRoot, 'snippets', file)),
  );
writeFileSync(join(crate, 'src/lib.rs'), '');
execFileSync('cargo', ['update', '--workspace'], {
  cwd: crate,
  stdio: 'inherit',
});
writeFileSync(
  join(repoRoot, 'snippets/Cargo.lock'),
  readFileSync(join(crate, 'Cargo.lock')),
);
if (info.msrv !== msrv)
  console.log(
    `The minimum Rust version changed from ${msrv} to ${info.msrv}. Search for ${msrv} in docs/ and snippets/Cargo.toml.`,
  );
console.log('Next: pnpm check, then update the pages the changelog affects.');
