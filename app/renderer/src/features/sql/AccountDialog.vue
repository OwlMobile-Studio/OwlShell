<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import { accountDone, sqlOf, fullName, rolesOf, ui } from "../../store.ts";
import { highlightLines } from "../../shared/hl.ts";
import { whoName } from "../../../../db/rules.ts";
import { plain } from "../../shared/store/state.ts";
import type { AccountPlan, AccountWish, DbWho } from "../../../../types/db.ts";

// Making a user or role, changing how they sign in, and dropping them. The SQL
// is shown first, with dots for the password. That is only sent when it runs.
const a = computed(() => ui.accounting), form = computed(() => a.value?.form || null), db = computed(() => sqlOf(a.value?.group)), pg = computed(() => db.value?.engine === "postgres");
const password = ref(""), seen = ref(false), heir = ref(""), plan = ref<AccountPlan | null>(null), asking = ref(false), busy = ref(false), over = ref(false), bad = ref<{ error: string; detail?: string } | null>(null);
const kind = computed(() => (pg.value || (form.value && !form.value.login) ? "role" : "user")), drop = computed(() => !!a.value && !form.value);
const heirs = computed(() => (a.value ? rolesOf(a.value.group)?.list?.roles || [] : []).filter(r => a.value?.was && whoName(r) !== whoName(a.value.was)));
const wish = computed((): AccountWish | null => {
  const x = a.value, f = form.value;
  if (!x) return null;
  if (!f) return { was: x.was!, drop: true, heir: heir.value };
  return { was: x.was, to: { ...f, name: f.name.trim(), limit: f.limit.trim(), until: f.until?.trim() }, password: !!password.value && f.login };
});
let turn = 0, timer: ReturnType<typeof setTimeout> | undefined;
watch(a, () => { password.value = heir.value = ""; seen.value = busy.value = over.value = false; bad.value = plan.value = null; }, { flush: "sync" });
watch(() => JSON.stringify([a.value?.group.id, wish.value]), () => {
  const mine = ++turn, w = wish.value, x = a.value;
  clearTimeout(timer);
  plan.value = null;
  if (!w || !x) { asking.value = false; return; }
  bad.value = null;
  asking.value = true;
  timer = setTimeout(async () => {
    const r = await window.owl.databases.account(x.group.id, x.database, plain(w));
    if (mine !== turn) return;
    asking.value = false;
    if ("locked" in r) return;
    if (r.error !== undefined) bad.value = r; else plan.value = r;
  }, 150);
});
// Safe as HTML: the highlighter escapes everything it was given.
const coloured = computed(() => highlightLines((plan.value?.sql || []).map(s => `${s};`), pg.value ? "pgsql" : "sql").join("\n"));
// MySQL is sent the password itself, and any server may be on a connection that everybody can read.
const open = computed(() => !!password.value && !pg.value && db.value?.tls === "off" && !db.value.via && !/^(localhost|127\.|::1)/.test(db.value.host));
function make() {
  const letters = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", out: string[] = [];
  while (out.length < 24) for (const n of crypto.getRandomValues(new Uint8Array(32))) if (n < letters.length * 4 && out.length < 24) out.push(letters[n % letters.length]);
  password.value = out.join("");
  seen.value = true;
}
const copy = () => navigator.clipboard.writeText(password.value).catch(() => alert("That could not be copied."));
const n = ref(0);                    // it stays while it runs, so Escape brings it back
function close() { if (busy.value) n.value++; else ui.accounting = null; }
async function run() {
  const x = a.value, w = wish.value, p = plan.value;
  if (!x || !w || !p?.sql.length || p.no || busy.value || asking.value || over.value) return;
  busy.value = true; bad.value = null;
  const r = await window.owl.databases.saveAccount(x.group.id, x.database, p.id, "to" in w && w.password ? password.value : "");
  busy.value = false;
  if ("locked" in r) { over.value = true; bad.value = { error: "OwlShell was locked, so it cannot tell whether this was done. Look before you try again." }; return; }
  if (r.error !== undefined) { bad.value = r; return; }
  const host = "to" in w && !pg.value ? (w.to.login ? w.to.host?.trim() || "%" : x.was?.host ?? (db.value?.link?.open && db.value.link.product === "MySQL" ? "%" : "")) : "";
  const now: DbWho | null = "to" in w ? { name: w.to.name, ...(host ? { host } : {}) } : null;
  if ("done" in r) { if (a.value === x) ui.accounting = null; accountDone(x.group, x.was, now); return; }
  if ("failed" in r) { bad.value = r.failed; if (!r.failed.partly) return; }
  else bad.value = { error: "The connection was cut on the way, so OwlShell cannot tell whether this was done. Look before you try again.", detail: r.unsure };
  over.value = true;
  accountDone(x.group, null, null);
}
</script>

