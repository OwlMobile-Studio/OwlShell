<script setup lang="ts">
import { computed, ref, watch, nextTick } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import FolderField from "./FolderField.vue";
import FolderChoice from "../worktrees/FolderChoice.vue";
import PrepareFields from "../worktrees/PrepareFields.vue";
import { sizeWithout } from "../worktrees/folders.ts";
import DatabaseFields from "../database/DatabaseFields.vue";
import { state, ui, persist, colorOf, deleteGroup, nameTaken, fullName,
         canHide, hideGroup, showGroup, databaseOf, forgetAnswer, sayNotKept, losing, forgetEdits, choiceOf, keepChoice } from "../../store.ts";
import { TAB_ICONS, allEmoji, findEmoji, leading, suggested, withEmoji, type Emoji } from "./emoji.ts";
import { COLORS, size } from "../../shared/util.ts";
import { tabCount } from "./workspace.ts";
import { isDatabaseGroup, isShellGroup, kidsOf } from "./groups.ts";
import { blankDatabase, hostField } from "../database/databases.ts";
import { agentRowsOf, isSql } from "../../../../db/rules.ts";
import type { DatabaseForm, WorktreePlan } from "../../../../types/ipc.ts";
import type { Sandbox } from "../../../../types/settings.ts";

// One group is usually one project, so the group is where the folder belongs,
// and sandboxing is a choice you make rather than something inferred from
// whether you happened to fill two fields in.
const name = ref("");
const picking = ref(false);   // whether the emoji are shown
const query = ref("");
const search = ref<HTMLInputElement | null>(null);
const tab = ref(0);           // which of the tabs is on show
const cwd = ref("");
const color = ref<string | null>(null);   // null means "follow the position"
const hide = ref(false);
const helpers = ref(false);   // Claude may use the tabs of other agents
const LINUX = window.owl.platform === "linux";
const on = ref(false);
const image = ref("alpine:latest");
const folder = ref("");
const shell = ref("/bin/sh");
const network = ref(false);
const first = ref<HTMLInputElement | null>(null);
// A folder and a sandbox are for shells.
const forShells = computed(() => !!ui.group && isShellGroup(ui.group));
const forDatabase = computed(() => !!ui.group && isDatabaseGroup(ui.group));
// For its repository, and not only for this group.
const repo = ref<WorktreePlan | null>(null);
const trees = ref(false);
const without = ref<string[]>([]);
const choosing = ref(false);
const copy = ref<string[]>([]);
const runFirst = ref("");
async function readRepo(id: string) {
  repo.value = null; choosing.value = false;
  if (!forShells.value || state.own || ui.group?.sandbox) return;
  const r = await window.owl.worktree.plan(id, "agent").catch(() => null);
  if (ui.group?.id !== id || !r || !("repo" in r)) return;
  const c = choiceOf(r.repo), there = new Set(r.dirs.map(d => d.dir));
  trees.value = c.on; copy.value = c.copy; runFirst.value = c.run; without.value = c.without.filter(d => there.has(d)); repo.value = r;
}
const db = ref<DatabaseForm>(blankDatabase());
const password = ref("");
const error = ref("");
// Not saved and id are main's to say, and are left out of what is sent back.
function formOf(): DatabaseForm {
  const d = databaseOf(ui.group);
  return d ? { engine: d.engine, host: hostField(d), port: d.cluster ? "" : d.port, cluster: d.cluster || "", user: d.user, database: d.database, tls: d.tls, readOnly: d.readOnly, via: d.via || "", authDb: d.authDb || "", agents: d.agents || "", agentRows: agentRowsOf(d.agentRows) } : blankDatabase();
}

