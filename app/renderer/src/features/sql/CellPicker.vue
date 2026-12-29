<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../shared/Icon.vue";
import { choicesOf, dateKind, dayOf, fitting, monthOf, moved, nowAs, readMoment, withClock, withDay, type Clock, type Day } from "./dbdates.ts";
import type { DbColumn, Looked } from "../../../../types/db.ts";

// Under the box a cell is typed in: a calendar and a clock, the few values the
// column can hold, or the rows of the table it links to. The text in the box is what counts, and can always be
// typed instead.
const props = defineProps<{ column: DbColumn; text: string; none: boolean; unset: boolean; typing: boolean; anchor: HTMLElement;
  look?: (column: DbColumn, text: string | null, typed: boolean) => Promise<Looked | { error: string }> }>();
const emit = defineEmits<{ set: [text: string]; take: [value: string | null]; done: []; leave: [to: EventTarget | null] }>();
const kind = computed(() => dateKind(props.column));

// ---- one of a few, or a row of another table
interface Item { value: string | null; label?: string | null }
const all = computed(() => (kind.value ? null : choicesOf(props.column)));
const linked = computed(() => !kind.value && !all.value && !!props.column.fk && !!props.look);
const found = ref<(Looked & { text: string }) | null>(null), wrong = ref(""), busy = ref(false);
const list = computed<Item[]>(() => {
  if (all.value) return fitting(all.value, props.typing ? props.text : null).map(value => ({ value }));
  return linked.value ? [...found.value?.rows || [], ...(props.column.nullable && !props.typing && found.value ? [{ value: null }] : [])] : [];
});
const note = computed(() => (!linked.value ? "" : wrong.value ? wrong.value : !found.value ? "Looking\u2026" : found.value.slow ? "That takes too long in a table this large. Type more of it, or its key."
  : !found.value.rows.length ? (busy.value ? "Looking\u2026" : "No row has that.") : found.value.more ? "There are more. Type to find one." : ""));
let turn = 0, wait: ReturnType<typeof setTimeout> | undefined;
async function find() {
  const mine = ++turn, text = props.none || props.unset ? "" : props.text, r = await props.look!(props.column, text || null, props.typing);
  if (mine !== turn) return;
  busy.value = false;
  wrong.value = "error" in r ? r.error : "";
  found.value = "error" in r ? null : { ...r, text };
}
const later = () => { if (linked.value && props.typing) { busy.value = true; turn++; clearTimeout(wait); wait = setTimeout(find, 180); } };
if (linked.value) find();
onBeforeUnmount(() => { turn++; clearTimeout(wait); });

const pick = ref(-1);
// The one that Enter takes. A key that was typed in full is not made into
// another one that only looks like it, and neither is anything while the rows
// are still those of the text before.
function aim() {
  const at = props.unset ? -1 : list.value.findIndex(x => x.value === (props.none ? null : props.text));
  const key = linked.value && (found.value?.text !== props.text || (props.column.kind === "number" && /^-?\d+$/.test(props.text)));
  pick.value = at < 0 && props.typing && props.text && list.value.length && !key ? 0 : at;
}
aim();
// The box tells of the first letter in two steps, so of each by itself.
watch([() => props.text, () => props.typing], () => { aim(); later(); });
watch([() => props.none, list], aim);

// ---- a day and a time
const at = computed(() => readMoment(props.text)), today = dayOf(new Date());
const month = ref({ y: at.value?.day?.y ?? today.y, m: at.value?.day?.m ?? today.m });
watch(() => at.value?.day, d => { if (d) month.value = { y: d.y, m: d.m }; });
const days = computed(() => monthOf(month.value.y, month.value.m));
const title = computed(() => `${new Date(2000, month.value.m - 1, 1).toLocaleDateString("en", { month: "long" })} ${month.value.y}`);
const same = (a: Day | null | undefined, b: Day) => !!a && a.y === b.y && a.m === b.m && a.d === b.d;
const go = (by: number) => { month.value = moved(month.value.y, month.value.m, by); };
const PARTS = [["h", "Hour", 23], ["mi", "Minute", 59], ["s", "Second", 59]] as const;
const said = (part: keyof Clock) => (at.value?.clock ? String(at.value.clock[part]).padStart(2, "0") : "");
function clock(field: HTMLInputElement) {
  const part = field.name as keyof Clock, n = Number(field.value);
  if (!kind.value || field.value === said(part)) return;
  if (field.value === "" || !Number.isInteger(n) || n < 0 || n > Number(field.max)) { field.value = said(part); return; }
  emit("set", withClock(props.text, kind.value, { h: 0, mi: 0, s: 0, ...at.value?.clock, [part]: n }));
}

// A number that was typed is only told of when you leave its field.
function done() {
  const f = document.activeElement;
  if (f instanceof HTMLInputElement && box.value?.contains(f)) clock(f);
  emit("done");
}

