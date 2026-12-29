import { test } from "node:test";
import assert from "node:assert/strict";
import { parseToml, tomlGet } from "../../app/run/detect/toml.ts";

test('tables, dotted and quoted keys, strings', () => {
  const t = parseToml(`
title = "x" # comment
[project]
name = 'lit\\eral'
"quoted key" = "a\\tb"
[project.scripts]
cli = "pkg.cli:main"
[tool.poetry.dependencies]
python = "^3.12"
a.b.c = 1
`);
  assert.equal(t.title, 'x');
  assert.equal(tomlGet(t, 'project', 'name'), 'lit\\eral');
  assert.equal(tomlGet(t, 'project', 'quoted key'), 'a\tb');
  assert.equal(tomlGet(t, 'project', 'scripts', 'cli'), 'pkg.cli:main');
  assert.equal(tomlGet(t, 'tool', 'poetry', 'dependencies', 'a', 'b', 'c'), 1);
});

test('multi-line arrays, inline tables, arrays of tables, multi-line strings', () => {
  const t = parseToml(`
deps = [
  "fastapi>=0.1",  # web
  "uvicorn",
]
test = {cmd = "pytest -x", env = {A = "1"}}
desc = """
two
lines"""
[[source]]
name = "pypi"
[[source]]
name = "private"
`);
  assert.deepEqual(t.deps, ['fastapi>=0.1', 'uvicorn']);
  assert.deepEqual(t.test, { cmd: 'pytest -x', env: { A: '1' } });
  assert.equal(t.desc, 'two\nlines');
  assert.deepEqual(t.source, [{ name: 'pypi' }, { name: 'private' }]);
});

test('booleans, numbers, dates kept as strings; bad lines skipped', () => {
  const t = parseToml('a = true\nb = 1_000\nwhen = 2024-01-02\n@@@ nonsense\nc = "still here"');
  assert.equal(t.a, true);
  assert.equal(t.b, 1000);
  assert.equal(t.when, '2024-01-02');
  assert.equal(t.c, 'still here');
});