watch(() => ui.group, async g => {
  password.value = error.value = "";
  if (!g) return;
  db.value = formOf();
  const sb: Partial<Sandbox> = g.sandbox || {};
  name.value = g.name;
  picking.value = false;
  cwd.value = g.cwd || "";
  color.value = g.color || null;
  hide.value = !!g.hidden;
  helpers.value = !!g.agentTabs;
  on.value = !!g.sandbox;
  image.value = sb.image || "alpine:latest";
  folder.value = sb.folder || g.cwd || "";
  shell.value = sb.shell || "/bin/sh";
  network.value = !!sb.network;
  void readRepo(g.id);
  await nextTick();
  first.value?.focus();
});

// One tab for each of Unicode's groups, with the suggestions ahead of them.
const tabs = computed((): [label: string, list: Emoji[]][] => picking.value ? [["Suggested", suggested()], ...allEmoji()] : []);
const searching = computed(() => !!query.value.trim());
// What the picker lists: one tab, or what the search finds in all of them.
const shown = computed(() => searching.value ? findEmoji(query.value) : tabs.value[tab.value]?.[1] || []);

function openTab(i: number) {
  tab.value = i;
  query.value = "";
}

watch([db, password], () => { error.value = ""; }, { deep: true });

async function togglePicker() {
  picking.value = !picking.value;
  openTab(0);
  await nextTick();
  (picking.value ? search : first).value?.focus();
}

// Enter takes the first one found, and must not save the whole dialog. While
// an input method is composing, Enter belongs to it.
function onEnter(e: KeyboardEvent) {
  if (e.isComposing) return;
  e.preventDefault();
  if (searching.value && shown.value.length) pick(shown.value[0].emoji);
}

function pick(emoji: string | null) {
  name.value = withEmoji(name.value, emoji);
  picking.value = false;
  first.value?.focus();
}

const typeColor = (e: Event) => { color.value = (e.target as HTMLInputElement).value; };

// Destructive and irreversible, so it says how many shells go with it.
function remove() {
  const g = ui.group;
  if (!g) return;
  const n = tabCount(g);
  const inside = kidsOf(state.groups, g).length;
  const what = n
    ? `Delete "${fullName(g)}" and close its ${n} tab${n > 1 ? "s" : ""}?`
    : `Delete "${fullName(g)}"?`;
  const also = forDatabase.value ? "\n\nIts connection and saved password go too. The database itself is not touched." : "";
  const kept = !inside ? "" : inside === 1 ? "\n\nThe sub-group in it is kept, and moves to the top level."
    : `\n\nThe ${inside} sub-groups in it are kept, and move to the top level.`;
  const rows = losing(g.tabs);
  if (!confirm(what + also + kept + (rows && `\n\n${rows}`))) return;
  ui.group = null;
  deleteGroup(g);
}

