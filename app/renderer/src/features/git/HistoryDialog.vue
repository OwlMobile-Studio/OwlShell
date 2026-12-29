<script setup lang="ts">
import { ref, watch, computed } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import FileIcon from "../files/FileIcon.vue";
import { ui } from "../../store.ts";
import type { Commit } from "../../../../types/ipc.ts";

// { group, branch, folder }
const target = computed(() => ui.history);

interface Changed { path: string; code: string; untracked?: boolean }

const commits = ref<Commit[]>([]);
// The entry that is not a commit: everything changed but not committed. For
// reading over work an agent has just done, this is the view that matters,
// so it sits at the top and opens first.
const WORKING = { working: true as const, subject: "Uncommitted changes", hash: "" };
const working = ref<{ files: Changed[] } | null>(null);       // once status is known
const picked = ref<(Commit & { working?: undefined }) | typeof WORKING | null>(null);   // the commit being read
const detail = ref<{ subject: string; body: string; files: Changed[] } | null>(null);   // its files, author, message
const error = ref("");
const busy = ref(false);
const more = ref(false);

async function load() {
  const t = target.value;
  if (!t) return;
  busy.value = true; error.value = "";
  commits.value = []; picked.value = null; detail.value = null;
  const [r, inf] = await Promise.all([
    window.owl.git.history(t.group, { limit: 120 }),
    window.owl.git.info(t.group),
  ]);
  busy.value = false;
  if (r.error !== undefined) { error.value = r.error; return; }
  commits.value = r.commits;
  more.value = r.more;

  const st = "status" in inf ? inf.status : {};
  const files = Object.keys(st).sort().map(p => ({
    path: p, code: st[p].trim() === "??" ? "U" : st[p].trim().replace(/[^A-Z]/g, "")[0] || "M",
    untracked: st[p].trim() === "??",
  }));
  working.value = files.length ? { files } : null;

  if (working.value) openWorking();
  else if (commits.value.length) openCommit(commits.value[0]);
}

function openWorking() {
  if (!working.value) return;
  picked.value = WORKING; error.value = "";
  detail.value = { subject: "Uncommitted changes", body: "", files: working.value.files };
}

async function openCommit(c: Commit) {
  const t = target.value;
  if (!t) return;
  picked.value = c; busy.value = true; error.value = "";
  const d = await window.owl.git.commit(t.group, c.hash);
  busy.value = false;
  if (d.error !== undefined) { error.value = d.error; detail.value = null; return; }
  detail.value = d;
}

async function loadMore() {
  const t = target.value;
  if (!t) return;
  busy.value = true;
  const r = await window.owl.git.history(t.group, { limit: 120, skip: commits.value.length });
  busy.value = false;
  if (r.error !== undefined) return;
  commits.value = commits.value.concat(r.commits);
  more.value = r.more;
}

watch(target, t => { if (t) load(); }, { immediate: true });

const WHAT: Record<string, string> = { A: "added", M: "changed", D: "deleted", R: "renamed", C: "copied", U: "not in git yet", X: "in conflict" };
// Git writes both a new file and a merge conflict with a U; only the first is new.
const kind = (f: Changed) => (f.code === "U" && !f.untracked ? "X" : f.code);

// Folders folded away in the list, by path. Every commit starts unfolded.
const folded = ref(new Set<string>());
watch(detail, () => { folded.value = new Set(); });
function fold(dir: string) {
  const s = new Set(folded.value);
  if (!s.delete(dir)) s.add(dir);
  folded.value = s;
}

// Files grouped by the folder they are in, the way a change actually reads:
// four files in two folders, not four paths to compare character by character.
const grouped = computed(() => {
  const files = detail.value?.files || [];
  const dirs = new Map<string, (Changed & { name: string })[]>();
  for (const f of files) {
    // A folder git has never seen is listed as one entry, "docs/": the slash
    // at its end is part of its name, not where the name starts.
    const at = f.path.replace(/\/$/, "").lastIndexOf("/");
    const dir = at < 0 ? "" : f.path.slice(0, at);
    const items = dirs.get(dir) || [];
    dirs.set(dir, items);
    items.push({ ...f, name: at < 0 ? f.path : f.path.slice(at + 1) });
  }
  return [...dirs.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dir, items]) => ({ dir, items }));
});

