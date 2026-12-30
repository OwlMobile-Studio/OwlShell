<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { state } from "../../store.ts";
import { SIZES, isSql } from "../../../../db/rules.ts";
import { ENGINES, allHere, engineOf, reachBy, untested } from "./databases.ts";
import { readAddress } from "../mongodb/mongoaddress.ts";
import type { DatabaseForm } from "../../../../types/ipc.ts";

// The fields of a connection, for a new Database group and for the settings of
// one. Main checks them; what is here is only what you typed.
const form = defineModel<DatabaseForm>({ required: true });
const password = defineModel<string>("password", { required: true });
const props = defineProps<{ group?: string }>();      // the id of one there is already

const here = computed(() => allHere(form.value));
const cluster = computed(() => (form.value.engine === "mongodb" ? form.value.cluster || "" : ""));
const WAYS = [["", "One server"], ["set", "Replica set or cluster"], ["srv", "mongodb+srv"]] as const;
// SSH leads to one server only.
function reach(by: "" | "set" | "srv") { Object.assign(form.value, reachBy(form.value, by), by ? { via: "" } : {}); }
// What it is called below, before it is saved.
const named = computed(() => (cluster.value ? "the cluster" : form.value.host || "the database"));
// Where nobody is in between, or SSH is around it.
const guarded = computed(() => here.value || !!form.value.via);
// Encryption goes on by itself for a host elsewhere, and off again if that was
// only on the way to typing one here. What you chose yourself stays.
let picked = false, turnedOn = false;
watch([form, guarded], ([f, safe], [was]) => {
  if (f !== was) { picked = turnedOn = false; return; }      // another connection
  if (picked) return;
  if (!safe && f.tls === "off") { f.tls = "verify"; turnedOn = true; }
  else if (safe && turnedOn) { f.tls = "off"; turnedOn = false; }
});

// An address fills in the rest. It goes from the field at once, as a password can be in it.
const address = ref(""), pasted = ref<{ bad: boolean; text: string } | null>(null);
watch(form, (f, was) => { if (f !== was) { address.value = ""; pasted.value = null; } });
function fill() {
  const text = address.value.trim();
  if (!text) return;
  const a = readAddress(text);
  if ("error" in a) { pasted.value = { bad: true, text: a.error }; return; }
  address.value = "";
  if (a.fields.tls) picked = true;
  Object.assign(form.value, a.fields, a.fields.cluster ? { via: "" } : {});
  password.value = a.password;
  pasted.value = { bad: false, text: a.left.length ? `Filled in. Not used: ${a.left.join(", ")}.` : "Filled in." };
}
const through = computed(() => state.servers.find(s => s.id === form.value.via) || null);

const saved = computed(() => state.databases.some(d => d.id === props.group && d.saved));
const cert = computed(() => state.databases.find(d => d.id === props.group)?.cert || null);
const forgetCert = () => props.group && window.owl.databases.forgetCert(props.group);

// With what is typed here, saved or not. It leaves nothing open.
const testing = ref(false);
const said = ref<{ ok: boolean; text: string; detail?: string } | null>(null);
let turn = 0;
watch([form, password], () => { turn++; testing.value = false; said.value = null; }, { deep: true });
async function test() {
  const mine = ++turn;
  testing.value = true;
  said.value = null;
  const r = await window.owl.databases.test(JSON.parse(JSON.stringify(form.value)), password.value, props.group);
  if (mine !== turn) return;             // about something typed over since
  testing.value = false;
  if ("locked" in r) return;
  const newer = r.ok && r.product && r.version ? untested(r.product, r.version) : null;
  said.value = r.ok ? { ok: true, text: `Connected to ${r.product} ${r.version}.${newer ? ` ${newer}.` : ""}` }
    : r.need === "password" ? { ok: false, text: r.wrong?.error || "A password is needed.", detail: r.wrong?.detail }
    : r.need === "certificate" ? { ok: false, text: r.trusted ? "The server's certificate is not the one you trusted."
        : r.cert.why === "expired" ? "The server's certificate is out of date."
        : "The server answers, but nobody vouches for its certificate. You can look at it when you connect." }
    : { ok: false, text: r.error, detail: "detail" in r ? r.detail : undefined };
}
const forget = () => props.group && window.owl.databases.forget(props.group);
</script>

