import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isItemLevel, scanRust, stripComments } from './rust.mjs';

test('masks literals and comments without moving other code', () => {
  const code = `let a = "}"; // }\nlet b = '{'; /* { */ f(r#"}"#);`;
  const { masked } = scanRust(code);
  assert.equal(masked.length, code.length);
  assert.doesNotMatch(masked, /[{}]/);
  assert.match(masked, /f\(r#" "#\);$/);
});

test('leaves lifetimes alone', () => {
  const code = `fn f<'a>(x: &'a str) -> &'a str { x }`;
  assert.equal(scanRust(code).masked, code);
});

test('recognises item-level snippets', () => {
  for (const code of [
    'use salvo::prelude::*;\n\n#[handler]\nasync fn hello() -> &\'static str { "hi" }',
    '#[derive(Debug)]\npub struct A;\n\nimpl A { fn f(&self) {} }',
    'use a::{b, c};\nuse d::*;\n\nfn f() {}',
    '// note\npub(crate) const MAX: usize = 1;',
    '#[cfg(test)]\nmod tests { use super::*; }',
  ])
    assert.equal(isItemLevel(code), true, code);
});

test('recognises snippets that contain statements', () => {
  for (const code of [
    'let router = Router::new();',
    'use std::time::Duration;\n\nlet d = Duration::from_secs(1);',
    'Router::with_path("a").get(hello)',
    'fn f() {}\nf();',
  ])
    assert.equal(isItemLevel(code), false, code);
});

test('ignores comments but not strings when comparing', () => {
  assert.equal(
    stripComments('// hi\nlet a = "// b"; // c', 'rust'),
    'let a = "// b";',
  );
  assert.equal(stripComments('# 注释\na = 1 # x', 'toml'), 'a = 1');
});
