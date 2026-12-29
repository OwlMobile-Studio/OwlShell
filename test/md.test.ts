import test from "node:test";
import assert from "node:assert";

const lib = () => import("../app/renderer/src/features/files/md.ts");

test("only a Markdown name is Markdown", async () => {
  const { isMarkdown } = await lib();
  assert.ok(isMarkdown("docs/README.md") && isMarkdown("A.MARKDOWN"));
  assert.ok(!isMarkdown("md") && !isMarkdown("notes.txt"));
});

test("the usual pieces are rendered", async () => {
  const { renderMarkdown } = await lib();
  const out = renderMarkdown("# Hi *you*\n\n- [x] done\n\n| a |\n|---|\n| b |\n\n```js\nconst a = 1;\n```\n");
  assert.match(out, /<h1 data-slug="hi-you">Hi <em>you<\/em><\/h1>/);
  assert.match(out, /<input checked="" disabled="" type="checkbox">/);
  assert.match(out, /<td>b<\/td>/);
  assert.match(out, /<pre><code><span class="hljs-keyword">const<\/span>/);
});

test("a file cannot put its own HTML in the page", async () => {
  const { renderMarkdown } = await lib();
  const out = renderMarkdown([
    '<img src=x onerror=alert(1)>', '<div onclick="alert(1)" style="position:fixed" id="app">hi</div>',
    '<script>alert(1)</script>', 'a <iframe src="https://e.vil"></iframe> <svg/onload=alert(1)> b',
    '[x](javascript:alert(1)) [y](<JAVASCRIPT:alert(1)>) [z](data:text/html,x) [q](file:///etc/passwd)',
    '<a href="javascript:alert(1)" onclick=x>raw</a>', '![a" onerror="alert(1)](x.png)',
    '[t](a.md "x\\" onclick=\\"y")', '```"><img src=x>\n<img src=x>\n```',
    '<details open ontoggle="alert(1)"><summary>s</summary>', '<b <img src=x onerror=alert(1)>',
    '# <img src=x onerror=alert(1)>', '`<img src=x>` &lt;img src=x&gt;',
  ].join("\n\n"));
  // Every tag that is really in the output, with quoted values blanked.
  for (const [tag] of out.replace(/"[^"]*"/g, '""').matchAll(/<[^>]*>/g)) {
    assert.match(tag, /^<\/?[a-z][a-z\d]*(?: (?:data-src|data-href|data-slug|alt|title|role|tabindex|class)="")*>$/, tag);
    assert.doesNotMatch(tag, /^<\/?(?:script|iframe|svg|style)/);
  }
  assert.doesNotMatch(out, /data-href="(?!a\.md)/);
});

test("plain tags in raw HTML survive, comments do not", async () => {
  const { renderMarkdown } = await lib();
  const out = renderMarkdown('<!-- no -->\n<p align="center"><a href="docs/a.md?x&amp;y">A</a>&nbsp;<kbd>K</kbd></p>\n');
  assert.doesNotMatch(out, /no|align/);
  assert.match(out, /<p><a [^>]*data-href="docs\/a\.md\?x&amp;y"[^>]*>A<\/a>&nbsp;<kbd>K<\/kbd><\/p>/);
});

test("what a link may point at", async () => {
  const { target } = await lib();
  assert.deepEqual(target("https://a.b/c"), { url: "https://a.b/c" });
  assert.deepEqual(target("#two%20words"), { anchor: "two words" });
  assert.deepEqual(target("../a%20b.md#part"), { path: "../a b.md" });
  for (const bad of ["", "/etc/passwd", "//host/share", "\\\\host\\share", "%5C%5Chost/x", "%2F%2Fhost/x",
                     "a\\b", "C:/x", "file:///x", "javascript:x", "%zz", "mailto:a@b.c"]) {
    assert.equal(target(bad), null, bad);
  }
});

test("a path is taken from the folder the file is in", async () => {
  const { beside } = await lib();
  assert.equal(beside("docs/a.md", "../app/./x.png"), "app/x.png");
  assert.equal(beside("a.md", "b.md"), "b.md");
  assert.equal(beside("a.md", "../b.md"), "../b.md");
  assert.equal(beside("/srv/a.md", "b/c.md"), "/srv/b/c.md");
  assert.equal(beside("C:\\w\\a.md", "b/c.md"), "C:\\w\\b\\c.md");
});

test("headings that repeat get names of their own, and front matter is not one", async () => {
  const { renderMarkdown } = await lib();
  const out = renderMarkdown("---\ntitle: x\n---\n## A & B!\n## A & B!\n");
  assert.deepEqual([...out.matchAll(/data-slug="([^"]*)"/g)].map(m => m[1]), ["a--b", "a--b-1"]);
  assert.match(out, /^<pre><code>/);
});
