import { test } from "node:test";
import assert from "node:assert/strict";
import type { IBuffer, Terminal } from "@xterm/xterm";

const lib = () => import("../app/renderer/src/features/terminal/blocks.ts");

const MARK = "abc123";
const B = (m: string) => `B;owl=${m}`;
const C = (m: string) => `C;owl=${m}`;
const D = (n: number, m: string) => `D;${n};owl=${m}`;

// Just enough of xterm, driven by hand: a row starting with "+" continues the
// one above it, as in links.test.ts. `put` writes rows and leaves the cursor
// where a terminal would leave it, so the marks land where the shell's do.
function fake(cols = 20) {
  const rows: string[] = [];
  const cur = { x: 0, y: 0 };
  const markers: { line: number; isDisposed: boolean; dispose(): void }[] = [];
  const line = (text: string) => {
    const wrapped = text.startsWith("+");
    const chars = (wrapped ? text.slice(1) : text).padEnd(cols, " ");
    return {
      isWrapped: wrapped,
      translateToString: (trim: boolean, x0 = 0, x1?: number) => {
        const s = chars.slice(x0, x1 === undefined ? cols : x1);
        return trim ? s.replace(/\s+$/, "") : s;
      },
    };
  };
  const term = {
    buffer: { active: {
      type: "normal", baseY: 0, viewportY: 0,
      get cursorX() { return cur.x; },
      get cursorY() { return cur.y; },
      getLine: (y: number) => (rows[y] === undefined ? undefined : line(rows[y])),
    } },
    registerMarker() {
      const m = { line: cur.y, isDisposed: false, dispose() { this.isDisposed = true; } };
      markers.push(m);
      return m;
    },
  };
  const send: ((data: string) => void)[] = [];
  return {
    term: term as unknown as Terminal, markers,
    on133: (f: (data: string) => void) => { send.push(f); },
    mark: (data: string) => send.forEach(f => f(data)),
    // Writes whole rows and puts the cursor at the start of the row after.
    put(...text: string[]) { for (const t of text) rows[cur.y++] = t; cur.x = 0; },
    // Writes without ending the row, as a command that prints no newline does.
    putBare(text: string) { rows[cur.y] = text; cur.x = text.length; },
    // The prompt, with the cursor left where typing would start.
    prompt(text: string) { rows[cur.y] = text; cur.x = text.length; },
    // How a command ends: every hook prints the mark from the shell's prompt
    // hook, which runs before the prompt itself is drawn.
    done(code: number, ps = "$ ") { this.mark(D(code, MARK)); this.prompt(ps); },
    // What the shell echoes when the line is entered.
    enter(text: string) { rows[cur.y] = (rows[cur.y] || "") + text; cur.y++; cur.x = 0; },
    alt(on: boolean) { term.buffer.active.type = on ? "alternate" : "normal"; },
  };
}

async function shell(cols?: number) {
  const f = fake(cols);
  const { attach } = await lib();
  const all = attach(f.term, MARK, f.on133);
  return { ...f, blocks: () => all };
}

// ---------------------------------------------------------------- the marks

test("only this shell's own marks are read", async () => {
  const { parse } = await lib();
  assert.deepEqual(parse(B(MARK), MARK), { kind: "B" });
  assert.deepEqual(parse(C(MARK), MARK), { kind: "C" });
  assert.deepEqual(parse(D(7, MARK), MARK), { kind: "D", code: 7 });
  // What a printed file or another shell says is not this shell speaking.
  assert.equal(parse(C("other"), MARK), null);
  assert.equal(parse(D(1, "other"), MARK), null);
  assert.equal(parse("C", MARK), null);
  assert.equal(parse("D;1", MARK), null);
  assert.equal(parse("A;owl=" + MARK, MARK), null);
});

test("a mark cannot smuggle a pattern in as the token", async () => {
  const { parse } = await lib();
  assert.equal(parse("C;owl=.+", MARK), null);
  assert.equal(parse("C;owl=" + MARK + "x", MARK), null);
});

// ---------------------------------------------------------------- the text