<template>
  <div class="srvform">
    <div class="fl wide">
      <span id="dbengine">Engine</span>
      <div class="segmented engines" role="group" aria-labelledby="dbengine">
        <button v-for="e in ENGINES" :key="e.id" type="button" class="seg" :class="{ on: form.engine === e.id }"
                :aria-pressed="form.engine === e.id" @click="form.engine = e.id">
          <Icon v-for="i in e.icons" :key="i" :name="i" />{{ e.name }}
        </button>
      </div>
    </div>
    <template v-if="form.engine === 'mongodb'">
      <label class="fl wide">Paste an address to fill this in
        <input class="field" v-model="address" placeholder="mongodb:// or mongodb+srv://" autocomplete="off" spellcheck="false" @paste="nextTick(fill)" @change="fill" @keydown.enter.prevent="fill">
      </label>
      <p v-if="pasted" class="small wide dbvia" :class="pasted.bad ? 'brerr' : 'dim'" role="status">{{ pasted.text }}</p>
      <div class="fl wide">
        <span id="dbcluster">Connect to</span>
        <div class="segmented engines" role="group" aria-labelledby="dbcluster">
          <button v-for="[id, name] in WAYS" :key="id" type="button" class="seg" :class="{ on: cluster === id }" :aria-pressed="cluster === id" @click="reach(id)">{{ name }}</button>
        </div>
      </div>
    </template>
    <template v-if="cluster">
      <label class="fl wide">{{ cluster === "srv" ? "Name of the cluster" : "Servers" }}
        <input class="field" v-model="form.host" :placeholder="cluster === 'srv' ? 'cluster0.example.net' : 'a.example.com:27017, b.example.com:27017'" autocomplete="off" spellcheck="false">
      </label>
      <p class="dim small wide dbvia">{{ cluster === "srv" ? "DNS says which servers it has, and" : "One or more of them, with commas. OwlShell finds the others, and" }} changes go to whichever is the primary. This computer has to know the names that the servers have for each other.</p>
    </template>
    <label v-if="!cluster" class="fl">Host
      <input class="field" v-model="form.host" placeholder="db.example.com" autocomplete="off" spellcheck="false">
    </label>
    <label v-if="!cluster" class="fl">Port
      <input class="field" v-model="form.port" :placeholder="String(engineOf(form.engine)?.port)" inputmode="numeric" autocomplete="off">
    </label>
    <label class="fl">User
      <input class="field" v-model="form.user" :placeholder="form.engine === 'mongodb' ? 'Empty if it has none' : ''" autocomplete="off" spellcheck="false">
    </label>
    <label class="fl">Password
      <input class="field" type="password" v-model="password" autocomplete="new-password" :disabled="!state.canSave.ok"
             :placeholder="saved ? 'Saved. Type to replace it' : ''">
    </label>
    <div v-if="saved || !state.canSave.ok" class="srvsaved dim small wide">
      <template v-if="saved">
        <span>The password is saved on this device, encrypted.</span>
        <button type="button" class="plain" @click="forget">Forget password</button>
      </template>
      <span v-else>You will be asked for the password on each connection. {{ state.canSave.why }}</span>
    </div>
    <label class="fl">Open first
      <input class="field" v-model="form.database" placeholder="A database, or empty for none" autocomplete="off" spellcheck="false">
    </label>
    <label v-if="form.engine === 'mongodb'" class="fl">Database that holds the user
      <input class="field" v-model="form.authDb" placeholder="admin" autocomplete="off" spellcheck="false">
    </label>
    <label v-if="!cluster" class="fl" :class="{ wide: form.engine === 'mongodb' }">Reach it through
      <select class="field" v-model="form.via">
        <option value="">Directly</option>
        <option v-for="s in state.servers" :key="s.id" :value="s.id" :disabled="!!s.jump">{{ s.name }}{{ s.jump ? " (uses a jump host)" : "" }}</option>
        <option v-if="form.via && !through" :value="form.via">A server no longer in your list</option>
        <option v-if="!state.servers.length" disabled>No SSH servers yet: add one with Ctrl+Shift+S</option>
      </select>
    </label>
    <p v-if="through" class="dim small wide dbvia">Host and port are as {{ through.name }} sees them: localhost is {{ through.name }} itself.</p>
    <label class="fl wide">Encryption (TLS)
      <select class="field" v-model="form.tls" @change="picked = true">
        <option value="verify">Required, and check the certificate</option>
        <option value="off">Off: for this computer, through SSH, or on a VPN</option>
      </select>
    </label>
    <p v-if="through && form.tls === 'off' && !here" class="dim small wide dbvia">SSH protects it as far as {{ through.name }}. From there to {{ form.host || "the database" }} it is not encrypted.</p>
    <p v-else-if="form.tls === 'off' && !guarded" class="dim small wide dbvia">OwlShell will not encrypt what goes to {{ named }}, or check that it is the right server. Use this only on a network that protects it, such as a VPN.</p>
    <div v-if="cert" class="srvsaved dim small wide">
      <span class="cut" :title="cert.fingerprint">{{ cert.kind === "pin" ? "Only this certificate is trusted: " + cert.fingerprint : "Its certificate has to be from the authority you chose." }}</span>
      <button type="button" class="plain" @click="forgetCert">Forget certificate</button>
    </div>
    <label class="cb wide">
      <input type="checkbox" v-model="form.readOnly">
      <span>Read-only<br><span class="dim small">Guards against accidents. For real protection, use a database user that can only read.</span></span>
    </label>
    <label class="cb wide">
      <input type="checkbox" :checked="!!form.agents" @change="form.agents = ($event.target as HTMLInputElement).checked ? 'write' : ''">
      <span>Agents can write {{ isSql(form.engine) ? "SQL" : "queries" }} here<br><span class="dim small">{{ isSql(form.engine) ? "The names of tables and columns, your SQL and its errors" : "The names of collections and fields, your queries and their errors" }} go to the company behind the agent.</span></span>
    </label>
    <label class="cb wide under">
      <input type="checkbox" :disabled="!form.agents" :checked="form.agents === 'run'" @change="form.agents = ($event.target as HTMLInputElement).checked ? 'run' : 'write'">
      <span>Agents can run {{ isSql(form.engine) ? "read-only SQL" : "queries that only read" }}<br><span class="dim small">Off, they only write and you run it. On, the {{ isSql(form.engine) ? "rows" : "documents" }} they read go to that company too{{ form.engine === "mariadb" ? ", from any database this user can read" : "" }}. {{ isSql(form.engine) ? "Some functions can still change things, so a" : "A" }} database user that can only read is the real protection.</span></span>
    </label>
    <label v-if="form.agents === 'run'" class="fl wide under">Most {{ isSql(form.engine) ? "rows" : "documents" }} an agent gets from one query
      <select class="field" v-model="form.agentRows">
        <option v-for="n in SIZES" :key="n" :value="n">{{ n.toLocaleString() }}</option>
      </select>
      <span class="dim small">More of them send more of your data to that company, and use up more of the agent's limits.</span>
    </label>
    <div class="dbtest wide">
      <button type="button" class="plain" :disabled="testing" @click="test">Test connection</button>
      <span role="status" class="small withicon" :class="{ bad: said && !said.ok }" :title="said?.detail"><Icon v-if="testing" name="running" class="spins" />{{ testing ? "Connecting\u2026" : said?.text }}</span>
    </div>
  </div>
</template>
