// Compiles the Rust code blocks of the English pages against the Salvo release
// named in salvo.json. check-docs.mjs makes sure the Chinese pages contain the
// same code, so compiling one locale is enough.
//
//   pnpm check:rust                      every page
//   pnpm check:rust router topics/       pages whose path contains an argument
//   pnpm check:rust testing --test       also run the #[test]s in the blocks
//
// Blocks may use anything from `salvo::prelude` and from the optional file
// `snippets/context/<page>.rs`, which holds definitions a page takes for
// granted. Blocks marked `ignore` after the language are skipped.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { listPages, loadPage, repoRoot } from './lib/pages.mjs';
import { isItemLevel } from './lib/rust.mjs';

const args = process.argv.slice(2);
const runTests = args.includes('--test');
const filters = args.filter((arg) => !arg.startsWith('--'));

const slug = (text) => text.replace(/\.mdx?$/, '').replace(/\W+/g, '_');
const pages = listPages('en').filter(
  (page) => !filters.length || filters.some((filter) => page.includes(filter)),
);

const selection = filters.length
  ? createHash('sha256').update(filters.join(' ')).digest('hex').slice(0, 12)
  : 'all';
const crate = join(repoRoot, 'target/snippets', selection);
rmSync(join(crate, 'src'), { recursive: true, force: true });
mkdirSync(join(crate, 'src'), { recursive: true });
// Cargo identifies a crate in the shared target directory by its name, not by
// its path. Without a name of its own, a selection could be reported as fresh
// because another one was compiled just before.
for (const file of ['Cargo.toml', 'Cargo.lock'])
  writeFileSync(
    join(crate, file),
    readFileSync(join(repoRoot, 'snippets', file), 'utf8').replace(
      '"doc-snippets"',
      `"doc-snippets-${selection}"`,
    ),
  );
if (existsSync(join(repoRoot, 'snippets/assets')))
  for (const dir of ['', 'src'])
    cpSync(join(repoRoot, 'snippets/assets'), join(crate, dir), {
      recursive: true,
    });

const PRELUDE = '#[allow(unused_imports)] use salvo::prelude::*;';
const modules = [];
const origins = new Map();
let skipped = 0;

for (const page of pages) {
  const { file, blocks } = loadPage('en', page);
  const rust = blocks.filter(({ lang }) => lang === 'rust');
  if (!rust.length) continue;

  const name = slug(page);
  const context = join(
    'snippets/context',
    page.replace(/^guide\//, '').replace(/\.mdx?$/, '.rs'),
  );
  let imports = PRELUDE;
  if (existsSync(join(repoRoot, context))) {
    const module = `ctx_${name}`;
    writeModule(module, PRELUDE, readFileSync(join(repoRoot, context), 'utf8'));
    origins.set(`src/${module}.rs`, { file: context, line: 0 });
    imports += ` #[allow(unused_imports)] use crate::${module}::*;`;
  }

  rust.forEach((block, index) => {
    if (block.meta.split(' ').includes('ignore')) {
      skipped++;
      return;
    }
    const module = `${name}_${index + 1}`;
    if (isItemLevel(block.code)) {
      writeModule(module, imports, block.code);
    } else {
      writeModule(
        module,
        `${imports} async fn snippet(req: &mut Request, depot: &mut Depot, res: &mut Response, ctrl: &mut FlowCtrl) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {`,
        `${block.code}\n;Ok(()) }`,
      );
    }
    origins.set(`src/${module}.rs`, { file, line: block.line });
  });
}

// The code starts on the second line, so line n of a module is line n - 1 of
// the block.
function writeModule(module, header, code) {
  modules.push(module);
  writeFileSync(join(crate, 'src', `${module}.rs`), `${header}\n${code}\n`);
}

writeFileSync(
  join(crate, 'src/lib.rs'),
  `#![allow(warnings)]\n${modules.map((name) => `mod ${name};`).join('\n')}\n`,
);

const cargo = (...command) =>
  spawnSync('cargo', command, {
    cwd: crate,
    env: {
      ...process.env,
      CARGO_TARGET_DIR: join(repoRoot, 'target/snippets-build'),
    },
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    stdio: ['ignore', 'pipe', 'inherit'],
  });

const { stdout, status } = cargo(
  'check',
  '--lib',
  '--profile=test',
  '--locked',
  '--quiet',
  '--message-format=json',
);

let errors = 0;
for (const line of stdout.split('\n')) {
  if (!line.startsWith('{')) continue;
  const { reason, message } = JSON.parse(line);
  if (reason !== 'compiler-message' || message.level !== 'error') continue;
  const span = message.spans.find(({ is_primary }) => is_primary);
  if (!span) {
    if (!/^aborting due to/.test(message.message)) {
      errors++;
      console.error(message.rendered);
    }
    continue;
  }
  errors++;
  const origin = origins.get(span.file_name);
  const place = origin
    ? `${origin.file}:${origin.line + span.line_start - 1}`
    : `${span.file_name}:${span.line_start}`;
  console.error(`${place}\n${message.rendered}`);
}

if (status !== 0 || errors) {
  console.error(`${errors} error(s) in the documentation code.`);
  process.exit(1);
}
const compiled =
  origins.size - modules.filter((m) => m.startsWith('ctx_')).length;
console.log(
  `Compiled ${compiled} Rust blocks from ${pages.length} pages` +
    (skipped ? `, skipped ${skipped} marked \`ignore\`.` : '.'),
);

if (runTests) {
  const tests = cargo('test', '--lib', '--locked', '--quiet');
  process.stdout.write(tests.stdout);
  process.exit(tests.status ?? 1);
}
