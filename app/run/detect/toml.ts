/**
 * Small, forgiving TOML reader: enough for pyproject.toml, Pipfile, Cargo.toml and friends.
 * Supports tables, arrays of tables, dotted/quoted keys, strings (basic, literal, multi-line),
 * arrays (multi-line, nested), inline tables, numbers, booleans and dates (kept as strings).
 * Lines it can't understand are skipped instead of failing the whole file.
 */

export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export interface TomlTable { [key: string]: TomlValue | undefined }

export function parseToml(text: string): TomlTable {
  const root: TomlTable = {};
  let current = root;
  const p = new Parser(text);

  while (!p.eof()) {
    p.skipBlank();
    if (p.eof()) break;
    try {
      if (p.peek() === '[') {
        const isArray = p.startsWith('[[');
        p.pos += isArray ? 2 : 1;
        const keys = p.parseKey();
        p.skipInline();
        p.expect(isArray ? ']]' : ']');
        current = isArray ? appendTable(root, keys) : getTable(root, keys);
      } else {
        const keys = p.parseKey();
        p.skipInline();
        p.expect('=');
        p.skipInline();
        const value = p.parseValue();
        setValue(current, keys, value);
      }
    } catch {
      // Unknown syntax: skip to the next line.
    }
    p.skipLine();
  }
  return root;
}

/** Read a nested value: get(toml, 'tool', 'poetry', 'scripts'). */
export function tomlGet(table: TomlTable | undefined, ...keys: string[]): TomlValue | undefined {
  let v: TomlValue | undefined = table;
  for (const k of keys) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    v = v[k];
  }
  return v;
}

export function isTable(v: unknown): v is TomlTable {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function getTable(root: TomlTable, keys: string[]): TomlTable {
  let t = root;
  for (const k of keys) {
    let next = t[k];
    if (Array.isArray(next)) next = next[next.length - 1]; // [[a]] then [a.b]
    if (!isTable(next)) {
      next = {};
      t[k] = next;
    }
    t = next;
  }
  return t;
}

function appendTable(root: TomlTable, keys: string[]): TomlTable {
  const parent = getTable(root, keys.slice(0, -1));
  const last = keys[keys.length - 1];
  const was = parent[last];
  const arr = Array.isArray(was) ? was : [];
  const table: TomlTable = {};
  arr.push(table);
  parent[last] = arr;
  return table;
}

function setValue(table: TomlTable, keys: string[], value: TomlValue): void {
  getTable(table, keys.slice(0, -1))[keys[keys.length - 1]] = value;
}

class Parser {
  pos = 0;
  s: string;
  constructor(s: string) { this.s = s; }

  eof(): boolean {
    return this.pos >= this.s.length;
  }
  peek(): string {
    return this.s[this.pos];
  }
  startsWith(t: string): boolean {
    return this.s.startsWith(t, this.pos);
  }
  expect(t: string): void {
    if (!this.startsWith(t)) throw new Error(`expected ${t}`);
    this.pos += t.length;
  }

  /** Spaces and tabs only. */
  skipInline() {
    while (this.peek() === ' ' || this.peek() === '\t') this.pos++;
  }
  /** Whitespace, newlines and comments. */
  skipBlank() {
    for (;;) {
      while (!this.eof() && /\s/.test(this.peek())) this.pos++;
      if (this.peek() !== '#') return;
      while (!this.eof() && this.peek() !== '\n') this.pos++;
    }
  }
  /** Rest of the current line (including a trailing comment). */
  skipLine() {
    while (!this.eof() && this.peek() !== '\n') this.pos++;
  }

  parseKey(): string[] {
    const keys: string[] = [];
    for (;;) {
      this.skipInline();
      const ch = this.peek();
      if (ch === '"' || ch === "'") keys.push(this.parseString());
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(this.s.slice(this.pos, this.pos + 200));
        if (!m) throw new Error('bad key');
        keys.push(m[0]);
        this.pos += m[0].length;
      }
      this.skipInline();
      if (this.peek() !== '.') return keys;
      this.pos++;
    }
  }

  parseValue(): TomlValue {
    const ch = this.peek();
    if (ch === '"' || ch === "'") return this.parseString();
    if (ch === '[') return this.parseArray();
    if (ch === '{') return this.parseInlineTable();
    const m = /^[^\s,\]}#]+/.exec(this.s.slice(this.pos, this.pos + 200));
    if (!m) throw new Error('bad value');
    this.pos += m[0].length;
    if (m[0] === 'true') return true;
    if (m[0] === 'false') return false;
    const n = Number(m[0].replace(/_/g, ''));
    return Number.isNaN(n) ? m[0] : n;
  }

  parseString(): string {
    const q = this.peek();
    const triple = this.startsWith(q.repeat(3));
    const delim = triple ? q.repeat(3) : q;
    this.pos += delim.length;
    if (triple && this.peek() === '\n') this.pos++; // newline right after """ is trimmed
    let out = '';
    while (!this.eof() && !this.startsWith(delim)) {
      const c = this.s[this.pos];
      if (!triple && c === '\n') throw new Error('unterminated string');
      if (q === '"' && c === '\\') {
        const e = this.s[this.pos + 1];
        const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', b: '\b', f: '\f' };
        if (e === 'u' || e === 'U') {
          const len = e === 'u' ? 4 : 8;
          out += String.fromCodePoint(parseInt(this.s.slice(this.pos + 2, this.pos + 2 + len), 16));
          this.pos += 2 + len;
        } else if (e === '\n' || e === '\r') {
          // line-ending backslash: skip the newline and following whitespace
          this.pos += 1;
          while (!this.eof() && /\s/.test(this.peek())) this.pos++;
        } else {
          out += map[e] ?? e;
          this.pos += 2;
        }
        continue;
      }
      out += c;
      this.pos++;
    }
    if (this.eof()) throw new Error('unterminated string');
    this.pos += delim.length;
    return out;
  }

  parseArray(): TomlValue[] {
    this.pos++; // [
    const arr: TomlValue[] = [];
    for (;;) {
      this.skipBlank();
      if (this.peek() === ']') {
        this.pos++;
        return arr;
      }
      arr.push(this.parseValue());
      this.skipBlank();
      if (this.peek() === ',') this.pos++;
      else if (this.peek() !== ']') throw new Error('bad array');
    }
  }

  parseInlineTable(): TomlTable {
    this.pos++; // {
    const table: TomlTable = {};
    for (;;) {
      this.skipBlank();
      if (this.peek() === '}') {
        this.pos++;
        return table;
      }
      const keys = this.parseKey();
      this.skipInline();
      this.expect('=');
      this.skipInline();
      setValue(table, keys, this.parseValue());
      this.skipBlank();
      if (this.peek() === ',') this.pos++;
      else if (this.peek() !== '}') throw new Error('bad inline table');
    }
  }
}
