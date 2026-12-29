<script setup lang="ts">
import { ref, computed, watch, nextTick } from "vue";
import CodeEditor from "../../shared/CodeEditor.vue";
import Icon from "../../shared/Icon.vue";
import ImageView from "./ImageView.vue";
import type { Box } from "./zoom.ts";
import { state, deviceName, savePrefs, openFile, openAlready, placed, selectFile } from "../../store.ts";
import { digitsOf, escape, highlightLines, languageOf, numberLines } from "../../shared/hl.ts";
import { isMarkdown, renderMarkdown, target, beside } from "./md.ts";
import { size, joinPath, MAX_TEXT } from "../../shared/util.ts";
import { serverOf } from "./filetabs.ts";
import { onDisk, previewFrom } from "./ondisk.ts";
import type { Preview } from "../../../../types/ipc.ts";
import type { FileSource, OpenFile } from "../../../../types/state.ts";

// One file, shown. The modal and the right-hand panel are two frames around
// this: they differ in where they sit and how they close, not in what a file
// looks like, so the fetching and the rendering live here once.
//
// A look, not a copy. The host downscales before sending, so this stays fast
// enough to be a glance even over the relay.
// Null shows nothing.
const props = withDefaults(defineProps<{ source?: OpenFile | null }>(), { source: null });

// What was read, or why it was not, or neither while it is on its way.
type Nothing = { kind?: undefined; name?: undefined; text?: undefined; error?: string };
type Shown = ((Preview & { error?: undefined }) | Nothing) & { head: string; foot?: string; path?: string };
type Text = Extract<Preview, { text: string }>;
const result = ref<Shown | null>(null);
const loading = ref(false);
const natural = ref<Box | null>(null);                  // how big a picture turned out to be
const coloured = ref<string | null>(null);              // the text as highlighted HTML, if it is code
let token = 0;

// ---- editing ------------------------------------------------------------
// Reading for a look and reading to edit are different reads: the first takes
// a head of the file, the second insists on all of it. So editing starts with
// a fresh read rather than with whatever the preview happened to show.
const editing = ref(false);
const draft = ref("");
const was = ref("");                     // the text as it was read
const mtime = ref<number | null>(null);                 // what was on disk then
const saving = ref(false);
const clash = ref(false);                // it changed underneath us
const box = ref<InstanceType<typeof CodeEditor> | null>(null);
const paint = (text: string) => colour(text, result.value?.name || props.source?.path || "");

const dirty = computed(() => editing.value && draft.value !== was.value);

// Marked on the tab itself: the strip has to show it from a file you are not
// looking at, and closing anything has to know what it would cost.
watch(dirty, d => { if (props.source) props.source.dirty = d; }, { immediate: true });

// Only what this computer can write. A session on another machine previews
// over the relay, which has no write message, and a server tab's file is not
// here at all.
const editable = computed(() =>
  !!props.source && !props.source.tab?.device && result.value?.kind === "text");

function stop() {
  editing.value = false;
  clash.value = false;
  draft.value = was.value = "";
  if (props.source) props.source.dirty = false;
}

// Declared above the watcher below, not beside the other helpers further
// down. That watcher is immediate, so it runs while this file is still being
// evaluated, and anything it reaches has to exist by this line.
const server = computed(() => (props.source ? serverOf(props.source) : null));
const onServer = () => !!server.value;

// Clicking into a folder from here changes what is shown, so it asks too.
const letGo = () => !dirty.value ||
  confirm(`${result.value?.head} has changes you have not saved.\n\nDiscard them?`);

watch(() => props.source, (s, old) => {
  if (s === old) return;
  stop();
  if (s) load(s, s.path, s.stat);
  else { result.value = null; coloured.value = null; token++; }
}, { immediate: true });

async function load(source: FileSource, path: string, stat: FileSource["stat"]) {
  const mine = ++token;
  loading.value = true;
  coloured.value = null;
  natural.value = null;
  result.value = { head: stat?.name || path, foot: size(stat?.bytes) };
  const r = await previewFrom(source, path);
  if (mine !== token) return;            // a newer preview won
  loading.value = false;
  result.value = { ...r, head: stat?.name || path, path };
  if (r.error === undefined && r.kind === "text") coloured.value = colour(r.text, r.name || path);
}

// The text as HTML, or null when it is not known to be code.
function colour(text: string, name: string) {
  const lines = text.split("\n");
  const language = languageOf(name, lines[0]);
  return language ? highlightLines(lines, language).join("\n") : null;
}

// The text on show with its lines numbered, or null for what has none, as the
// bytes of a file that is not text. A newline at the end ends the last line
// and does not begin another.
const numbered = computed(() => {
  if (result.value?.kind !== "text") return null;
  const html = coloured.value ?? escape(result.value.text);
  return html.endsWith("\n") ? numberLines(html.slice(0, -1)) + "\n" : numberLines(html);
});

