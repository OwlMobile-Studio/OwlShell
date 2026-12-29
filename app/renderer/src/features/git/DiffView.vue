<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { parseDiff, unifiedRows } from "./diff.ts";
import { highlightLines, languageOf } from "../../shared/hl.ts";

const props = withDefaults(defineProps<{ text?: string; side?: boolean }>(), { side: true });

// A whole-folder diff can run to tens of thousands of lines, and a row each
// would make the dialog crawl. Big files stay folded until asked for.
const BIG = 1200;
const opened = ref(new Set<string>());

watch(() => props.text, () => { opened.value = new Set(); });

const diff = computed(() => {
  let blocks = 0;
  const files = parseDiff(props.text).map(f => {
    const lang = languageOf(f.path);
    const hunks = f.hunks.map(h => {
      // Each side is coloured as one piece so that anything spanning several
      // lines is still understood as spanning them.
      const left = highlightLines(h.rows.map(r => r.left?.text ?? ""), lang);
      const right = highlightLines(h.rows.map(r => r.right?.text ?? ""), lang);
      // A run of changed lines is one difference: that is the unit you step
      // through, not the individual line.
      let prev = false;
      const rows = h.rows.map((r, i) => {
        const changed = (!!r.left && r.left.t !== "ctx") || (!!r.right && r.right.t !== "ctx");
        const block = changed && !prev ? blocks++ : null;    // on the first line of one
        prev = changed;
        return { ...r, lhtml: left[i], rhtml: right[i], block };
      });
      const lines = unifiedRows(h);
      const html = highlightLines(lines.map(r => r.text), lang);
      return { ...h, rows, uni: lines.map((r, i) => ({ ...r, html: html[i] })) };
    });
    const rowCount = hunks.reduce((n, h) => n + h.rows.length, 0);
    return { ...f, hunks, rowCount, big: rowCount > BIG };
  });
  return { files, blocks };
});
const files = computed(() => diff.value.files);

const differences = computed(() => diff.value.blocks);
defineExpose({ differences });

const show = (f: { big: boolean; path: string }) => !f.big || opened.value.has(f.path);
const openIt = (f: { path: string }) => { opened.value = new Set([...opened.value, f.path]); };
const side = computed(() => props.side);
</script>

<template>
  <div class="diffview">
    <p v-if="!files.length" class="msg dim">Nothing to show.</p>

    <div v-for="f in files" :key="f.path" class="dfile">
      <div class="dfhead">
        <span class="cut">{{ f.path }}</span>
        <span v-if="f.created" class="dim small">new file</span>
        <span v-else-if="f.deleted" class="dim small">deleted</span>
        <span class="grow1" />
        <span class="small plus">+{{ f.added }}</span>
        <span class="small minus">&minus;{{ f.removed }}</span>
      </div>

      <p v-if="f.binary" class="msg dim">Binary file, not shown.</p>
      <p v-else-if="!f.hunks.length" class="msg dim">No changes inside this file.</p>
      <p v-else-if="!show(f)" class="msg dim">
        {{ f.rowCount }} lines.
        <button type="button" class="linkish" @click="openIt(f)">Show them</button>
      </p>

      <table v-else-if="side" class="dtab dsplit">
        <colgroup><col class="cnum"><col><col class="cnum"><col></colgroup>
        <tbody>
          <template v-for="(h, hi) in f.hunks" :key="hi">
            <tr class="dhunkrow"><td colspan="4">{{ h.header }}</td></tr>
            <tr v-for="(r, i) in h.rows" :key="i" :data-block="r.block">
              <td class="dn" :class="'g' + (r.left ? r.left.t : 'nil')">{{ r.left?.n }}</td>
              <td class="dc" :class="r.left ? r.left.t : 'nil'"><code v-html="r.lhtml" /></td>
              <td class="dn" :class="'g' + (r.right ? r.right.t : 'nil')">{{ r.right?.n }}</td>
              <td class="dc" :class="r.right ? r.right.t : 'nil'"><code v-html="r.rhtml" /></td>
            </tr>
          </template>
        </tbody>
      </table>

      <table v-else class="dtab duni">
        <colgroup><col class="cnum"><col class="cnum"><col></colgroup>
        <tbody>
          <template v-for="(h, hi) in f.hunks" :key="hi">
            <tr class="dhunkrow"><td colspan="3">{{ h.header }}</td></tr>
            <tr v-for="(r, i) in h.uni" :key="i">
              <td class="dn" :class="'g' + r.t">{{ r.n }}</td>
              <td class="dn" :class="'g' + r.t">{{ r.m }}</td>
              <td class="dc" :class="r.t"><code v-html="r.html" /></td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </div>
</template>
