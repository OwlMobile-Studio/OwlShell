#!/usr/bin/env node
// Is there a newer database than the live tests run against? It only looks:
//   npm run db:versions
// What to do then is in test/helpers/images.ts.
const HUB = "https://hub.docker.com/v2/repositories/library";
// The tag of the newest version that is kept up for years. Every one of PostgreSQL is.
const KEPT = { postgres: "latest", mariadb: "lts", mysql: "lts", mongo: "latest" };

async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Docker Hub answered ${r.status} for ${url}`);
  return r.json();
}
const parts = v => v.split(".").map(Number);
const compare = (a, b) => { const [x, y] = [parts(a), parts(b)]; for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const lineOf = (repo, v) => v.split(".").slice(0, repo === "postgres" ? 1 : 2).join(".");
const last = list => list.sort(compare).at(-1);

// What is out of one database: each whole version with its digest.
async function out(repo, ending, pins) {
  const whole = v => v.endsWith(ending) && (repo === "postgres" ? /^\d+\.\d+$/ : /^\d+\.\d+\.\d+$/).test(v.slice(0, v.length - ending.length));
  const tags = `${HUB}/${repo}/tags`, name = KEPT[repo] === "latest" && ending ? ending.slice(1) : KEPT[repo] + ending, kept = await get(`${tags}/${name}`), all = new Map();
  const lists = await Promise.all([1, 2].map(page => get(`${tags}?page_size=100&ordering=last_updated&page=${page}${ending ? `&name=${ending.slice(1)}` : ""}`))
    // One that was not built for long is not among the last ones.
    .concat(pins.map(v => get(`${tags}?page_size=100&name=${lineOf(repo, v)}.`))));
  for (const { results } of lists) for (const t of results) if (whole(t.name)) all.set(t.name.slice(0, t.name.length - ending.length), t.digest);
  const newest = last([...all].filter(([, digest]) => digest === kept.digest).map(([v]) => v));
  if (!newest) throw new Error(`Docker Hub does not say which version of ${repo} is "${name}".`);
  return { all, newest };
}

async function look(product, pins) {
  const read = Object.entries(pins).map(([set, image]) => { const [, repo, version, ending = "", digest] = /^(\w+):([\d.]+)(-\w+)?@(.+)$/.exec(image); return { set, repo, version, ending, digest }; });
  const { all, newest } = await out(read[0].repo, read[0].ending, read.map(p => p.version));
  return read.map(({ set, repo, version, digest }) => {
    const patch = last([...all.keys()].filter(v => lineOf(repo, v) === lineOf(repo, version))), best = set === "newest" && compare(newest, version) > 0 ? newest : patch;
    const said = !patch ? "is not on Docker Hub any more" : compare(best, version) > 0 ? `${best} is out` : all.has(version) && all.get(version) !== digest ? "was built again, so its digest is another" : "up to date";
    return [product.padEnd(12), set.padEnd(8), version.padEnd(9), said].join(" ");
  });
}

(async () => {
  const { SETS, MONGOS } = await import("../test/helpers/images.ts");
  const found = await Promise.allSettled(Object.keys(SETS.newest).map(p => look(p, { newest: SETS.newest[p], older: SETS.older[p] })).concat(look("MongoDB", MONGOS)));
  for (const f of found) {
    if (f.status === "fulfilled") console.log(f.value.join("\n"));
    else { console.error(f.reason.message); process.exitCode = 1; }
  }
})();