test("text runs to the given column, and a wrapped row is put back together", async () => {
  const { rangeText } = await lib();
  const buf = fake(10).term.buffer.active;
  const rows = ["one  ", "two", "+and more", "last"];
  const b = { getLine: (y: number) => (rows[y] === undefined ? undefined : {
    isWrapped: rows[y].startsWith("+"),
    translateToString: (trim: boolean, x0 = 0, x1?: number) => {
      const s = (rows[y].startsWith("+") ? rows[y].slice(1) : rows[y]).padEnd(10, " ")
        .slice(x0, x1 === undefined ? 10 : x1);
      return trim ? s.replace(/\s+$/, "") : s;
    },
  }) } as Pick<IBuffer, "getLine">;
  assert.equal(rangeText(b, { y: 0, x: 0 }, { y: 3, x: undefined }), "one\ntwoand more\nlast");
  // The row the cursor rests on holds nothing of the range.
  assert.equal(rangeText(b, { y: 0, x: 0 }, { y: 1, x: 0 }), "one");
  // Part of a row, which is where output stopped without a newline.
  assert.equal(rangeText(b, { y: 1, x: 0 }, { y: 1, x: 2 }), "tw");
  // From partway along the first row, which is where a prompt ends.
  assert.equal(rangeText(b, { y: 0, x: 2 }, { y: 0, x: undefined }), "e");
  assert.equal(rangeText(b, { y: 9, x: 0 }, { y: 9, x: undefined }), "");
  assert.equal(buf.getLine(0), undefined);
});

// ---------------------------------------------------------------- jumping

test("jumping goes to the nearest command in that direction, and stops at the ends", async () => {
  const { stepRow } = await lib();
  const rows = [2, 9, 40];
  assert.equal(stepRow(rows, 20, -1), 9);
  assert.equal(stepRow(rows, 20, 1), 40);
  assert.equal(stepRow(rows, 9, -1), 2);
  assert.equal(stepRow(rows, 9, 1), 40);
  assert.equal(stepRow(rows, 2, -1), null);
  assert.equal(stepRow(rows, 40, 1), null);
  assert.equal(stepRow([], 0, -1), null);
});

// ---------------------------------------------------------------- blocks

test("a command knows its text, its output and how it ended", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("ls -l");
  f.mark(C(MARK));
  f.put("one.txt", "two.txt");
  f.done(0);

  const b = f.blocks().last()!;
  assert.equal(b.command, "ls -l");
  assert.equal(b.output, "one.txt\ntwo.txt");
  assert.equal(b.code, 0);
  assert.equal(b.running, false);
  // Every row of it, from the prompt to its last line of output.
  assert.equal(f.blocks().at(0)?.command, "ls -l");
  assert.equal(f.blocks().at(2)?.command, "ls -l");
  // The prompt waiting below belongs to no command yet.
  assert.equal(f.blocks().at(3), null);
  assert.deepEqual(f.blocks().rows(), [0]);
});

test("a failure keeps its exit code", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("false");
  f.mark(C(MARK));
  f.mark(D(1, MARK));
  const b = f.blocks().last()!;
  assert.equal(b.command, "false");
  assert.equal(b.output, "");          // it printed nothing
  assert.equal(b.code, 1);
});

test("output that stops without a newline is still all there", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("printf hi");
  f.mark(C(MARK));
  f.putBare("hi");
  f.mark(D(0, MARK));
  assert.equal(f.blocks().last()?.output, "hi");
  // That row is the command's, since its output is what sits on it.
  assert.equal(f.blocks().at(1)?.command, "printf hi");
});

test("a command still running has what it has printed so far", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("npm test");
  f.mark(C(MARK));
  f.put("ok 1", "ok 2");
  const b = f.blocks().last()!;
  assert.equal(b.running, true);
  assert.equal(b.code, undefined);
  assert.equal(b.output, "ok 1\nok 2");
  assert.equal(f.blocks().busy(), true);
  f.done(0);
  assert.equal(f.blocks().busy(), false);
  assert.equal(f.blocks().last()?.running, false);
});

test("an empty line is not a command and closes nothing", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("echo hi");
  f.mark(C(MARK));
  f.put("hi");
  f.done(0);
  f.mark(B(MARK));
  // Enter on an empty line: the shell echoes it and prompts again, with no
  // command in between.
  f.enter("");
  f.done(0);
  f.mark(B(MARK));
  assert.equal(f.blocks().last()?.command, "echo hi");
  assert.deepEqual(f.blocks().rows(), [0]);
});

