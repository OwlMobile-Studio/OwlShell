<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import Icon from "../../shared/Icon.vue";
import { state, ui, databaseOf, fullName, moreHere, recentServers, openServer, openFiles } from "../../store.ts";
import { address } from "../../shared/util.ts";
import type { KeyAccess, ServerForm, ShownServer } from "../../../../types/ipc.ts";

// The list, or the form for one server. Main checks every field and builds the
// command; what is here is only what you typed.
const q = ref("");
const pick = ref(0);
// A server from the list goes into the form as it is, count and all.
type Draft = ServerForm & { used?: number; saved?: boolean };
const form = ref<Draft | null>(null);          // a copy while editing, null for the list
const error = ref("");
const copying = ref("");         // the name this one is being copied from
const field = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);
const first = ref<HTMLInputElement | null>(null);

const canOpen = computed(() => moreHere(ui.servers?.group));
const hits = computed(() => {
  const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  return recentServers().filter(s => words.every(w => `${s.name} ${address(s)}`.toLowerCase().includes(w)));
});

watch(() => ui.servers, on => {
  if (!on) return;
  q.value = "";
  if (state.servers.length) showList(); else edit(null);
});
watch(q, () => { pick.value = 0; });

async function showList() {
  form.value = null; error.value = ""; pick.value = 0;
  await nextTick();
  field.value?.focus();
}

async function edit(s: Draft | null, from = "") {
  error.value = "";
  copying.value = from;
  form.value = { name: "", host: "", user: state.userName, port: "", auth: "key", keyFile: "",
                 folder: "", jump: "", ...(s ? JSON.parse(JSON.stringify(s)) : {}) };
  await nextTick();
  first.value?.focus();
}

// A copy with the same name as another is a list you cannot read, and the
// second copy of one server is as ordinary as the first.
function copyName(base: string) {
  const taken = new Set(state.servers.map(x => x.name));
  let name = `${base} copy`;
  for (let i = 2; taken.has(name); i++) name = `${base} copy ${i}`;
  return name;
}

// A copy is a new server, not a second name for one: it gets its own id, so
// the password or passphrase saved for the original is not carried over, and
// its count of when it was last used starts at nothing. It opens in the form
// rather than appearing in the list, because the reason to copy a server is
// almost always to change something about it.
const duplicate = (s: Draft | null = form.value) =>
  s && edit({ ...s, id: undefined, used: 0, name: copyName(s.name || "") }, s.name || "");

const secret = computed(() => (form.value?.auth === "key" ? "passphrase" : "password"));
const saved = computed(() => !!form.value?.id && state.servers.some(s =>
  s.id === form.value?.id && s.saved && s.auth === form.value.auth));
const forget = () => form.value?.id && window.owl.servers.forget(form.value.id);

// Whether ssh will take the key as it is: it refuses one that others can use.
// Looked at a little after the path stops changing, never at every key press.
const keyCheck = ref<KeyAccess | null>(null);
const fixing = ref(false);
let checkTimer: ReturnType<typeof setTimeout> | undefined;
watch(() => [form.value?.auth, form.value?.keyFile] as const, ([auth, file]) => {
  clearTimeout(checkTimer);
  keyCheck.value = null;
  if (auth !== "key" || !file?.trim()) return;
  checkTimer = setTimeout(async () => {
    const r = await window.owl.servers.keyAccess(file.trim());
    if (form.value?.keyFile === file) keyCheck.value = r.error === undefined ? r : { state: "unknown", why: r.error };
  }, 400);
});
// main asks first, and changes nothing unless told to.
async function fixKey() {
  const file = form.value?.keyFile?.trim();
  if (!file || fixing.value) return;
  fixing.value = true;
  try {
    const r = await window.owl.servers.fixKey(file);
    if (form.value?.keyFile?.trim() === file) keyCheck.value = r.error === undefined ? r : { state: "unknown", why: r.error };
  } finally { fixing.value = false; }
}

async function browse() {
  const f = form.value;
  const file = await window.owl.servers.chooseKey();
  if (f && file && typeof file === "string") { f.keyFile = file; error.value = ""; }
}

async function save() {
  if (!form.value) return;
  const r = await window.owl.servers.save(JSON.parse(JSON.stringify(form.value)));
  if (r.error !== undefined) { error.value = r.error; return; }
  showList();
}

async function remove(s: ShownServer) {
  const through = state.groups.filter(g => databaseOf(g)?.via === s.id).map(fullName);
  if (!confirm(`Remove "${s.name}" from your servers?\n\nTabs already open on it stay open.` +
    (through.length ? `\n\nThe database of ${through.join(", ")} is reached through it, and cannot be until you choose another way in the group's settings.` : ""))) return;
  await window.owl.servers.remove(s.id);
  showList();
}

const close = () => { ui.servers = null; };

// Files without a shell. The connection for them is its own, made when the
// explorer first asks for a folder, so there is nothing to wait for here.
// It still only reaches a server this computer has met: see docs/ssh.md 7.
function browseFiles(s: ShownServer) {
  const group = ui.servers?.group;
  if (!moreHere(group)) return;
  close();
  openFiles(group, "", { id: s.id, name: s.name, where: address(s) });
}
function go(s: ShownServer) {
  const group = ui.servers?.group;
  if (!moreHere(group)) return;
  close();
  openServer(group, s);
}

async function move(d: number) {
  pick.value = Math.max(0, Math.min(pick.value + d, hits.value.length - 1));
  await nextTick();
  list.value?.children[pick.value]?.scrollIntoView({ block: "nearest" });
}
function onKey(e: KeyboardEvent) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
  if (e.key === "Enter") { e.preventDefault(); if (hits.value[pick.value]) go(hits.value[pick.value]); }
}
</script>