let saving = false;
async function save() {
  const g = ui.group;
  if (!g || saving) return;
  const dir = cwd.value.trim();
  const called = name.value.trim();
  if (!called) { alert("A group needs a name."); return; }
  const taken = called !== g.name && nameTaken(called, g);
  if (taken) { alert(`There is already a group called "${taken}".`); return; }

  if (forShells.value && state.sandboxAvailable && on.value) {
    const img = image.value.trim();
    const dock = folder.value.trim() || dir;
    if (!img || !dock) { alert("A sandbox needs an image and a folder."); return; }
    g.sandbox = { image: img, folder: dock, shell: shell.value.trim() || "/bin/sh",
                  network: network.value };
  } else {
    delete g.sandbox;
  }

  if (forDatabase.value) {
    // Its tabs hold SQL and tables, which mean nothing to the other kind.
    if (databaseOf(g) && isSql(formOf().engine) !== isSql(db.value.engine) && tabCount(g)) { error.value = "Close the tabs of this group first. They do not fit the other engine."; return; }
    // They are rows of the database it is connected to now, not of another.
    const was = formOf(), rows = losing(g.tabs);
    const moved = !!rows && (["engine", "host", "port", "user", "authDb", "database", "via"] as const).some(k => String(was[k] ?? "").trim() !== String(db.value[k] ?? "").trim());
    if (moved && !confirm(`Connect "${fullName(g)}" to something else?\n\n${rows}`)) return;
    // A name that was only just typed wrong is not kept in the list.
    const first = db.value.database.trim(), only = databaseOf(g)?.databases.join() === was.database && !tabCount(g);
    saving = true;
    const r = await window.owl.databases.save(g.id, JSON.parse(JSON.stringify({ ...db.value, ...(only && first !== was.database ? { databases: [first] } : {}) })), password.value).finally(() => { saving = false; });
    if (r.error !== undefined) { error.value = r.error; return; }
    if (ui.group !== g) return;            // cancelled, or deleted, in the meantime
    if (moved) forgetEdits(g.tabs);
    forgetAnswer(g);
    if (!r.kept) sayNotKept();
  }

  if (repo.value) keepChoice(repo.value.repo, { on: trees.value, without: without.value, copy: copy.value, run: runFirst.value });
  g.name = called;
  if (helpers.value && !g.sandbox) g.agentTabs = true; else delete g.agentTabs;
  if (dir) g.cwd = dir; else delete g.cwd;
  if (color.value) g.color = color.value; else delete g.color;
  persist();
  if (hide.value !== !!g.hidden) (hide.value ? hideGroup : showGroup)(g);
  ui.group = null;
  // Existing tabs keep the shells they were started with; only new ones use
  // this. Changing a running tab underneath it would be a lie.
}
</script>