// ---- Markdown -----------------------------------------------------------
// Rendered unless you ask for the source, and the answer holds for every
// Markdown file: it is how you like to read them, not a fact about this one.
const markdown = computed(() =>
  result.value?.kind === "text" && isMarkdown(result.value.name || result.value.path || ""));
const rendered = computed(() => {
  if (result.value?.kind !== "text" || !markdown.value || !state.prefs.mdPreview || editing.value) return null;
  try { return renderMarkdown(result.value.text); }
  catch { return null; }                 // the source is always there to show
});
const page = ref<HTMLElement | null>(null);

// Pictures beside the file are read the way the file was, so the same fences
// hold. A server sends each one whole, which is a lot to fetch for a page you
// only opened to read, so there the description stands in.
watch([page, rendered], async ([el, html]) => {
  if (!el || html === null || onServer() || !props.source) return;
  const source = props.source;
  for (const img of el.querySelectorAll<HTMLImageElement>("img[data-src]")) {
    const to = target(img.dataset.src);
    const r = to?.path && await previewFrom(source, beside(source.path, to.path), 1200).catch(() => null);
    if (page.value !== el || rendered.value !== html) return;
    if (r && r.error === undefined && r.kind === "image") img.src = `data:${r.mime};base64,${r.data}`;
  }
}, { flush: "post" });

async function follow(e: Event) {
  const a = (e.target as Element).closest<HTMLElement>("a[data-href]");
  const to = a && target(a.dataset.href);
  if (!to || !props.source) return;
  e.preventDefault();
  if (to.url !== undefined) {
    const r = await window.owl.openUrl(to.url);
    if (r.error !== undefined) alert(r.error);
  } else if (to.path !== undefined) {
    const { tab, path, explorer, side } = props.source;
    const next = beside(path, to.path);
    openFile({ tab, explorer, side, path: next, stat: { name: next.split(/[/\\]/).pop() || next } });
  } else {
    const name = to.anchor.toLowerCase();
    const top = page.value?.parentElement;
    if (!name && top) top.scrollTop = 0;
    else if (name) page.value?.querySelector(`[data-slug="${CSS.escape(name)}"]`)?.scrollIntoView();
  }
}

// Clicking through keeps you in the view instead of sending you back to the
// shell to type cd.
// Clicking into a folder moves this tab, so the strip has to move with it.
async function into(name: string) {
  const source = props.source;
  if (!source || !letGo()) return;
  stop();
  const { tab, explorer, side } = source;
  const next = await placed({ tab, explorer, side, path: joinPath(source.path, name) });
  if (props.source !== source) return;
  const open = openAlready(next);
  if (open) return selectFile(open);     // it has a tab already
  Object.assign(source, { path: next.path, real: next.real, name });
  load(source, next.path, { name });
}

async function edit() {
  if (!props.source) return;
  const r = await onDisk(props.source).read();
  if (r.error !== undefined) return alert(r.error);
  was.value = draft.value = r.text;
  mtime.value = r.mtime;
  editing.value = true;
  clash.value = false;
  await nextTick();
  box.value?.focus();
}

// Saving tells the host which version was edited; a save onto someone else's
// change comes back refused rather than landing on top of it.
async function save(force = false) {
  if (saving.value || !props.source) return;
  saving.value = true;
  const { path } = props.source;
  const text = draft.value;
  const r = await onDisk(props.source).save(text, force ? null : mtime.value);
  saving.value = false;
  if (r.error !== undefined) return alert(r.error);
  if (r.stale) { clash.value = true; return; }
  was.value = text;
  mtime.value = r.mtime;
  clash.value = false;
  // What the pane shows when editing stops has to be what was just written --
  // but only as much of it as a preview would have shown. Colouring a
  // megabyte to put it behind a scrollbar would stall the window.
  const shown = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text;
  if (result.value?.kind !== "text") return;
  result.value = { ...result.value, text: shown, bytes: r.bytes, truncated: shown !== text };
  coloured.value = colour(shown, result.value.name || path);
}

// Their copy wins: read the file again and start from what is there now.
async function reread() { clash.value = false; await edit(); }

function close() { if (letGo()) stop(); }

// One made smaller says how big it was. One that came as it is is measured.
type Picture = Extract<Preview, { kind: "image" }>;
const sizeOf = (r: Picture): Box | null => (r.width && r.height ? { w: r.width, h: r.height } : natural.value);
function badPicture() { if (result.value) result.value = { head: result.value.head, path: result.value.path, error: "Could not read that image." }; }
const imageFoot = (r: Picture) => r.full
  ? [sizeOf(r) && `${sizeOf(r)!.w}\u00d7${sizeOf(r)!.h}`, size(r.bytes)].filter(Boolean).join("  ·  ")
  : `Preview ${r.previewWidth}px of ${r.width}\u00d7${r.height}  ·  ${size(r.bytes)} original`;

