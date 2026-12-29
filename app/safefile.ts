// A JSON file that a crash cannot leave half written, with the version before
// it kept beside it as .bak. See docs/workspace.md.
import fs from "node:fs";
import path from "node:path";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class SafeFile {
  file: string;
  good: string | null = null;    // the text last known to be whole, which .bak is made from

  constructor(file: string) { this.file = file; }

  #read(name: string): object {
    const text = fs.readFileSync(name, "utf8");
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not settings");
    this.good = text;
    return value;
  }

  // What is in it, or in the backup if it cannot be read. Null for neither, and
  // for a file that is not there: somebody removed it, to start again.
  read(): object | null {
    try { return this.#read(this.file); }
    catch (e) {
      if (e instanceof Error && "code" in e && e.code === "ENOENT") return null;
      console.error("could not read settings:", messageOf(e));
    }
    try {
      const value = this.#read(`${this.file}.bak`);
      console.error("settings were read from the backup");
      return value;
    } catch { return null; }
  }

  // `forget` is for when something was removed on purpose: the backup is then
  // of the new text, since the old one still has it.
  write(value: object, forget = false): void {
    const text = JSON.stringify(value, null, 2);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const old = forget ? text : this.good;
    if (old) replace(`${this.file}.bak`, old);
    replace(this.file, text);
    this.good = text;
  }
}

// Written in full beside it first, and on the disk before it takes its place.
// A link is followed, so that one to a file kept elsewhere stays a link.
function replace(file: string, text: string): void {
  let to = file;
  try { to = fs.realpathSync(file); } catch { /* not there yet */ }
  const tmp = `${to}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600, flush: true });
  fs.renameSync(tmp, to);
}