<template>
  <BaseDialog :keep="forDatabase" id="sandbox" label="Group settings" :open="!!ui.group" @close="ui.group = null">
    <form method="dialog" @submit.prevent="save">
      <div class="dhead"><h2>&ldquo;{{ fullName(ui.group) }}&rdquo; settings</h2></div>
      <div class="dbody">
        <!-- Not one label around both: a click on it would press the button. -->
        <div class="fl">
          <label for="groupname">Name</label>
          <div class="namerow">
            <button type="button" class="plain emojibtn" :aria-expanded="picking" title="Choose an emoji"
                    aria-label="Choose an emoji" @click="togglePicker">{{ leading(name) || "🙂" }}</button>
            <input id="groupname" class="field" ref="first" v-model="name" autocomplete="off" autofocus>
          </div>
        </div>
        <div v-if="picking" class="emojis">
          <div class="emojifind">
            <input class="field" ref="search" v-model="query" placeholder="Search emoji" aria-label="Search emoji"
                   autocomplete="off" spellcheck="false" @keydown.enter="onEnter" @keydown.esc.prevent.stop="togglePicker">
            <button v-if="leading(name)" type="button" class="plain" @click="pick(null)">No emoji</button>
          </div>
          <div class="emojitabs">
            <button v-for="([label], i) in tabs" :key="label" type="button" :title="label" :aria-label="label"
                    :aria-pressed="!searching && tab === i" @click="openTab(i)">{{ TAB_ICONS[label] }}</button>
          </div>
          <!-- Keyed, so that another tab starts from its top. -->
          <div class="emojilist" :key="searching ? 'found' : tab">
            <div class="dim small">{{ searching ? "Found" : tabs[tab][0] }}</div>
            <div class="emojirow">
              <button v-for="e in shown" :key="e.emoji" type="button" :class="{ on: leading(name) === e.emoji }"
                      :title="e.name" :aria-label="e.name" @click="pick(e.emoji)">{{ e.emoji }}</button>
            </div>
            <div v-if="!shown.length" class="dim small">No emoji found.</div>
          </div>
        </div>

        <template v-if="forShells">
        <FolderField id="groupcwd" label="Default folder" v-model="cwd" placeholder="~/Projects/thing" />
        <p class="dim small" style="margin:-6px 0 16px">
          New tabs in this group start here. Leave empty for your home directory.
        </p>
        </template>

        <template v-if="repo && !on">
        <label class="cb" style="margin:0 0 4px">
          <input type="checkbox" v-model="trees"><span>Open agents in their own worktree</span>
        </label>
        <p class="dim small" style="margin:0 0 14px">
          Each gets a copy of this repository on its own branch, of {{ size(sizeWithout(repo.size, repo.dirs, without)) }}{{ without.length ? `, without ${without.join(", ")}` : "" }}.
          For every group in it. <button type="button" class="wtchange" :aria-expanded="choosing" @click="choosing = !choosing">{{ choosing ? "Done" : "Choose folders" }}</button>
        </p>
        <FolderChoice v-if="choosing" v-model="without" :dirs="repo.dirs" />
        <PrepareFields v-if="trees" v-model:copy="copy" v-model:run="runFirst" />
        </template>

        <template v-if="forShells && LINUX && !on">
        <label class="cb" style="margin:0 0 4px">
          <input type="checkbox" v-model="helpers"><span>Claude can use other agents here</span>
        </label>
        <p class="dim small" style="margin:0 0 14px">
          Claude can open tabs of Codex, OpenCode and other Claudes, give them work and get their replies, without asking you.
          Each works with its own permissions and uses its own limits. For Claude tabs opened from now on.
        </p>
        </template>

        <DatabaseFields v-if="forDatabase" v-model="db" v-model:password="password" :group="ui.group?.id" />

        <div class="drow" style="padding-top:0">
          <div class="grow1">
            <div>Colour</div>
            <div class="dim small">Marks the group in the sidebar and its tab strip.</div>
          </div>
          <div class="swatches">
            <button type="button" class="sw auto" :class="{ on: !color }" title="Automatic"
                    aria-label="Automatic colour" @click="color = null" />
            <button v-for="c in COLORS" :key="c" type="button" class="sw"
                    :class="{ on: color === c }" :style="{ background: c }"
                    :aria-label="'Colour ' + c" @click="color = c" />
            <input class="colour" type="color" title="Any other colour"
                   :value="color || colorOf(ui.group)" @input="typeColor">
          </div>
        </div>

        <label class="cb" style="margin:0 0 4px">
          <input type="checkbox" v-model="hide" :disabled="!ui.group?.hidden && !canHide(ui.group)">
          <span>Hide from the sidebar</span>
        </label>
        <p class="dim small" style="margin:0 0 14px">
          Closes nothing now. From the next launch, its tabs open only when you open the group.
        </p>

        <!-- Linux only; the folder above is not. -->
        <div v-if="forShells && state.sandboxAvailable">
          <label class="cb" style="margin:0 0 4px">
            <input type="checkbox" v-model="on"><span>Run tabs in a sandbox</span>
          </label>
          <p class="dim small" style="margin:0 0 14px">
            Tabs in this group run inside a container. Only the folder below is
            reachable &mdash; the rest of your home directory, your SSH keys and
            your cloud credentials are not.
          </p>
          <div :style="{ opacity: on ? 1 : 0.45 }">
            <label class="fl">Image
              <input class="field" v-model="image" :disabled="!on" placeholder="alpine:latest" autocomplete="off">
            </label>
            <FolderField id="sandboxfolder" label="Folder" v-model="folder" :disabled="!on" :start="cwd.trim()" placeholder="/home/you/Projects/thing" />
            <label class="fl">Shell
              <input class="field" v-model="shell" :disabled="!on" placeholder="/bin/sh" autocomplete="off">
            </label>
            <label class="cb">
              <input type="checkbox" v-model="network" :disabled="!on"><span>Allow network access</span>
            </label>
          </div>
        </div>

        <div class="dbend">
          <p v-if="error" class="brerr" role="alert">{{ error }}</p>
          <div class="acts">
            <button class="plain danger" type="button" @click="remove">Delete group</button>
            <button class="plain" type="button" @click="ui.group = null">Cancel</button>
            <button class="solid">Save</button>
          </div>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
