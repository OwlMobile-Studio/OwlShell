// Choosing another place: a connection, a database of it and a schema. Each
// choice reads what there is to choose from next.
import { computed, reactive, ref, watch } from "vue";
import { databaseOf, sqlOf } from "./store/databases.ts";
import { state, ui } from "../../shared/store/state.ts";
import type { DbObject, DocObject, SchemaAt } from "../../../../types/db.ts";
import type { LocalGroup } from "../../../../types/state.ts";

export const NEW = "\0new";           // instead of a database: one that the copy makes. No name has this in it
export type Pick = ReturnType<typeof usePick>;
// `from` is what it is chosen for, while that is asked. `writable` leaves out groups that are read-only.
// `docs` is for MongoDB: its groups only, and collections in the place of schemas and what is in them.
export function usePick(from: () => (Omit<SchemaAt, "group"> & { group: LocalGroup }) | null, { writable = false, docs = false } = {}) {
  const dbOf = docs ? databaseOf : sqlOf, collections = ref<DocObject[]>([]);
  const fresh = ref(""), named = ref("public"), group = ref(""), database = ref(""), schema = ref(""), schemas = ref<string[]>([]), objects = ref<DbObject[]>([]), error = ref(""), busy = ref(false);
  const groups = computed(() => state.groups.filter((g): g is LocalGroup => g.device === undefined && (docs ? databaseOf(g)?.engine === "mongodb" : !!sqlOf(g))));
  const off = (g: LocalGroup) => writable && !!dbOf(g)?.readOnly;
  const other = computed(() => groups.value.find(g => g.id === group.value) || null), db = computed(() => dbOf(other.value));
  const since = computed(() => (db.value?.link?.open ? db.value.link.since : null));
  const isNew = computed(() => database.value === NEW);
  const at = computed((): SchemaAt | null => (isNew.value ? (since.value !== null && fresh.value.trim() && (db.value?.engine !== "postgres" || named.value.trim()) ? { group: group.value, database: fresh.value.trim(), schema: db.value?.engine === "postgres" ? named.value.trim() : fresh.value.trim() } : null) : since.value !== null && schema.value && !busy.value && !error.value ? { group: group.value, database: database.value, schema: schema.value } : null));
  const itself = computed(() => { const x = from(); return !!x && group.value === x.group.id && database.value === x.database && schema.value === x.schema; });

  watch(from, x => { if (x) group.value = groups.value.find(g => g !== x.group && !off(g))?.id || x.group.id; });
  let turn = 0;                      // leaves out an answer that came too late
  const round = ref(0);              // so that the same one is read again when this opens again
  const read = async <T extends object>(ask: () => Promise<({ error: string } | { locked: true } | (T & { error?: undefined }))>): Promise<T | null> => {
    const mine = ++turn;
    busy.value = true;
    const r = await ask();
    if (mine !== turn) return null;
    busy.value = false;
    if ("locked" in r) return null;
    if (r.error !== undefined) { error.value = r.error; return null; }
    return r as T;
  };
  watch([from, group, since], () => {
    database.value = schema.value = error.value = "";
    schemas.value = []; objects.value = [];
    turn++; round.value++;
    busy.value = false;
    const x = from(), all = db.value?.databases || [];
    if (x && since.value !== null) database.value = all.includes(x.database) ? x.database : all[0] || "";
  });
  watch([database, round], async ([d]) => {
    schema.value = error.value = "";
    schemas.value = []; objects.value = []; collections.value = [];
    const g = other.value, x = from();
    if (!d || !g || !x) return;
    if (d === NEW) {                 // nothing to read, and what is on its way is of another one
      turn++;
      busy.value = false;
      fresh.value = db.value?.databases.includes(x.database) ? `${x.database}_copy` : x.database;
      // Its tables stay in the schema they are in. MariaDB and MySQL have none.
      named.value = sqlOf(x.group)?.engine === "postgres" ? x.schema : "public";
      return;
    }
    if (docs) {
      const c = await read(() => window.owl.databases.collections(g.id, d));
      if (c) { collections.value = c.collections; schema.value = d; }
      return;
    }
    const r = await read(() => window.owl.databases.schemas(g.id, d));
    if (!r) return;
    schemas.value = r.schemas.map(y => y.name);
    schema.value = [x.schema, "public"].find(n => schemas.value.includes(n)) || r.schemas.find(y => y.shown)?.name || schemas.value[0] || "";
  });
  watch(schema, async name => {
    objects.value = [];
    const g = other.value;
    if (name && g && !docs) objects.value = (await read(() => window.owl.databases.objects(g.id, database.value, name)))?.objects || [];
  });
  return reactive({ fresh, named, isNew, writable, group, database, schema, schemas, objects, collections, error, busy, groups, off, other, db, since, at, itself, link: computed(() => (other.value ? ui.links[other.value.id] : undefined)), from: computed(() => from()?.group || null) });
}
