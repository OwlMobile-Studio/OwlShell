// Syntax colouring for diffs and the file preview.
//
// Highlighting one line at a time is wrong: a block comment, a template
// literal or a multi-line string only makes sense in context, and a line
// taken alone gets coloured as whatever it happens to look like. So each
// side of a hunk is highlighted as one piece and then cut back into lines,
// re-opening whatever spans were still open at each newline.
import hljs from "highlight.js/lib/core";

import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import bash from "highlight.js/lib/languages/bash";
import go from "highlight.js/lib/languages/go";
import rust from "highlight.js/lib/languages/rust";
import java from "highlight.js/lib/languages/java";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import php from "highlight.js/lib/languages/php";
import ruby from "highlight.js/lib/languages/ruby";
import sql from "highlight.js/lib/languages/sql";
import yaml from "highlight.js/lib/languages/yaml";
import markdown from "highlight.js/lib/languages/markdown";
import ini from "highlight.js/lib/languages/ini";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import makefile from "highlight.js/lib/languages/makefile";
import lua from "highlight.js/lib/languages/lua";
import perl from "highlight.js/lib/languages/perl";
import scss from "highlight.js/lib/languages/scss";
import dart from "highlight.js/lib/languages/dart";
import kotlin from "highlight.js/lib/languages/kotlin";
import swift from "highlight.js/lib/languages/swift";
import scala from "highlight.js/lib/languages/scala";
import objectivec from "highlight.js/lib/languages/objectivec";
import groovy from "highlight.js/lib/languages/groovy";
import gradle from "highlight.js/lib/languages/gradle";
import elixir from "highlight.js/lib/languages/elixir";
import erlang from "highlight.js/lib/languages/erlang";
import clojure from "highlight.js/lib/languages/clojure";
import haskell from "highlight.js/lib/languages/haskell";
import elm from "highlight.js/lib/languages/elm";
import ocaml from "highlight.js/lib/languages/ocaml";
import fsharp from "highlight.js/lib/languages/fsharp";
import vbnet from "highlight.js/lib/languages/vbnet";
import powershell from "highlight.js/lib/languages/powershell";
import dos from "highlight.js/lib/languages/dos";
import graphql from "highlight.js/lib/languages/graphql";
import protobuf from "highlight.js/lib/languages/protobuf";
import thrift from "highlight.js/lib/languages/thrift";
import nix from "highlight.js/lib/languages/nix";
import julia from "highlight.js/lib/languages/julia";
import r from "highlight.js/lib/languages/r";
import matlab from "highlight.js/lib/languages/matlab";
import crystal from "highlight.js/lib/languages/crystal";
import nim from "highlight.js/lib/languages/nim";
import vala from "highlight.js/lib/languages/vala";
import haxe from "highlight.js/lib/languages/haxe";
import coffeescript from "highlight.js/lib/languages/coffeescript";
import less from "highlight.js/lib/languages/less";
import stylus from "highlight.js/lib/languages/stylus";
import handlebars from "highlight.js/lib/languages/handlebars";
import twig from "highlight.js/lib/languages/twig";
import latex from "highlight.js/lib/languages/latex";
import nginx from "highlight.js/lib/languages/nginx";
import apache from "highlight.js/lib/languages/apache";
import cmake from "highlight.js/lib/languages/cmake";
import properties from "highlight.js/lib/languages/properties";
import http from "highlight.js/lib/languages/http";
import scheme from "highlight.js/lib/languages/scheme";
import lisp from "highlight.js/lib/languages/lisp";
import verilog from "highlight.js/lib/languages/verilog";
import vhdl from "highlight.js/lib/languages/vhdl";
import glsl from "highlight.js/lib/languages/glsl";
import qml from "highlight.js/lib/languages/qml";
import awk from "highlight.js/lib/languages/awk";
import tcl from "highlight.js/lib/languages/tcl";
import delphi from "highlight.js/lib/languages/delphi";
import fortran from "highlight.js/lib/languages/fortran";
import pgsql from "highlight.js/lib/languages/pgsql";
import shell from "highlight.js/lib/languages/shell";
import gherkin from "highlight.js/lib/languages/gherkin";
import puppet from "highlight.js/lib/languages/puppet";
import ada from "highlight.js/lib/languages/ada";
import actionscript from "highlight.js/lib/languages/actionscript";
import arduino from "highlight.js/lib/languages/arduino";
import applescript from "highlight.js/lib/languages/applescript";
import autohotkey from "highlight.js/lib/languages/autohotkey";
import smalltalk from "highlight.js/lib/languages/smalltalk";
import prolog from "highlight.js/lib/languages/prolog";
import wasm from "highlight.js/lib/languages/wasm";

