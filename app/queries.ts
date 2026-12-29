// The SQL of open query tabs, kept so that it is there after a restart. It can
// hold a secret, such as a password in CREATE USER, so it is encrypted just as
// saved passwords are, in a file of its own: typing never rewrites those.
import type { Secrets } from "./secrets.ts";

const MAX = 1024 * 1024;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

export class Queries {
  vault: Secrets;
  constructor(vault: Secrets) { this.vault = vault; }

  // `key` is the tab's. What is kept is for one group, and read for no other.
  async keep(group: string, key: string, text: string): Promise<{ kept: boolean; why: string | null }> {
    const s = this.vault.status();
    if (!s.ok) return { kept: false, why: s.why };
    if (!text) { this.vault.forget(key); return { kept: true, why: null }; }
    if (text.length > MAX) { this.vault.forget(key); return { kept: false, why: "It is too long to be kept." }; }
    const kept = await this.vault.set(key, "sql", group, text);
    return { kept, why: kept ? null : "The system's keyring would not take it." };
  }
  read(group: string, key: string): Promise<string | null> { return this.vault.get(key, "sql", group); }
  drop(key: string): void { this.vault.forget(key); }
  dropGroup(group: string): void { for (const key of this.vault.ids("sql", group)) this.vault.forget(key); }

  // What no tab in the settings has any more. Not when those cannot be read.
  prune(groups: unknown): void {
    if (!Array.isArray(groups)) return;
    const there = new Set(groups.flatMap((g: unknown) => (isObject(g) && Array.isArray(g.tabs) ? g.tabs : []))
      .map((t: unknown) => (isObject(t) && t.kind === "query" ? t.key : null)));
    for (const key of this.vault.ids("sql")) if (!there.has(key)) this.vault.forget(key);
  }
}
