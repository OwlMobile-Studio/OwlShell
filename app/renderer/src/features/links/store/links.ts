// The tabs that work for another: what Claude asks of them, and the typing.
// Who may do so is decided in main, app/owltabs/index.ts; the rules are in
// mail.ts. Nothing of this is kept for next time.
import { reactive, watch } from "vue";
import { MAX_HELPERS, Mail, plainText, typedAfter } from "../mail.ts";
import type { World } from "../mail.ts";
import * as Terminals from "../../terminal/terminals.ts";
import { isLocalTab, keyOf } from "../../../shared/util.ts";
import { ui, state, allTabs, groupOf } from "../../../shared/store/state.ts";
import { AGENT_NAMES, needsYou, writeTo } from "../../terminal/store/session.ts";
import { agentName, moreHere, startRun } from "../../terminal/store/runs.ts";
import { persist } from "../../../shared/store/saving.ts";
import type { Agent, AgentKind } from "../../../../../types/settings.ts";
import type { LinkAnswer, LinkAsk } from "../../../../../types/ipc.ts";
import type { ProgramStatus, LocalTab, Tab } from "../../../../../types/state.ts";
import type { MenuItem } from "../../../shared/store/state.ts";

const SETTLE_MS = 250;                    // Enter right after a paste is taken as part of it
const BEGIN_MS = 4000;                    // for a turn to begin, before Enter is pressed once more
const LOOK_MS = 1000;
const TRIES = 6;                          // for a reply that is not in the file yet

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const tabOf = (id: string): LocalTab | null => { const t = allTabs.value.find(x => x.id === id); return isLocalTab(t) ? t : null; };
// The ones whose reply can be found.
const canHelp = (kind: AgentKind | undefined): boolean => kind === "codex" || kind === "claude" || kind === "opencode";

const typed = reactive(new Map<string, number>());            // by the tab's id
const resting = (s: ProgramStatus["state"] | undefined) => s === "idle" || s === "done" || s === "error";

const world: World = {
  // One that has not said anything of itself yet may be asking something, such as
  // whether you trust the folder, and Enter would answer it.
  free: id => { const t = tabOf(id); return !!t && t.up === "running" && resting(t.status?.state) && !typed.get(id) && Terminals.takesPaste(keyOf(t)); },
  name: id => allTabs.value.find(t => t.id === id)?.name ?? null,
  say: async (id, text) => {
    const t = tabOf(id);
    if (!t) return false;
    const begun = watchFor(id);
    writeTo(t, `\x1b[200~${plainText(text)}\x1b[201~`);
    await wait(SETTLE_MS);
    writeTo(t, "\r");
    if (await Promise.race([begun, wait(BEGIN_MS).then(() => false)])) return true;
    if (!resting(tabOf(id)?.status?.state) || typed.get(id)) return tabOf(id)?.status?.state === "working";
    writeTo(t, "\r");
    return Promise.race([begun, wait(BEGIN_MS).then(() => false)]);
  },
  reply: async (id, tag, since) => {
    for (let i = 0; i < TRIES; i++) {
      const t = tabOf(id);
      if (!t) return null;
      const r = await window.owl.links.reply(t.sessionId, tag, since).catch(() => null);
      if (r && "reply" in r && r.reply) return "text" in r.reply ? r.reply.text : "failed" in r.reply ? r.reply : "(The person stopped it before it was done.)";
      if (r && "locked" in r) { await unlocked(); i--; continue; }
      await wait(LOOK_MS);
    }
    return null;
  },
  tell: (id, what) => { const t = tabOf(id); if (t) needsYou(t, what); },
  tag: () => `owl-${[...crypto.getRandomValues(new Uint8Array(12))].map(b => "abcdefghijklmnopqrstuvwxyz234567"[b & 31]).join("")}`,
  now: Date.now,
};
export const mail = reactive(new Mail(world)) as Mail;

const unlocked = () => new Promise<void>(done => {
  if (!state.lock.locked) return done();
  const end = watch(() => state.lock.locked, on => { if (!on) { end(); done(); } });
});
const begins = new Map<string, () => void>();
const watchFor = (id: string) => new Promise<boolean>(done => { begins.set(id, () => done(true)); });

// While something waits it is looked at again: that you cleared what you had
// typed is not said by anybody.
let timer: ReturnType<typeof setTimeout> | undefined;
function kick(): void {
  clearTimeout(timer);
  if (state.lock.locked) return;                       // main takes nothing then. See watchLinks
  tidy();
  void mail.pump();
  if (mail.pending) timer = setTimeout(kick, LOOK_MS);
}
// Those that are gone, were moved to another group, or are not allowed any more.
function tidy(): void {
  for (const b of [...mail.bosses]) if (!tabOf(b.id)) mail.forget(b.id);
  for (const l of [...mail.links]) {
    const t = tabOf(l.helper), boss = tabOf(l.boss), g = t && groupOf(t);
    if (!t) mail.forget(l.helper);
    else if (!boss || !g || g !== groupOf(boss)) mail.part(l.helper, "it was moved to another group");
    else if (g.device !== undefined || !g.agentTabs) mail.part(l.helper, "the person does not allow it in this group any more");
    else if (!t.up) mail.quit(l.helper);
  }
}