const textFoot = (r: Text) => [
  r.kind === "hex" ? "Not text \u2014 first bytes" : "",
  r.truncated ? `first ${r.kind === "hex" ? "2 KB" : size(MAX_TEXT)} of ${size(r.bytes)}` : size(r.bytes),
].filter(Boolean).join("  ·  ");
</script>

<template>
  <div class="pvhead">
    <span v-if="source?.tab?.device" class="devchip">
      <Icon name="link" /><span>{{ deviceName(source.tab.device) }}</span>
    </span>
    <!-- Only what is not here says where it is, as with the tabs. -->
    <span v-else-if="server" class="devchip" :title="`On the server ${server.name}${server.where ? ` (${server.where})` : ''}`">
      <Icon name="server" class="srvicon" /><span class="cut">{{ server.name }}</span>
    </span>
    <!-- The strip above says which file this is, so the head says where it
         is, which the strip has no room for. -->
    <span class="cut dim small" :title="source?.path">{{ source?.path }}</span>
    <button v-if="markdown && !editing" class="icon" :class="{ on: state.prefs.mdPreview }"
            :title="state.prefs.mdPreview ? 'Show the source' : 'Show the preview'"
            aria-label="Markdown preview" :aria-pressed="state.prefs.mdPreview"
            @click="savePrefs({ mdPreview: !state.prefs.mdPreview })">
      <Icon name="eye" />
    </button>
    <button v-if="editable && !editing" class="icon" title="Edit this file"
            aria-label="Edit this file" @click="edit">
      <Icon name="pencil" />
    </button>
    <template v-if="editing">
      <button class="icon" :disabled="!dirty || saving" :title="dirty ? 'Save (Ctrl+S)' : 'Saved'"
              aria-label="Save" @click="save()">
        <Icon name="save" />
      </button>
      <button class="icon" title="Stop editing" aria-label="Stop editing" @click="close">
        <Icon name="x" />
      </button>
    </template>
    <!-- The frame says how it goes away, because that is the part that
         differs between the panel and anything else holding this. -->
    <slot name="head" />
  </div>

  <div class="pvbody">
    <!-- Nothing open: the panel says nothing rather than reporting a failure
         it has not had. It is on screen only while it slides shut. -->
    <div v-if="!source" class="msg" />
    <div v-else-if="loading" class="msg">Loading&hellip;</div>
    <div v-else-if="!result || result.error" class="msg">
      {{ result?.error || "Could not open that file." }}
    </div>
    <ImageView v-else-if="result.kind === 'image'" :key="result.path" :name="result.name" :size="sizeOf(result)"
               :src="`data:${result.mime};base64,${result.data}`" @size="natural = $event" @bad="badPicture" />
    <div v-else-if="result.kind === 'dir'" class="dirlist">
      <button v-for="e in result.entries" :key="e.name" class="direntry" @click="into(e.name)">
        <span class="cut">{{ e.dir ? e.name + "/" : e.name }}</span>
        <span class="dim small">{{ e.dir ? "" : size(e.bytes) }}</span>
      </button>
    </div>
    <CodeEditor v-else-if="editing" ref="box" v-model="draft" :label="`Editing ${result?.head}`" :paint="paint" wrapped
                @keydown.ctrl.s.prevent="save()" @keydown.esc.prevent="close" />
    <!-- Safe as HTML: md.ts lets no tag or attribute of the file's through
         but a short list of plain ones. -->
    <div v-else-if="rendered !== null" ref="page" class="md" v-html="rendered"
         @click="follow" @keydown.enter="follow"></div>
    <!-- Safe as HTML: the highlighter escapes everything it was given. -->
    <pre v-else-if="numbered !== null" class="text wrapnum" :style="{ '--nd': digitsOf(result.text || '') }" v-html="numbered"></pre>
    <pre v-else class="text">{{ result.text }}</pre>
  </div>

  <!-- Someone else wrote the file while it was open here. Saying so and
       offering both ways out beats picking one of them silently. A row of its
       own, because at the panel's width it would crush the byte count. -->
  <div v-if="clash" class="pvclash">
    <span>Changed on disk since you opened it.</span>
    <button @click="save(true)">Keep mine</button>
    <button @click="reread">Take theirs</button>
  </div>

  <div class="pvfoot">
    <!-- Say plainly that an image is not the original: judging a photo by a
         downscale without being told would be a small lie. -->
    <span v-if="loading" class="dim small">{{ result?.foot }}</span>
    <span v-else-if="result?.kind === 'image'" class="dim small">{{ imageFoot(result) }}</span>
    <span v-else-if="result?.kind === 'dir'" class="dim small">
      {{ result.truncated ? `First 500 of ${result.total} items`
                          : `${result.total} item${result.total === 1 ? "" : "s"}` }}
    </span>
    <span v-else-if="result?.kind === 'text' || result?.kind === 'hex'" class="dim small">{{ textFoot(result) }}</span>
    <slot name="foot" />
  </div>
</template>