for (const [name, mod] of Object.entries({
  javascript, typescript, xml, css, scss, json, python, bash, go, rust, java,
  c, cpp, csharp, php, ruby, sql, yaml, markdown, ini, diff, dockerfile,
  makefile, lua, perl,
  dart, kotlin, swift, scala, objectivec, groovy, gradle, elixir, erlang, clojure, haskell, elm, ocaml, fsharp, vbnet, powershell, dos, graphql, protobuf, thrift, nix, julia, r, matlab, crystal, nim, vala, haxe, coffeescript, less, stylus, handlebars, twig, latex, nginx, apache, cmake, properties, http, scheme, lisp, verilog, vhdl, glsl, qml, awk, tcl, delphi, fortran, pgsql, shell, gherkin, puppet, ada, actionscript, arduino, applescript, autohotkey, smalltalk, prolog, wasm,
})) hljs.registerLanguage(name, mod);

// Extension to language. Nothing is guessed from contents: a wrong guess
// colours code as the wrong language, which is worse than no colour at all.
const BY_EXT: Record<string, string> = {
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  ts: "typescript", tsx: "typescript", mts: "typescript",
  vue: "xml", html: "xml", htm: "xml", xml: "xml", svg: "xml",
  css: "css", scss: "scss", sass: "scss",
  json: "json", jsonc: "json",
  py: "python", pyw: "python",
  sh: "bash", bash: "bash", zsh: "bash", fish: "bash",
  go: "go", rs: "rust", java: "java",
  c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp",
  cs: "csharp", php: "php", rb: "ruby", sql: "sql",
  yml: "yaml", yaml: "yaml",
  md: "markdown", markdown: "markdown",
  ini: "ini", toml: "ini", cfg: "ini", conf: "ini",
  diff: "diff", patch: "diff",
  lua: "lua", pl: "perl", pm: "perl",

  dart: "dart",
  kt: "kotlin", kts: "kotlin",
  swift: "swift",
  scala: "scala", sbt: "scala", sc: "scala",
  m: "objectivec", mm: "objectivec",
  groovy: "groovy", gradle: "gradle",
  ex: "elixir", exs: "elixir",
  erl: "erlang", hrl: "erlang",
  clj: "clojure", cljs: "clojure", cljc: "clojure", edn: "clojure",
  hs: "haskell", lhs: "haskell",
  elm: "elm",
  ml: "ocaml", mli: "ocaml",
  fs: "fsharp", fsi: "fsharp", fsx: "fsharp",
  vb: "vbnet",
  ps1: "powershell", psm1: "powershell", psd1: "powershell",
  bat: "dos", cmd: "dos",
  graphql: "graphql", gql: "graphql",
  proto: "protobuf", thrift: "thrift",
  nix: "nix", jl: "julia", r: "r",
  cr: "crystal", nim: "nim", nims: "nim",
  vala: "vala", vapi: "vala", hx: "haxe",
  coffee: "coffeescript",
  less: "less", styl: "stylus",
  hbs: "handlebars", handlebars: "handlebars", twig: "twig",
  tex: "latex", sty: "latex",
  cmake: "cmake", properties: "properties", http: "http",
  scm: "scheme", ss: "scheme", lisp: "lisp", el: "lisp",
  v: "verilog", sv: "verilog", svh: "verilog",
  vhd: "vhdl", vhdl: "vhdl",
  glsl: "glsl", vert: "glsl", frag: "glsl",
  qml: "qml", awk: "awk", tcl: "tcl",
  pas: "delphi", dpr: "delphi",
  f90: "fortran", f95: "fortran",
  pgsql: "pgsql",
  feature: "gherkin", pp: "puppet",
  adb: "ada", ads: "ada", as: "actionscript", ino: "arduino",
  applescript: "applescript", scpt: "applescript",
  ahk: "autohotkey", st: "smalltalk", prolog: "prolog", wat: "wasm",
};
const BY_NAME: Record<string, string> = {
  dockerfile: "dockerfile", makefile: "makefile", gnumakefile: "makefile",
  gemfile: "ruby", rakefile: "ruby", vagrantfile: "ruby", brewfile: "ruby",
  "cmakelists.txt": "cmake",
  // A dotfile with no extension falls back to config below, which is right
  // for .gitconfig and wrong for a shell profile, so those are named.
  ".bashrc": "bash", ".bash_profile": "bash", ".bash_aliases": "bash",
  ".zshrc": "bash", ".zprofile": "bash", ".profile": "bash", ".zshenv": "bash",
};

