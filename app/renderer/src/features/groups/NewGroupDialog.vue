<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseDialog from "../../shared/BaseDialog.vue";
import DatabaseFields from "../database/DatabaseFields.vue";
import FolderField from "./FolderField.vue";
import Icon from "../../shared/Icon.vue";
import { state, ui, createGroup, groupsHere } from "../../store.ts";
import { nameFrom } from "./groups.ts";
import { blankDatabase } from "../database/databases.ts";
import type { GroupType } from "../../../../types/settings.ts";

const TYPES: { id: GroupType; name: string; icon: string; what: string }[] = [
  { id: "shell", name: "Shell", icon: "shell", what: "Terminals, agents, servers and files" },
  { id: "database", name: "Database", icon: "database", what: "PostgreSQL, MariaDB, MySQL or MongoDB" },
];

const type = ref<GroupType>("shell");
const name = ref("");
const inside = ref("");           // the id of the group it goes in
const cwd = ref("");
let filled = "";                  // the name the last chosen folder gave
const form = ref(blankDatabase());
const password = ref("");
const error = ref("");
const busy = ref(false);
const first = ref<HTMLInputElement | null>(null);

// One level deep. A hidden one only when it was asked for by name.
const homes = computed(() => groupsHere().filter(g => !g.parent && (!g.hidden || g === ui.newGroup?.parent)));
const parent = computed(() => homes.value.find(g => g.id === inside.value) || null);

watch(() => ui.newGroup, async on => {
  password.value = "";
  if (!on) return;
  type.value = "shell"; name.value = cwd.value = error.value = filled = "";
  inside.value = on.parent?.id || "";
  form.value = blankDatabase();
  await nextTick();
  first.value?.focus();
});

watch([type, name, inside, form, password], () => { error.value = ""; }, { deep: true });

// A chosen folder names the group, unless you have typed a name of your own.
function chosen(dir: string) {
  if (name.value.trim() && name.value !== filled) return;
  name.value = filled = nameFrom(dir);
}

const close = () => { ui.newGroup = null; };

async function save() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const why = await createGroup({ name: name.value.trim(), parent: parent.value, type: type.value,
      cwd: cwd.value.trim(), form: form.value, password: password.value }, close);
    if (why) error.value = why;
  } finally { busy.value = false; }
}
</script>

<template>
  <BaseDialog keep id="newgroup" label="New group" :open="!!ui.newGroup" @close="close">
    <form method="dialog" @submit.prevent="save">
      <div class="dhead"><h2>New group</h2></div>
      <div class="dbody">
        <div class="gtypes" role="group" aria-label="What the group is for">
          <button v-for="t in TYPES" :key="t.id" type="button" class="plain" :aria-pressed="type === t.id" @click="type = t.id">
            <b><Icon :name="t.icon" />{{ t.name }}</b><span class="dim small">{{ t.what }}</span>
          </button>
        </div>
        <div class="srvform">
          <label class="fl">Name
            <input class="field" ref="first" v-model="name" autocomplete="off" autofocus>
          </label>
          <label class="fl">Inside
            <select class="field" v-model="inside">
              <option value="">Top level</option>
              <option v-for="g in homes" :key="g.id" :value="g.id">{{ g.name }}</option>
            </select>
          </label>
          <FolderField v-if="type === 'shell'" id="newgroupcwd" class="wide" label="Default folder" v-model="cwd" :start="parent?.cwd" @chosen="chosen"
                       :placeholder="parent?.cwd ? `The same as ${parent.name}: ${parent.cwd}` : '~/Projects/thing'" />
        </div>
        <p v-if="type === 'shell' && parent?.sandbox && state.sandboxAvailable" class="dim small" style="margin:-4px 0 12px">
          Its tabs run in the same sandbox as {{ parent.name }}. Its settings can change that.
        </p>
        <DatabaseFields v-if="type === 'database'" v-model="form" v-model:password="password" />
        <div class="dbend">
          <p v-if="error" class="brerr" role="alert">{{ error }}</p>
          <div class="acts">
            <button class="plain" type="button" @click="close">Cancel</button>
            <button class="solid" :disabled="busy">Create group</button>
          </div>
        </div>
      </div>
    </form>
  </BaseDialog>
</template>