<template>
  <BaseDialog :key="n" id="account" keep label="User or role" :open="!!a" @close="close">
    <form v-if="a" method="dialog" autocomplete="off" @submit.prevent="run">
      <div class="dhead"><h2>{{ drop ? `Drop ${whoName(a.was!)}?` : a.was ? `Change ${whoName(a.was)}` : `New ${pg ? "role" : "user or role"}` }}</h2></div>
      <div class="dbody">
        <fieldset v-if="form" class="srvform plainset" :disabled="busy || over">
          <div v-if="!pg && !a.was" class="wide segmented" role="group" aria-label="What to make"><button v-for="[v, l] in [[true, 'User, who signs in'], [false, 'Role, to give to users']] as const" :key="l" type="button" class="seg" :class="{ on: form.login === v }" :aria-pressed="form.login === v" @click="form.login = v">{{ l }}</button></div>
          <label class="fl" :class="{ wide: pg || !form.login }">Name<input class="field" v-model="form.name" autofocus autocomplete="off" spellcheck="false" :disabled="a.me"></label>
          <label v-if="!pg && form.login" class="fl">May connect from<input class="field" v-model="form.host" placeholder="%" autocomplete="off" spellcheck="false" :disabled="a.me" title="A host name or an address. % stands for anything"></label>
          <template v-if="pg || form.login">
            <div v-if="form.login" class="fl wide"><label for="accpw">{{ a.was ? "New password" : "Password" }}</label>
              <div class="pwrow"><input id="accpw" class="field" v-model="password" :type="seen ? 'text' : 'password'" :placeholder="a.was ? 'Empty to keep the one they have' : ''" autocomplete="new-password" spellcheck="false">
                <button type="button" class="plain" :aria-pressed="seen" @click="seen = !seen">{{ seen ? "Hide" : "Show" }}</button><button type="button" class="plain" title="A random one of 24 letters and digits" @click="make">Make one</button><button v-if="password" type="button" class="plain" @click="copy">Copy</button></div></div>
            <label class="fl" :class="{ wide: !pg }">Connections at once<input class="field" v-model="form.limit" inputmode="numeric" placeholder="no limit" autocomplete="off"></label>
            <label v-if="pg" class="fl">Password works until<input class="field" v-model="form.until" placeholder="no end, or 2027-12-31" autocomplete="off"></label>
            <template v-if="pg">
              <label class="cb wide"><input type="checkbox" v-model="form.login" :disabled="a.me"><span>Can log in. Without it, it is a group that gives its rights to others</span></label>
              <label class="cb wide"><input type="checkbox" v-model="form.createdb"><span>Can create databases</span></label>
              <label class="cb wide"><input type="checkbox" v-model="form.createrole"><span>Can create roles</span></label>
              <label class="cb wide"><input type="checkbox" v-model="form.super"><span>Superuser: can do everything on the whole server</span></label>
            </template>
            <template v-else>
              <label class="cb wide"><input type="checkbox" v-model="form.tls"><span>Only over an encrypted connection</span></label>
              <label class="cb wide"><input type="checkbox" v-model="form.lock" :disabled="a.me"><span>Locked: cannot sign in</span></label>
            </template>
          </template>
        </fieldset>
        <template v-else>
          <p class="saysum">They are gone from the whole server, not only from {{ a.database || "one database" }}. It cannot be undone.</p>
          <label v-if="pg && (plan?.owns?.length || heir)" class="fl">Who gets what they own<select class="field" v-model="heir" :disabled="busy || over"><option value="">Choose&hellip;</option><option v-for="r in heirs" :key="whoName(r)" :value="r.name">{{ whoName(r) }}{{ r.me ? " (you)" : "" }}</option></select></label>
        </template>
        <template v-if="!over">
          <p class="dim small saysum">SQL that will run on <b>{{ fullName(a.group) }}</b> ({{ db?.host }})</p>
          <pre v-if="plan?.sql.length" class="savesql" v-html="coloured"></pre>
          <pre v-else class="savesql dim">{{ asking ? "\u2026" : plan?.no ? "" : bad ? "" : "Nothing changed yet." }}</pre>
          <p v-if="plan?.no" class="small brerr shapesay" role="status">{{ plan.no }}</p>
          <p v-for="x in plan?.sql.length ? plan.notes : []" :key="x" class="small shapesay">{{ x }}</p>
          <p v-if="open" class="small shapesay">This connection is not encrypted, so somebody on the way could get at the password.</p>
        </template>
        <div v-if="bad" class="dbbad shapesay" role="alert">{{ bad.error }}<pre v-if="bad.detail">{{ bad.detail }}</pre></div>
        <div class="acts"><button type="button" class="plain" :autofocus="drop" :disabled="busy" @click="close">{{ over ? "Close" : "Cancel" }}</button>
          <button v-if="!over" class="solid" :disabled="!plan?.sql.length || !!plan.no || asking || busy">{{ busy ? "Running\u2026" : drop ? `Drop ${kind}` : a.was ? "Save" : `Create ${kind}` }}</button></div>
      </div>
    </form>
  </BaseDialog>
</template>