// Every diff opens in a window of its own -- this dialog shows none -- so the
// log stays where it is and the two can be read side by side, or on another
// screen. Pass no file to open the whole change from its first file.
function openInWindow(f: Changed | null) {
  const files = detail.value?.files || [];
  const p = picked.value, t = target.value;
  if (!files.length || !p || !t) return;
  window.owl.diff.open({
    group: t.group,
    hash: p.working ? null : p.hash,
    label: p.working ? "Uncommitted changes" : `${p.short}  ${p.subject}`,
    leftLabel: p.working ? "Last commit" : `${p.short}~1`,
    rightLabel: p.working ? "Working tree" : p.short,
    files: files.map(x => ({ path: x.path, code: x.code })),
    index: f ? Math.max(0, files.findIndex(x => x.path === f.path)) : 0,
  });
}
const close = () => { ui.history = null; };
</script>

<template>
  <BaseDialog id="histdlg" label="Repository history" :open="!!ui.history" @close="close">
    <form method="dialog" @submit.prevent>
      <div class="dhead">
        <h2 class="cut">History</h2>
        <span v-if="target?.branch" class="pill">{{ target.branch }}</span>
        <span class="grow1" />
      </div>

      <div class="dbody histbody">
        <div class="gitside">
          <button v-if="working" type="button" class="gitc work"
                  :class="{ on: picked?.working }" @click="openWorking">
            <span class="cut">Uncommitted changes</span>
            <span class="dim small">{{ working.files.length }} file{{ working.files.length === 1 ? "" : "s" }} · not committed</span>
          </button>
          <button v-for="c in commits" :key="c.hash" type="button" class="gitc"
                  :class="{ on: picked?.hash === c.hash }" @click="openCommit(c)">
            <span class="cut">{{ c.subject }}</span>
            <span class="dim small">{{ c.short }} · {{ c.who }} · {{ c.when }}</span>
          </button>
          <button v-if="more" type="button" class="gitc dim" @click="loadMore">Load older commits</button>
          <p v-if="!commits.length && !busy" class="dim small pad">No commits here yet.</p>
        </div>

        <div class="histfiles">
          <template v-if="detail">
            <p class="histmsg">{{ detail.subject }}</p>
            <p v-if="detail.body" class="dim small histbody-text">{{ detail.body }}</p>
          </template>
          <p v-else-if="!busy" class="dim small pad">Pick a commit.</p>
        </div>

        <div class="gitmain histlist">
          <p v-if="error" class="msg">{{ error }}</p>
          <p v-else-if="busy" class="msg dim">Loading&hellip;</p>
          <template v-else-if="detail">
            <button type="button" class="ftrow" @click="openInWindow(null)"
                    title="Open every change in a diff window">
              <span class="cut">{{ picked?.working ? "Everything not committed" : "Everything in this commit" }}</span>
              <span class="ftcount">{{ detail.files.length }} file{{ detail.files.length === 1 ? "" : "s" }}</span>
            </button>

            <template v-for="g in grouped" :key="g.dir">
              <button type="button" class="ftrow ftdir" :title="g.dir || 'Top folder'"
                      :aria-expanded="!folded.has(g.dir)" @click="fold(g.dir)">
                <svg viewBox="0 0 16 16" class="ftchev" aria-hidden="true"><path d="M5.5 3.5L10 8l-4.5 4.5" /></svg>
                <svg viewBox="0 0 16 16" class="fpicon" aria-hidden="true"><path d="M2 12.5v-9h4l1.5 2H14v7z" /></svg>
                <span class="cut">{{ g.dir || "." }}</span>
                <span class="ftcount">{{ g.items.length }} file{{ g.items.length === 1 ? "" : "s" }}</span>
              </button>
              <template v-if="!folded.has(g.dir)">
                <!-- The colour says what happened to the file; the words are for
                     the tooltip and for anyone who cannot go by the colour. -->
                <button v-for="f in g.items" :key="f.path" type="button"
                        class="ftrow ftfile" :class="'c' + kind(f)" @click="openInWindow(f)"
                        :title="`${f.path} \u2014 ${WHAT[kind(f)] || f.code}`"
                        :aria-label="`${f.name}, ${WHAT[kind(f)] || f.code}`">
                  <FileIcon :name="f.name" />
                  <span class="cut">{{ f.name }}</span>
                </button>
              </template>
            </template>
          </template>
        </div>
      </div>

      <div class="acts">
        <span class="grow1" />
        <button type="button" class="solid" @click="close">Close</button>
      </div>
    </form>
  </BaseDialog>
</template>
