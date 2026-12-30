<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { state, ui, connectDatabase, disconnectDatabase, databaseOf, fullName, groupIcon } from "../../store.ts";
import { addressOf, hostName } from "./databases.ts";
import type { LocalGroup } from "../../../../types/state.ts";

// A Database group that is not connected, and what is in the way of it.
const props = defineProps<{ group: LocalGroup }>();
const db = computed(() => databaseOf(props.group));
const via = computed(() => (db.value?.via ? ` through ${state.servers.find(s => s.id === db.value?.via)?.name || "a server that is gone"}` : ""));
const asked = computed(() => ui.links[props.group.id]);
const answer = computed(() => asked.value?.answer || null);
const link = computed(() => db.value?.link || null);

const password = ref("");
const remember = ref(true);
const field = ref<HTMLInputElement | null>(null);
const needs = computed(() => (answer.value?.need === "password" ? answer.value : null));
const cert = computed(() => (answer.value?.need === "certificate" ? answer.value : null));

// Neither goes from one group to the next.
watch(() => props.group.id, () => { password.value = ""; remember.value = true; });
watch(needs, async on => { if (on) { await nextTick(); if (state.currentGroup === props.group) field.value?.focus(); } }, { immediate: true });

const connect = () => connectDatabase(props.group);
function signIn() {
  const given = { password: password.value, remember: remember.value && state.canSave.ok };
  password.value = "";
  connectDatabase(props.group, given);
}
async function trust() {
  if (!cert.value) return;
  const r = await window.owl.databases.trust(props.group.id, cert.value.cert.fingerprint);
  if (r.error !== undefined) alert(r.error); else connect();
}
async function authority() {
  const r = await window.owl.databases.authority(props.group.id);
  if (r.error !== undefined) alert(r.error); else if (r.ok) connect();
}
const settings = () => { ui.group = props.group; };
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
// In two lines, as it is easier to compare.
const lines = (f: string) => `${f.slice(0, 48)}\n${f.slice(48)}`;
</script>

<template>
  <div class="dbpage">
    <template v-if="!db">
      <Icon name="database" />
      <p><b>{{ fullName(group) }}</b></p>
      <p class="dim">This group has no connection yet.</p>
      <button class="plain withicon" v-if="!state.own" @click="settings"><Icon name="sliders" />Connection settings</button>
    </template>

    <template v-else-if="asked?.busy">
      <Icon :name="groupIcon(group)" />
      <p><b>{{ fullName(group) }}</b></p>
      <p class="dim withicon" role="status"><Icon name="running" class="spins" />Connecting to {{ hostName(db) }}{{ via }}&hellip;</p>
      <button class="plain" @click="disconnectDatabase(group)">Cancel</button>
    </template>

    <template v-else-if="needs">
      <Icon name="key" />
      <p><b>Password for {{ db.user }}</b></p>
      <p class="dim mono small">{{ addressOf(db) }}{{ via }}</p>
      <div v-if="needs.wrong" class="dbbad" role="alert">{{ needs.wrong.error }}<pre v-if="needs.wrong.detail">{{ needs.wrong.detail }}</pre></div>
      <form class="dbsign" @submit.prevent="signIn">
        <input class="field" ref="field" type="password" v-model="password" aria-label="Password" autocomplete="off">
        <label v-if="state.canSave.ok" class="cb"><input type="checkbox" v-model="remember"><span>Remember it on this device, encrypted</span></label>
        <p v-else class="dim small">{{ state.canSave.why }} You are asked again after a restart, or when OwlShell was locked.</p>
        <div class="acts">
          <button type="button" class="plain withicon" v-if="!state.own" @click="settings"><Icon name="sliders" />Connection settings</button>
          <button class="solid withicon"><Icon name="plug" />Connect</button>
        </div>
      </form>
    </template>

    <template v-else-if="cert?.trusted">
      <Icon name="key" />
      <p><b>The certificate has changed</b></p>
      <div class="dbbad" role="alert">
        {{ cert.cert.at || db.host }} is not showing the certificate you trusted. It may have been renewed, or something may be
        pretending to be the server. The password was not sent.
        <pre>Trusted
{{ lines(cert.trusted) }}
Now
{{ lines(cert.cert.fingerprint) }}</pre>
      </div>
      <p class="dim small">If you know it was renewed, forget the old one in the settings, and check the new one when you connect.</p>
      <button class="plain withicon" v-if="!state.own" @click="settings"><Icon name="sliders" />Connection settings</button>
    </template>

    <template v-else-if="cert">
      <Icon name="key" />
      <p><b>{{ cert.cert.why === "expired" ? "The server's certificate is out of date" : "This server cannot prove who it is" }}</b></p>
      <p>
        <template v-if="cert.cert.why === 'expired'">It has to be renewed on the server.</template>
        <template v-else-if="cert.cert.why === 'name'">Its certificate is for another name than {{ cert.cert.at || db.host }}.</template>
        <template v-else>Nobody this computer knows vouches for the certificate of {{ cert.cert.at || db.host }}. Many database servers make their own.</template>
        The password was not sent.
      </p>
      <div class="dbcert">
        <span class="dim small">Fingerprint (SHA-256)</span>
        <pre>{{ lines(cert.cert.fingerprint) }}</pre>
        <span class="dim small">For <b>{{ cert.cert.subject }}</b>, by <b>{{ cert.cert.issuer }}</b>, until {{ day(cert.cert.until) }}</span>
      </div>
      <p v-if="cert.cert.why !== 'expired' && db.cluster" class="dim small">
        Each server of a cluster has a certificate of its own. Choose the file of the authority that made them, and OwlShell checks every one.
      </p>
      <p v-else-if="cert.cert.why !== 'expired'" class="dim small">
        Trust it only if the fingerprint is the one on the server. OwlShell then accepts this certificate alone, and stops if it ever changes.
      </p>
      <div class="dbacts">
        <button class="plain" @click="disconnectDatabase(group)">Cancel</button>
        <template v-if="cert.cert.why !== 'expired'">
          <button class="plain" @click="authority">Choose an authority's file&hellip;</button>
          <button v-if="!db.cluster" class="plain" @click="trust">Trust this certificate</button>
        </template>
      </div>
    </template>

    <template v-else>
      <Icon :name="groupIcon(group)" />
      <p><b>{{ answer?.error !== undefined ? "Could not connect" : fullName(group) }}</b></p>
      <p class="dim mono small">{{ addressOf(db) }}{{ via }}</p>
      <div v-if="answer?.error !== undefined" class="dbbad" role="alert">{{ answer.error }}<pre v-if="answer.detail">{{ answer.detail }}</pre></div>
      <p v-else-if="link && !link.open" role="alert">The connection was lost at {{ time(link.lost) }}.</p>
      <p v-else class="dim">{{ group.tabs.length ? `Your ${group.tabs.length} tab${group.tabs.length > 1 ? "s are" : " is"} back. ` : "" }}OwlShell connects only when you ask.</p>
      <div class="dbacts">
        <button class="plain withicon" v-if="!state.own" @click="settings"><Icon name="sliders" />Connection settings</button>
        <button class="solid withicon" @click="connect"><Icon :name="answer || link ? 'rerun' : 'plug'" />{{ answer ? "Try again" : link ? "Connect again" : "Connect" }}</button>
      </div>
    </template>
  </div>
</template>