test("a prompt drawn again replaces the one that was never used", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  // Ctrl+C, or a history search: the prompt is drawn once more, lower down.
  f.enter("");
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("date");
  f.mark(C(MARK));
  f.put("Tue");
  f.done(0);
  const b = f.blocks().last()!;
  assert.equal(b.command, "date");
  assert.deepEqual(f.blocks().rows(), [1]);
  assert.equal(f.blocks().at(0), null);     // the abandoned prompt is nobody's
});

test("a command typed across two rows is one command", async () => {
  const f = await shell(10);
  f.prompt("$ ");
  f.mark(B(MARK));
  // The typed line ran out of width, so the terminal wrapped it.
  f.put("$ echo on", "+e two");
  f.mark(C(MARK));
  f.put("one two");
  f.done(0);
  assert.equal(f.blocks().last()?.command, "echo one two");
});

test("without a B mark a command knows its output but not its text", async () => {
  const f = await shell();            // zsh and PowerShell print no B
  f.put("% ");
  f.mark(C(MARK));
  f.put("hello");
  f.mark(D(0, MARK));
  const b = f.blocks().last()!;
  assert.equal(b.command, null);
  assert.equal(b.output, "hello");
  assert.equal(b.code, 0);
  // The prompt was not marked, so the row above the output is as close as we get.
  assert.deepEqual(f.blocks().rows(), [0]);
});

test("nothing is offered while a full-screen program has the terminal", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("vim");
  f.mark(C(MARK));
  f.alt(true);
  assert.equal(f.blocks().last(), null);
  assert.equal(f.blocks().at(0), null);
  assert.deepEqual(f.blocks().rows(), []);
  f.alt(false);
  assert.equal(f.blocks().last()?.command, "vim");
});

test("a command whose output has scrolled out of the buffer is forgotten", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("ls");
  f.mark(C(MARK));
  f.put("one.txt");
  f.done(0);
  assert.equal(f.blocks().last()?.command, "ls");
  // xterm disposes a marker when its line is trimmed off the top.
  for (const m of f.markers) m.dispose();
  assert.equal(f.blocks().last(), null);
  assert.deepEqual(f.blocks().rows(), []);
});

test("what a file prints cannot become a command", async () => {
  const f = await shell();
  f.prompt("$ ");
  f.mark(B(MARK));
  f.enter("cat fake.txt");
  f.mark(C(MARK));
  f.put("$ rm -rf /");
  f.mark(C("other"));                 // the file's own marks, with no token of ours
  f.mark(D(0, "other"));
  f.done(0);
  const b = f.blocks().last()!;
  assert.equal(b.command, "cat fake.txt");
  assert.equal(b.output, "$ rm -rf /");
  assert.deepEqual(f.blocks().rows(), [0]);
});

test("each command is reported as it is entered, and whether it began with a space", async () => {
  const f = fake();
  const { attach } = await lib();
  const got: [string | null, boolean][] = [];
  attach(f.term, MARK, f.on133, (command, spaced) => got.push([command, spaced]));
  for (const text of ["make", " secret"]) {
    f.prompt("$ "); f.mark(B(MARK)); f.enter(text); f.mark(C(MARK)); f.done(0);
  }
  assert.deepEqual(got, [["make", false], ["secret", true]]);
});

test("the folder comes from the shell, and only for the command it was said about", async () => {
  const f = fake();
  const { attach } = await lib();
  const got: (string | null)[] = [];
  attach(f.term, MARK, f.on133, (_c, _s, dir) => got.push(dir));
  for (const p of [`P;owl=${MARK};/a;b;`, null, "P;owl=other;/x;", `P;owl=${MARK};/cut`]) {
    f.prompt("$ "); f.mark(B(MARK)); f.enter("make"); if (p) f.mark(p); f.mark(C(MARK)); f.done(0);
  }
  assert.deepEqual(got, ["/a;b", null, null, null]);
});

test("a prompt that fills its row does not make the command look spaced", async () => {
  const f = fake(4);
  const { attach } = await lib();
  const got: [string | null, boolean][] = [];
  attach(f.term, MARK, f.on133, (command, spaced) => got.push([command, spaced]));
  for (const text of ["make", " key"]) {
    f.prompt("abc$"); f.mark(B(MARK)); f.enter(""); f.enter(text); f.mark(C(MARK)); f.done(0);
  }
  assert.deepEqual(got, [["make", false], ["key", true]]);
});