<template>
  <BaseDialog keep id="servers" label="Servers" :open="!!ui.servers" @close="close">
    <template v-if="!form">
      <div class="dhead">
        <h2>Servers</h2>
        <button type="button" class="plain" @click="edit(null)">Add server</button>
        <button type="button" class="icon" style="margin-left:6px" aria-label="Close" title="Close" @click="close">
          <Icon name="x" />
        </button>
      </div>
      <div class="dbody">
        <input class="field" ref="field" v-model="q" @keydown="onKey"
               placeholder="Name, user or host" aria-label="Find a server" autocomplete="off">
        <p v-if="!canOpen" class="dim small">
          Servers open from a group on this computer that is not sandboxed. Choose one first to
          connect to a server or to read its files.
        </p>
        <div class="hits" ref="list">
          <div v-for="(s, i) in hits" :key="s.id" class="srvrow">
            <button type="button" class="srvopen" :class="{ pick: i === pick }" :disabled="!canOpen" @click="go(s)">
              <Icon name="server" class="srvicon" />
              <span class="label">
                <span class="cut" style="display:block">{{ s.name }}</span>
                <span class="cut dim small" style="display:block">{{ address(s) }}</span>
              </span>
            </button>
            <button type="button" class="icon" style="width:auto" :disabled="!canOpen"
                    :title="'Browse files on ' + s.name" :aria-label="'Browse files on ' + s.name"
                    @click="browseFiles(s)"><Icon name="serverfiles" /></button>
            <button type="button" class="icon" style="width:auto" :title="'Edit ' + s.name"
                    :aria-label="'Edit ' + s.name" @click="edit(s)"><Icon name="sliders" /></button>
            <button type="button" class="icon" style="width:auto" :title="'Duplicate ' + s.name"
                    :aria-label="'Duplicate ' + s.name" @click="duplicate(s)"><Icon name="copy" /></button>
            <button type="button" class="icon" style="width:auto" :title="'Remove ' + s.name"
                    :aria-label="'Remove ' + s.name" @click="remove(s)"><Icon name="x" /></button>
          </div>
        </div>
        <p v-if="!hits.length" class="dim">{{ state.servers.length ? "Nothing matches." : "No servers yet." }}</p>
      </div>
    </template>

    <form v-else method="dialog" @submit.prevent="save">
      <div class="dhead">
        <h2>{{ form.id ? "Edit server" : copying ? `Copy of ${copying}` : "Add a server" }}</h2>
      </div>
      <div class="dbody">
        <div class="srvform">
          <label class="fl wide">Name
            <input class="field" ref="first" v-model="form.name" placeholder="Same as the host" autocomplete="off">
          </label>
          <label class="fl">Host
            <input class="field" v-model="form.host" placeholder="server.example.com" autocomplete="off" spellcheck="false">
          </label>
          <label class="fl">Port
            <input class="field" v-model="form.port" placeholder="22" inputmode="numeric" autocomplete="off">
          </label>
          <label class="fl">User
            <input class="field" v-model="form.user" autocomplete="off" spellcheck="false">
          </label>
          <label class="fl">Sign in with
            <select class="field" v-model="form.auth">
              <option value="key">Private key</option>
              <option value="agent">SSH agent</option>
              <option value="password">Password</option>
            </select>
          </label>
          <!-- Not one label around both: a click on it would press the button. -->
          <div v-if="form.auth === 'key'" class="fl wide">
            <label for="srvkey">Private key file</label>
            <div class="srvkey">
              <input id="srvkey" class="field" v-model="form.keyFile" placeholder="~/.ssh/id_ed25519" autocomplete="off" spellcheck="false">
              <button type="button" class="plain" @click="browse">Browse&hellip;</button>
            </div>
          </div>
          <div v-if="form.auth === 'key' && keyCheck && keyCheck.state !== 'ok'" class="srvsaved small wide" :class="{ dim: keyCheck.state !== 'open', srvopen: keyCheck.state === 'open' }">
            <template v-if="keyCheck.state === 'open'">
              <span class="cut">ssh refuses this key while others can use it: {{ keyCheck.who.join(", ") }}.</span>
              <button type="button" class="plain" :disabled="fixing" @click="fixKey">Fix permissions&hellip;</button>
            </template>
            <span v-else-if="keyCheck.state === 'missing'">There is no file there on this device.</span>
            <span v-else class="cut">Who may use the key could not be checked. {{ keyCheck.why }}</span>
          </div>
          <div v-if="form.auth !== 'agent'" class="srvsaved dim small wide">
            <template v-if="saved">
              <span>The {{ secret }} is saved on this device.</span>
              <button type="button" class="plain" @click="forget">Forget {{ secret }}</button>
            </template>
            <span v-else-if="state.canSaveSsh.ok">
              {{ form.auth === "key" ? "If the key has a passphrase, you" : "You" }} type
              {{ form.auth === "key" ? "it" : "the password" }} in the tab the first time. This device then
              remembers it, encrypted.
            </span>
            <span v-else>You type the {{ secret }} in the tab each time. {{ state.canSaveSsh.why }}</span>
          </div>
          <label class="fl">Folder to start in
            <input class="field" v-model="form.folder" placeholder="The server's own" autocomplete="off" spellcheck="false">
          </label>
          <label class="fl">Jump host
            <input class="field" v-model="form.jump" placeholder="None, or user@host" autocomplete="off" spellcheck="false">
          </label>
        </div>
        <p v-if="error" class="brerr" role="alert">{{ error }}</p>
        <div class="acts">
          <button v-if="form.id" class="plain" type="button" style="margin-right:auto"
                  @click="duplicate()">Duplicate</button>
          <button class="plain" type="button" @click="state.servers.length ? showList() : close()">Cancel</button>
          <button class="solid">Save</button>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