// What a script says runs it: "#!/usr/bin/env python3".
const BY_PROGRAM: Record<string, string> = {
  sh: "bash", bash: "bash", zsh: "bash", dash: "bash", ksh: "bash", fish: "bash",
  python: "python", node: "javascript", deno: "typescript", bun: "typescript",
  ruby: "ruby", perl: "perl", php: "php", lua: "lua", awk: "awk", gawk: "awk",
  tclsh: "tcl", make: "makefile", pwsh: "powershell", groovy: "groovy",
};
function fromShebang(line?: string): string | null {
  if (!line?.startsWith("#!")) return null;
  const words = line.slice(2, 300).trim().split(/\s+/).map(w => w.split("/").pop()!);
  if (words[0] === "env") words.shift();
  const program = words.find(w => !w.startsWith("-") && !w.includes("=")) || "";
  const name = program.replace(/[\d.]+$/, "");
  return Object.hasOwn(BY_PROGRAM, name) ? BY_PROGRAM[name] : null;
}

// `firstLine` is only looked at when the name says nothing.
export function languageOf(path: string | null | undefined, firstLine?: string): string | null {
  const name = (path || "").split(/[/\\]/).pop()!.toLowerCase();
  if (Object.hasOwn(BY_NAME, name)) return BY_NAME[name];
  if (name.startsWith(".") && !name.slice(1).includes(".")) return "ini";  // .gitconfig and friends
  const ext = name.includes(".") ? name.split(".").pop()! : "";
  return (Object.hasOwn(BY_EXT, ext) && BY_EXT[ext]) || fromShebang(firstLine);
}

// Also what the editor shows while a text is too big to colour on every key.
// Highlighted or escaped text with a mark at the start of each line, which
// files-view.css draws the number of the line from. The mark holds no text, so
// what is copied has no numbers in it, and it takes no room, so lines wrap
// where they did: a line that wraps has one number, at its first row.
export const numberLines = (html: string): string =>
  html.split("\n").map((l, i) => `<i class="ln" data-n="${i + 1}"></i>${l}`).join("\n");
// How many digits the last number has, which is how wide the numbers are.
export const digitsOf = (text: string): number => {
  let n = 1;
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) n++;
  return Math.max(2, String(n).length);
};

export const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Cut highlighted HTML at newlines without leaving a span hanging open, which
// would otherwise bleed one line's colour over everything after it.
function splitLines(html: string): string[] {
  const out: string[] = [];
  const open: string[] = [];
  let cur = "";
  const TOKEN = /<span [^>]*>|<\/span>|\n|[^<\n]+|</g;
  let m: RegExpExecArray | null;
  while ((m = TOKEN.exec(html)) !== null) {
    const tok = m[0];
    if (tok === "\n") {
      out.push(cur + "</span>".repeat(open.length));
      cur = open.join("");
    } else if (tok === "</span>") {
      open.pop(); cur += tok;
    } else if (tok.startsWith("<span")) {
      open.push(tok); cur += tok;
    } else {
      cur += tok;
    }
  }
  out.push(cur + "</span>".repeat(open.length));
  return out;
}

// One side of a hunk: the lines, coloured, in the same order and count.
export function highlightLines(lines: string[], language?: string | null): string[] {
  if (!language || !hljs.getLanguage(language)) return lines.map(escape);
  let html: string;
  try { html = hljs.highlight(lines.join("\n"), { language, ignoreIllegals: true }).value; }
  catch { return lines.map(escape); }
  const split = splitLines(html);
  // Never let a colouring bug change how many lines there are.
  return split.length === lines.length ? split : lines.map(escape);
}
