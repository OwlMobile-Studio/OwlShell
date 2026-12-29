import test from "node:test";
import assert from "node:assert";

const lib = () => import("../app/renderer/src/shared/hl.ts");

test("the name decides the language, then the #! line", async () => {
  const { languageOf } = await lib();
  assert.equal(languageOf("src/main.go"), "go");
  assert.equal(languageOf("Dockerfile"), "dockerfile");
  assert.equal(languageOf("run", "#!/usr/bin/env python3"), "python");
  assert.equal(languageOf("run", "#!/bin/bash -e"), "bash");
  assert.equal(languageOf("run", "#!/usr/bin/env -S node --test"), "javascript");
  assert.equal(languageOf("a.go", "#!/bin/sh"), "go");
});

test("what is not known to be code is left alone", async () => {
  const { languageOf } = await lib();
  for (const [name, line] of [["notes.txt", "import x"], ["out.log", ""], ["LICENSE", undefined],
                              ["constructor", "#!constructor"], ["a.constructor", "#!"]]) {
    assert.equal(languageOf(name, line), null, name);
  }
});

test("a file cannot put its own HTML in the page, and keeps its lines", async () => {
  const { highlightLines } = await lib();
  const src = ["/* <img src=x onerror=alert(1)>", "still a comment */", 'const a = "<script>";', ""];
  for (const language of ["javascript", "xml", "markdown", null]) {
    const out = highlightLines(src, language);
    assert.equal(out.length, src.length);
    assert.doesNotMatch(out.join("\n"), /<(?!\/?span\b)/);
  }
});

test("each line has one mark for its number, and the text stays as it was", async () => {
  const { digitsOf, highlightLines, numberLines } = await import("../app/renderer/src/shared/hl.ts");
  const html = highlightLines(["/* one", "two */", "", "let a = 1 < 2;"], "javascript").join("\n");
  const out = numberLines(html);
  assert.deepEqual([...out.matchAll(/data-n="(\d+)"/g)].map(m => m[1]), ["1", "2", "3", "4"]);
  assert.equal(out.replace(/<i class="ln" data-n="\d+"><\/i>/g, ""), html);
  assert.deepEqual([digitsOf(""), digitsOf("\n".repeat(98)), digitsOf("\n".repeat(99))], [2, 2, 3]);
});