// ---- from the terminals ----------------------------------------------------
export function keysCame(t: Tab, data: string): void {
  if (!isLocalTab(t) || !t.run?.agent) return;
  // A key that answers a question is no text, and needs no Enter after it.
  if (t.status?.state === "blocked") { typed.delete(t.id); return; }
  const was = typed.get(t.id) ?? 0, n = typedAfter(was, data);
  if (n) typed.set(t.id, n); else typed.delete(t.id);
  if (was && data === "\r") { mail.spoke(t.id); kick(); }
}
// The agent in a tab said something of itself. True when it is not worth telling
// you: its reply goes to Claude, or Claude goes on by itself.
export function statusCame(t: Tab, was: ProgramStatus["state"] | undefined): boolean {
  const now = isLocalTab(t) ? t.status?.state : undefined;
  if (!now || now === was) return false;
  const l = mail.link(t.id);
  if (now === "working" || now === "blocked") { begins.get(t.id)?.(); begins.delete(t.id); mail.began(t.id); }
  if (now === "working") return false;
  if (now === "blocked") { if (l && isLocalTab(t)) needsYou(t, "needs you"); return false; }
  const ours = !!l?.now?.begun;
  if (was === "working" || was === "blocked") void mail.ended(t.id, now === "error").then(kick);
  kick();
  return (ours && now !== "error") || mail.waitsFor(t.id);
}

// ---- from Claude -------------------------------------------------------------
const says = (t: LocalTab): string => {
  const l = mail.link(t.id), s = t.status?.state;
  return [!t.up ? "has ended" : s === "blocked" ? "waits for the person" : l?.now ? `working on message ${l.now.n}` : s === "working" ? "working on something the person asked" : s ? "free" : "starting",
          ...(l?.queue.length ? [`${l.queue.length} waiting`] : []), ...(l?.paused ? [`paused${l.why ? `: ${l.why}` : " by the person"}`] : [])].join(", ");
};
const offered = (): Agent[] => state.prefs.agents.filter(a => canHelp(a.kind));

async function answer(session: string, what: LinkAsk): Promise<LinkAnswer> {
  const boss = allTabs.value.filter(isLocalTab).find(t => t.sessionId === session), g = boss && groupOf(boss);
  if (!boss || !g || !moreHere(g) || !g.agentTabs) return { error: "Using other agents is not allowed in the group of this tab." };
  const above = mail.link(boss.id);
  if (above) return { error: `You work for ${mail.name(above.boss)}, so others cannot work for you.` };
  tidy();
  const mine = mail.of(boss.id).flatMap(l => tabOf(l.helper) ?? []);
  if (what.what === "tabs") {
    return { text: [mine.length ? "These work for you:" : "No tab works for you yet.", ...mine.map(t => `- ${t.name} (${AGENT_NAMES[t.run!.agent!]}): ${says(t)}`),
                    `You can open: ${offered().map(a => a.name).join(", ") || "none"}. At most ${MAX_HELPERS} can work for you at once.`].join("\n") };
  }
  if (what.what === "open") {
    if (mail.boss(boss.id)?.stopped) return { error: "The person stopped this. Open nothing until they say so." };
    if (mine.length + opening >= MAX_HELPERS) return { error: `${MAX_HELPERS} work for you already, which is as many as can.` };
    const want = what.agent.toLowerCase(), all = offered();
    const a = all.find(x => x.name.toLowerCase() === want) ?? all.find(x => x.kind === want);
    if (!a) return { error: `There is no agent called "${what.agent}". You can open: ${all.map(x => x.name).join(", ") || "none"}.` };
    opening++;
    try {
      const name = agentName(a), last = [boss, ...mine].reduce((n, t) => Math.max(n, g.tabs.indexOf(t)), 0);
      // Where Claude works, which can be a worktree of its own.
      const t = await startRun(g, { key: `agent\n${a.command}\n${Date.now()}`, agent: a.kind, sandbox: null, name, command: a.command,
                                    cwd: boss.run?.cwd ?? null, ...(boss.run?.tree ? { tree: boss.run.tree } : {}) }, last + 1, false, undefined, true);
      if (!isLocalTab(t)) return { error: `${a.name} could not be opened.` };
      const why = mail.join(t.id, boss.id);
      return why ? { error: why } : { text: `Opened. Its tab is called "${t.name}". You can send to it now: the message waits until it is ready.` };
    } finally { opening--; }
  }
  const t = mine.find(x => x.name === what.tab) ?? mine.find(x => x.name.toLowerCase() === what.tab.toLowerCase());
  if (!t) return { error: `No tab called "${what.tab}" works for you. Call tabs to see their names.` };
  if (what.what === "read") {
    const last = mail.link(t.id)?.last;
    return { text: `${t.name}: ${says(t)}.${last ? `\n\nIts reply to message ${last.n}:\n\n${last.text || "(It said nothing, or it could not be read.)"}` : "\n\nIt has not replied to you yet."}` };
  }
  const r = mail.send(boss.id, t.id, what.message);
  if ("error" in r) return r;
  kick();
  return { text: `Message ${r.n} is on its way to ${t.name}${r.ahead ? `, after ${r.ahead} before it` : ""}. Its reply comes to you as a new message: do not wait for it.` };
}
let opening = 0;