// ---- where it is: under the box, or over it where there is no room
const box = ref<HTMLElement | null>(null);
const place = ref<{ left: string; top: string; visibility: "hidden" | "visible" }>({ left: "0", top: "0", visibility: "hidden" });
function put() {
  const b = box.value;
  if (!b) return;
  const a = props.anchor.getBoundingClientRect(), w = b.offsetWidth, h = b.offsetHeight, below = a.bottom + 4;
  place.value = { left: `${Math.max(6, Math.min(a.left, innerWidth - w - 6))}px`, top: `${below + h > innerHeight - 4 && a.top - h - 4 > 0 ? a.top - h - 4 : below}px`, visibility: "visible" };
}
const seen = () => nextTick(() => box.value?.querySelector(".on")?.scrollIntoView({ block: "nearest" }));
const scrolled = (e: Event) => { if (!box.value?.contains(e.target as Node)) put(); };
onMounted(() => { put(); seen(); addEventListener("scroll", scrolled, true); addEventListener("resize", put); });
onBeforeUnmount(() => { removeEventListener("scroll", scrolled, true); removeEventListener("resize", put); });
watch([list, note], () => nextTick(put));

// From the box, before it looks at the key itself. Answers whether that was all.
function key(e: KeyboardEvent): boolean {
  if (kind.value || !list.value.length) return false;
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step) { pick.value = pick.value < 0 ? (step > 0 ? 0 : list.value.length - 1) : (pick.value + step + list.value.length) % list.value.length; seen(); return true; }
  // The box goes on with what is in it, which is then this one.
  if ((e.key === "Enter" || e.key === "Tab") && pick.value >= 0) emit("take", list.value[pick.value].value);
  return false;
}
// In here, where the numbers can be typed.
function inside(e: KeyboardEvent) {
  e.stopPropagation();
  if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); done(); }
  else if (e.key === "Escape") { e.preventDefault(); emit("leave", props.anchor); }
}
function choose(v: string | null) { emit("take", v); emit("done"); }
defineExpose({ key, has: (n: EventTarget | null) => n instanceof Node && !!box.value?.contains(n) });
</script>

<template>
  <Teleport to="body">
    <div v-if="kind || list.length || note" ref="box" :class="kind ? 'datepick' : ['suggests cellpick', { linked }]" :style="place" :role="kind ? 'group' : 'listbox'" :aria-label="`Values for ${column.name}`"
         @mousedown="($event.target as Element).closest('input') || $event.preventDefault()" @keydown="inside" @focusout="emit('leave', $event.relatedTarget)">
      <template v-if="kind">
        <template v-if="kind !== 'time'">
          <div class="dphead">
            <button type="button" tabindex="-1" class="icon" title="A year back" aria-label="A year back" @click="go(-12)">&laquo;</button>
            <button type="button" tabindex="-1" class="icon" title="A month back" aria-label="A month back" @click="go(-1)">&lsaquo;</button>
            <b aria-live="polite">{{ title }}</b>
            <button type="button" tabindex="-1" class="icon" title="A month on" aria-label="A month on" @click="go(1)">&rsaquo;</button>
            <button type="button" tabindex="-1" class="icon" title="A year on" aria-label="A year on" @click="go(12)">&raquo;</button>
          </div>
          <div class="dpdays">
            <span v-for="d in ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']" :key="d" class="dim">{{ d }}</span>
            <button v-for="(d, i) in days" :key="i" type="button" tabindex="-1" :class="{ off: d.m !== month.m, on: same(at?.day, d), today: same(today, d) }"
                    :aria-pressed="same(at?.day, d)" :aria-label="`${d.y}-${d.m}-${d.d}`" @click="emit('set', withDay(text, kind, d))" @dblclick="emit('done')">{{ d.d }}</button>
          </div>
        </template>
        <div class="dpfoot">
          <template v-if="kind !== 'date'">
            <template v-for="([part, name, max], i) in PARTS" :key="part">
              <span v-if="i" class="dim">:</span>
              <input class="field" type="number" min="0" :max="max" :aria-label="name" :title="name" placeholder="00"
                     :name="part" :value="said(part)" @change="clock($event.target as HTMLInputElement)">
            </template>
            <span v-if="at?.zone" class="dim small" title="The time zone it is written in">{{ at.zone }}</span>
          </template>
          <span class="grow1" />
          <button type="button" tabindex="-1" class="plain" title="By the clock of this computer" @click="emit('set', nowAs(kind, column.type))">{{ kind === "date" ? "Today" : "Now" }}</button>
          <button type="button" tabindex="-1" class="plain" title="Keep it (Enter)" aria-label="Keep it" @click="done"><Icon name="done" /></button>
        </div>
      </template>
      <template v-else>
        <div v-for="(x, i) in list" :key="i" role="option" :aria-selected="i === pick" :class="{ on: i === pick }" @click="choose(x.value)">
          <span class="cut mono" :class="{ null: x.value === null }">{{ x.value === null ? "NULL" : x.value === "" ? "(empty)" : x.value }}</span>
          <span v-if="x.label" class="cut">{{ x.label.replace(/\s+/g, " ") }}</span>
        </div>
        <p v-if="note" class="dim small" role="status">{{ note }}</p>
      </template>
    </div>
  </Teleport>
</template>
