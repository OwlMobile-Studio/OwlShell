<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { databaseOf, docWhoCount, docWhoOf, dropDocWho, flipDocRight, flipDocRole, loadDocWho, revertDocWho, reviewDocWho, rightKey, setDocFrom, whyNoDocWho } from "../../store.ts";
import { RIGHT_WORDS, roleWords } from "./docwho.ts";
import { DOC_RIGHTS } from "../../../../db/rules.ts";
import type { DocWhoRow } from "../../../../types/db.ts";
import type { LocalGroup, RoleTab } from "../../../../types/state.ts";

// A user or a role of MongoDB: the roles they have, what follows from that, and how they
// sign in. The counterpart of DatabaseRole. What is changed waits for Save.
const props = defineProps<{ group: LocalGroup; tab: RoleTab }>();
const MOST = 500;                    // collections at once. The search finds the others
const db = computed(() => databaseOf(props.group)), since = computed(() => (db.value?.link?.open ? db.value.link.since : null));
const state = computed(() => docWhoOf(props.tab)), view = computed(() => state.value?.view || null), edit = computed(() => state.value?.edit || null);
watch(since, s => { if (s !== null && state.value?.since !== s) loadDocWho(props.group, props.tab); }, { immediate: true });
const user = computed(() => props.tab.of?.kind === "user"), fresh = computed(() => !props.tab.of?.name), n = computed(() => docWhoCount(props.tab.id));
const noRoles = computed(() => whyNoDocWho(props.group, props.tab, "roles")), noSettings = computed(() => whyNoDocWho(props.group, props.tab, "settings")), noDrop = computed(() => whyNoDocWho(props.group, props.tab, "drop"));
const has = (name: string, on: boolean) => edit.value?.roles[name] ?? on;
const rows = computed(() => (view.value?.rows || []).filter(r => r.collection.toLowerCase().includes(props.tab.find.trim().toLowerCase()) || !props.tab.find.trim()));
const pending = computed(() => Object.keys(edit.value?.roles || {}).length > 0);
function cell(r: DocWhoRow, a: string) {
  const c = edit.value?.rights[rightKey(r.collection, a)], own = c ? c.give : r.own.includes(a), all = !!r.collection && !r.collection.startsWith("system.") && (edit.value?.rights[rightKey("", a)]?.give ?? view.value?.rows[0]?.own.includes(a));
  const via = [...(all ? ["all collections"] : []), ...(r.via[a] || [])];
  return { a, own, via, ch: !!c, yes: own || via.length > 0, text: user.value ? (via.length ? `\u2713 ${via.join(", ")}` : "\u2013") : own ? "\u2713" : via.length ? `via ${via.join(", ")}` : "\u2013",
    why: `${a}${c ? `: will be ${c.give ? "given" : `taken away${via.length ? `, but stays through ${via.join(", ")}` : ""}`}` : own ? ": a right of its own" : via.length ? `: through ${via.join(", ")}` : ": no"}` };
}
const nameOf = (r: DocWhoRow) => r.collection || "all collections";
const seen = ref(false);
function make() {
  const letters = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", out: string[] = [];
  while (out.length < 24) for (const x of crypto.getRandomValues(new Uint8Array(32))) if (x < letters.length * 4 && out.length < 24) out.push(letters[x % letters.length]!);
  if (edit.value) edit.value.password = out.join("");
  seen.value = true;
}
const copy = () => navigator.clipboard.writeText(edit.value?.password || "").catch(() => alert("That could not be copied."));
</script>