export function watchLinks(): void {
  window.owl.links.onAsk((n, session, what) => {
    void answer(session, what).catch((e: unknown): LinkAnswer => ({ error: e instanceof Error ? e.message : "That did not work." }))
      .then(a => window.owl.links.answer(n, a));
  });
  window.owl.links.onBack(session => {
    const t = allTabs.value.filter(isLocalTab).find(x => x.sessionId === session);
    if (!t) return;
    if (!mail.boss(t.id)) mail.bosses.push({ id: t.id, notes: [], rounds: 0, stopped: false });
    mail.note(t.id, "The person is back and OwlShell is not locked any more. What you asked in the meantime was refused, so ask it again.");
    kick();
  });
  watch(() => [state.lock.locked, ...mail.links.flatMap(l => [l.helper, l.boss]).map(id => {
    const t = tabOf(id), g = t && groupOf(t);
    return `${t?.up} ${g && g.device === undefined ? `${g.id} ${g.agentTabs}` : ""}`;
  })].join(), () => kick());
}

// ---- you ---------------------------------------------------------------------
// The ones a tab could work for: Claude in the same group that has the tools.
const bossesFor = (t: LocalTab): LocalTab[] => (groupOf(t)?.tabs ?? []).filter(isLocalTab).filter(b => b.tools && b.up && !mail.whyNot(t.id, b.id));

export function linkItems(t: Tab, x: number, y: number): MenuItem[] {
  const g = groupOf(t);
  if (!isLocalTab(t) || !t.up || !canHelp(t.run?.agent) || !g || g.device !== undefined || !g.agentTabs) return [];
  const l = mail.link(t.id);
  if (l) return [{ label: `Stop working for ${mail.name(l.boss)}`, icon: "link", action: () => unlink(t) }];
  if (mail.of(t.id).length) return [];
  return [{ label: "Let Claude use this tab\u2026", icon: "link", action: () => {
    const all = bossesFor(t);
    if (!all.length) return alert("No Claude tab in this group can use it.\n\nOne that was opened before you allowed this in the group's settings has to be opened again. One tab can use 4 others.");
    ui.menu = { x, y, items: all.map(b => ({ label: b.name, icon: "agent-claude", action: () => link(t, b) })) };
  } }];
}
function link(t: LocalTab, boss: LocalTab): void {
  const why = mail.join(t.id, boss.id), g = groupOf(t);
  if (why || !g) return void (why && alert(why));
  // Beside the one it works for, after those that do so already.
  g.tabs.splice(g.tabs.indexOf(t), 1);
  const last = [boss.id, ...mail.of(boss.id).map(l => l.helper)].reduce((n, id) => Math.max(n, g.tabs.findIndex(x => x.id === id)), 0);
  g.tabs.splice(last + 1, 0, t);
  persist();
}
export function unlink(t: LocalTab): void {
  const l = mail.link(t.id), n = l ? l.queue.length : 0;
  if (n && !confirm(`${mail.name(l!.boss)} has ${n === 1 ? "a message" : `${n} messages`} waiting for ${t.name}. Drop ${n === 1 ? "it" : "them"}?`)) return;
  mail.part(t.id, "the person took it back");
  kick();
}
export function pauseHelper(t: LocalTab, on: boolean): void { mail.pause(t.id, on); kick(); }
// Escape stops the turn of each agent, and leaves it open. OpenCode asks for it
// once more while it works, and takes two at once for one.
export function stopHelpers(boss: LocalTab): void {
  for (const id of mail.stop(boss.id)) {
    const t = tabOf(id), was = t?.status?.state;
    if (!t || resting(was)) continue;
    writeTo(t, "\x1b");
    if (t.run?.agent === "opencode" && was === "working") void wait(SETTLE_MS).then(() => { if (tabOf(id)?.status?.state === "working") writeTo(t, "\x1b"); });
  }
}
// Something waits for it, and it has not gone because of what you typed there.
export const heldBy = (t: Tab): boolean => !!typed.get(t.id) && (!!mail.boss(t.id)?.notes.length || !!mail.link(t.id)?.queue.length);
export const helperOf = (t: Tab): string | null => { const l = mail.link(t.id); return l ? mail.name(l.boss) : null; };
// What closing it would lose, for the question that is asked then.
export function lostWith(t: Tab): string {
  const n = mail.of(t.id).reduce((s, l) => s + l.queue.length, 0);
  return n ? ` The tabs that work for it stay open, but ${n === 1 ? "1 message that waits for them is" : `${n} messages that wait for them are`} dropped.` : "";
}