<template>
  <div class="dbtable">
    <div class="dbtools">
      <b class="mono">{{ tab.name }}</b><span v-if="view?.me" class="pill" title="The one this group is connected as">you</span>
      <div class="segmented" role="group" aria-label="What to show"><button v-for="[k, l] in [['rights', user ? 'Roles' : 'Rights'], ['settings', 'Settings']] as const" :key="k" class="seg" :class="{ on: tab.side === k }" :aria-pressed="tab.side === k" @click="tab.side = k">{{ l }}</button></div>
      <span class="grow1" />
      <input v-if="tab.side === 'rights'" class="field" style="width:170px" v-model="tab.find" placeholder="Find a collection" aria-label="Find a collection" autocomplete="off" spellcheck="false">
      <template v-if="n"><button class="plain" @click="revertDocWho(tab)">Revert</button><button class="solid withicon" :disabled="since === null || (fresh && !edit?.name.trim())" @click="reviewDocWho(group, tab)"><Icon name="save" />{{ fresh ? `Create ${tab.of?.kind}\u2026` : `Save ${n} ${n === 1 ? "change" : "changes"}\u2026` }}</button></template>
      <button class="icon" :disabled="since === null || state?.busy" title="Read it again" aria-label="Read it again" @click="loadDocWho(group, tab)"><Icon name="rerun" /></button>
    </div>
    <div v-if="state?.error" class="dbnone"><div class="dbbad" role="alert">{{ state.error.error }}<pre v-if="state.error.detail">{{ state.error.detail }}</pre></div></div>
    <div v-else-if="!view || !edit" class="dbnone"><span class="dim" role="status">{{ since === null ? "Connect to see this." : "Reading\u2026" }}</span></div>
    <div v-else class="rolebox" tabindex="0" :aria-label="`About ${tab.name}`">
      <p v-for="x in view.notes" :key="x" class="small rolenote">{{ x }}</p>
      <template v-if="tab.side === 'rights'">
        <h3>{{ user ? "Roles" : "Gets the rights of" }} <span class="dim small">in {{ tab.database }}</span></h3>
        <fieldset class="docroles" :disabled="!!noRoles">
          <label v-for="r in view.roles" :key="r.name" class="cb" :class="{ ch: r.name in edit.roles }"><input type="checkbox" :checked="has(r.name, r.on)" @change="flipDocRole(tab, r.name)">
            <span class="grow1"><span class="mono">{{ r.name }}</span><small class="dim">{{ roleWords(r, tab.database) }}</small></span><small v-if="r.made" class="dim">made here</small></label>
        </fieldset>
        <p v-if="view.others.length" class="small dim">In other databases: {{ view.others.join(", ") }}. Open that database to change those.</p>
        <h3>{{ user ? "What that lets them do" : "Rights of its own" }}</h3>
        <p v-if="user" class="small dim">{{ fresh ? "This is shown once they are there." : pending ? "This is how it is now. After saving, the server is asked again." : "MongoDB gives rights only through roles. For one collection alone, make a role." }}</p>
        <table v-if="!user || !fresh" class="grid roles">
          <thead><tr><th>collection</th><th v-for="a in DOC_RIGHTS" :key="a" :title="a">{{ RIGHT_WORDS[a] }}</th></tr></thead>
          <tbody><tr v-for="r in rows.slice(0, MOST)" :key="r.collection"><td :class="{ dim: !r.collection }" :title="r.gone ? 'There is no such collection' : r.collection ? '' : 'Also those that are made later'">{{ nameOf(r) }}<small v-if="r.gone" class="dim"> not there</small></td>
            <td v-for="c in DOC_RIGHTS.map(a => cell(r, a))" :key="c.a" :class="{ not: user ? !c.yes : !c.own, ch: c.ch }" :title="c.why"><template v-if="user || noRoles">{{ c.text }}</template><button v-else :aria-label="`${RIGHT_WORDS[c.a]}, ${nameOf(r)}`" :aria-pressed="c.own" @click="flipDocRight(tab, r.collection, c.a)">{{ c.text }}</button></td></tr></tbody>
        </table>
        <p v-if="rows.length > MOST" class="dim small">And {{ (rows.length - MOST).toLocaleString("en") }} more. Search to find them.</p>
        <template v-if="view.more.length"><h3>Other rights of its own</h3><ul class="copysay"><li v-for="x in view.more" :key="x">{{ x }}</li></ul><p class="small dim">They stay as they are.</p></template>
        <template v-if="!user && !fresh"><h3>Who has it</h3><p class="small" :class="{ dim: !view.holders?.length }">{{ view.holders === null ? "You may not see that." : view.holders.join(", ") || "Nobody that you may see." }}</p></template>
      </template>
      <template v-else>
        <fieldset class="srvform plainset docwhoform" :disabled="!!noSettings">
          <label class="fl" :class="{ wide: !user }">Name<input class="field" v-model="edit.name" :disabled="!fresh" autocomplete="off" spellcheck="false"></label>
          <label v-if="user" class="fl">Kept in the database<select class="field" v-model="edit.db" :disabled="!fresh"><option v-for="h in view.homes" :key="h">{{ h }}</option></select></label>
          <p class="small dim wide">{{ user ? (fresh ? "They sign in through this database. admin is usual, and works for rights on any." : "MongoDB cannot rename a user, or move one to another database.") : fresh ? `It is kept in ${tab.database}, and gives rights only there.` : "MongoDB cannot rename a role." }}</p>
          <template v-if="user">
            <p v-if="view.outside" class="small dim wide">MongoDB does not keep their password: they sign in with a certificate, or through another service.</p>
            <div v-else class="fl wide"><label for="docpw">{{ fresh ? "Password" : "New password" }}</label>
              <div class="pwrow"><input id="docpw" class="field" v-model="edit.password" :type="seen ? 'text' : 'password'" :placeholder="fresh ? '' : 'Empty to keep the one they have'" autocomplete="new-password" spellcheck="false">
                <button type="button" class="plain" :aria-pressed="seen" @click="seen = !seen">{{ seen ? "Hide" : "Show" }}</button><button type="button" class="plain" title="A random one of 24 letters and digits" @click="make">Make one</button><button v-if="edit.password" type="button" class="plain" @click="copy">Copy</button></div></div>
            <label class="fl wide">May connect from<input class="field mono" :value="edit.from ?? view.from?.text" :disabled="!!view.from?.no" placeholder="anywhere, or 10.0.0.0/8, 192.168.1.5" autocomplete="off" spellcheck="false" @input="setDocFrom(tab, ($event.target as HTMLInputElement).value)"></label>
            <p v-if="view.from?.no" class="small dim wide">{{ view.from.no }}</p>
          </template>
        </fieldset>
        <div v-if="!fresh" class="rolechips"><button class="plain danger" :disabled="!!noDrop" :title="view.me ? 'OwlShell is connected as this one' : noDrop" @click="dropDocWho(group, tab.database, view.who)">Drop&hellip;</button></div>
      </template>
    </div>
    <div v-if="view" class="dbtools dbfoot small dim" role="status">{{ state?.busy ? "Reading\u2026" : tab.side === "settings" ? noSettings : `${noRoles ? `${noRoles}. ` : user ? "" : "Click a right to give or take it. "}Point at one to see where it comes from.` }}</div>
  </div>
</template>
