# Redis: the plan for step 11

**Status: on hold since 2026-12-26, nothing is built.** Still open is whether to build it at all, as Redis rarely needs a tool. The screens below are a sketch in words. If it goes on, they are drawn in `mockup/redis.html` before 11b begins.

**Goal:** a Database group for Redis, and for Valkey, which speaks the same language. It is as safe as the other engines, but does not look like them. Redis has no tables and no documents. It has keys, each with a type and perhaps a time to live, and they change while you look.

**Is it easier than MongoDB?** Yes, about two thirds of the work by our guess, but not everywhere.

| Easier | As hard, or harder |
|---|---|
| No query language, so no parser for SQL, filters or steps | Seven types, each with a view and an editor of its own |
| No schema, indexes, rules or comparing | A million keys without folders, and no way to ask for them in order |
| A small driver with no dependencies | Nothing is undone when a part of a save fails |
| Little to connect: host, port, password | One slow command stops the server for everybody |

## What was tried first
On 2026-12-26, with `@redis/client` 6.4.0 against Redis 8.12.2, Redis 6.2.24 and Valkey 9.1.5 in containers on this computer. The plan rests on this.

| Question | What happens | So |
|---|---|---|
| Do keys and values stay as they are? | As text, **no**: bytes that are not UTF-8 are lost. As `Buffer`, yes | Ask for bytes everywhere, names of keys too |
| Is a save all or nothing? | **No.** In a `MULTI` where the second of three commands fails, the first and third stay | Check the type of the key first, and never promise that it is taken back |
| Can one see that somebody changed a key? | `WATCH` does: `EXEC` then does nothing | Watch, read, compare, write. On a connection of its own, as a watch belongs to one |
| The key expires while you edit it | `EXEC` does nothing, and the key does not come back | Say that it expired, and offer to make it again |
| `SET` on a key with a time to live | **The time is gone**, and the key stays for ever | Always `KEEPTTL` |
| `HSET` on a field with a time of its own | That time is gone too. `HSETEX … KEEPTTL` keeps it | Use that where fields can expire. 6.2 has no such fields |
| `LSET` at 1, after somebody put one in front | **Another item is overwritten** | Compare the item that is there, under `WATCH` |
| `RENAME` to a name that is there | That key is replaced without a word | `RENAMENX` |
| Reading 1,000,000 names with `SCAN` | 0.4 to 0.75 s with `COUNT 1000`. No call took over 3 ms | Read the names in steps, and show them as they come |
| `KEYS` on the same | One call of 24 to 70 ms, and nobody else is answered meanwhile | Never used, and refused in the console |
| A search that finds nothing | 1,000 empty answers before the end | An empty answer is not the end. Say how far it is, and let it be stopped |
| Type, time and size of 500 keys | 5 to 7 ms, sent together | Ask only for the rows on screen |
| `HSCAN` with `COUNT 10` | A hash of 500 fields comes whole, one of 300,000 in tens | Expect more than was asked for |
| A text of 50 MB | `GETRANGE` gives the first 64 KB in 1 ms | `STRLEN` first, never a blind `GET` |
| Removing a big key | `DEL` of 300,000 fields held Redis up for 23 ms on 8 and 109 ms on 6.2, `UNLINK` for none | Always `UNLINK` |
| Does looking change anything? | `GET` makes a key count as just used, which decides what goes when memory is full. `CLIENT NO-TOUCH` stops that, but 6.2 does not have it | Switch it on, and say so on 6.2 |
| Does the server say what only reads? | Not well enough: `TOUCH` and `KEYS` count as reading, and `OBJECT` and `MEMORY` say nothing on 8 | A list of our own |
| A user with few rights | `SCAN` shows every name, also of keys they may not read. `INFO` and `CONFIG` can be refused | Say so at the key, and go on without the numbers |
| `DUMP` and `RESTORE` to another server | From 6.2 to 8 and Valkey: works. From 8 or Valkey 9 to any of the others: refused | Copy by type when it is refused |
| A backup | `redis-cli --rdb` works on all three. Putting it back means replacing a file on the server | Offer the backup, and not a restore of that file |
| A copy that only follows | `INFO` says so and names the other. Writing is refused with `READONLY` | As for MongoDB: say it, and editing is off |
| A cluster | `SELECT` is refused, and there is only database 0 | Say so. Clusters are 11h |
| Through a private socket | Works | SSH as for MongoDB, with `passage` |
| Memory of its process | About 93 MB | One process for each group, as now |

Not tried: a real cluster of several nodes, Sentinel, TLS, and Redis older than 6.2.

## The look: one screen that is alive
No tab for each key. You look at dozens of keys in a minute, so the group opens on one screen, **Keys**, and what you click is shown beside the list.

```
 shop / cache   Redis 8.12 · db0 ▾     1,204 ops/s   212 MB   98% hits        ● Live
┌───────────────────────────┬──────────────────────────────────────────────────────┐
│ ⌕ user:*          [types] │ session : 8f2a : cart        HASH   4 fields   312 B │
│ 412,000 of ~1,000,000  ■  │ ◔ 14:52 left     [ +1 h ] [ Keep for ever ] [ Set… ] │
├───────────────────────────┼──────────────────────────────────────────────────────┤
│ ▾ session        81,204 ▇ │  user      42                                        │
│   ▾ 8f2a              3   │  items     { 3 items }                          JSON │
│     # cart        14:52   │  total     129.50            ← was 119.50            │
│     " token       14:52   │  note      gift wrap                          ◔ 0:40 │
│ ▸ user          402,118 ▅ │                                                      │
│ ▸ queue               6   │                                      [ + Field ]     │
│   ≡ jobs            1,204 ├──────────────────────────────────────────────────────┤
│   ↓ top-sellers       100 │ 1 change   HSET session:8f2a:cart total 129.50  Save │
└───────────────────────────┴──────────────────────────────────────────────────────┘
 › TTL session:8f2a:cart                                              (integer) 892
```

**The key tree.** Names are split at `:` into folders, and the sign that splits them can be changed. It fills while the names are read, and says how many of about how many. Stop is always there. A mark shows the type, and a key that expires counts down in its row. The tree can be a flat list.

**Finding.** A plain word finds names that contain it, and `*` works as in Redis. What was read already is searched at once, and the server after that. Filter by type, or by *expires* and *never expires*.

**Each type looks like what it is**, not like a table:

| Type | View | What you do there |
|---|---|---|
| String | JSON as a tree, a number large with − and +, text, or bytes as hex. It chooses by itself, and you can choose another | Edit in the code editor |
| Hash | A card of fields, each with its own clock where it has one | Edit, add and remove a field |
| List | A queue between two ends, **head** and **tail** | Push and pop at either end, drag nothing |
| Set | Chips that wrap | Add, remove, *is this in it?* |
| Sorted set | A ranking: place, name, and a bar for the score | Change a score and see it move |
| Stream | A log in time, newest first, with its groups and what waits in them at the side | Add an entry. Reading never takes one from a group |
| JSON | The tree that documents have | Edit a value at its path |
| Any other | Its name, size and time, and no editor | |

**Time is on screen.** The time to live is a ring that empties. It turns amber in the last minute. When a key expires, it stays, greyed, with **Expired 0:12 ago**, so what you were reading does not vanish.

**Live.** A switch reads the key on screen again every second and marks what changed, with the old value beside it. Off at first. It never reads more than what is on screen, and pauses when the window is hidden or you have unsaved changes.

**The command line is part of the screen**, at the bottom, one line until you open it with Ctrl+J. It completes commands and names of keys, says what each part of a command is, and shows answers in the views above. A key in an answer can be clicked. Everything you do with the mouse shows its command, so you learn Redis by using it.

**Changes wait in a tray**, as commands, until you save. That is the rule of the other engines and it stays.

**The second screen, Server**, has three parts:
- **Now:** commands a second, memory, hits and misses, clients, as small moving lines. From `INFO` every 2 seconds, only while you look.
- **Where the memory goes:** a map of areas, one for each folder of keys, as large as what it takes. Click one to go in. It measures a sample and says so.
- **Slow commands:** the slow log, in plain words, with why each is slow where we know it.

**The keyboard:** arrows go through the tree and the key follows, `/` finds, `E` edits, `T` sets the time, `Delete` removes after asking.

The colours, buttons and dialogs are those of OwlShell. New is only what is in the middle.

## How it fits in
- **`Engine` gets `"redis"`, and first everything that means "MongoDB" by saying "not SQL" is put right.** `worker.ts` sends whatever is not SQL to `connectDocs`, and `native.ts` and `PickDatabases.vue` do the same in the window. It is the trap that MongoDB had with "not PostgreSQL". This is a commit of its own and changes nothing on screen.
- **A link and questions of its own**, `KeyLink` and `KeyAsk`, as `DocLink` and `DocAsk` are. `app/db/redis.ts` is the only file that knows the driver.
- **As they are:** the process, the lock, passwords, certificates, SSH, reconnecting, read-only, and the settings of agents.
- **Three connections:** one for reading, one for saving with `WATCH`, and one for the console, so that a slow command there does not hold up the screen.
- **Driver:** `@redis/client`, MIT, with no dependencies, 13 MB. The package `redis` only adds modules we do not need. It goes into `packaging/deb.js` in 11a, whose list has no name with an `@` yet.
- **The databases of a group are 0 to 15**, shown with how many keys each has. The empty ones are left out.

### Rules that hold in every part
1. **Nothing that can hold the server up.** No `KEYS`, no whole `HGETALL`, `SMEMBERS` or `LRANGE 0 -1` without knowing the size, no `MONITOR`.
2. **Read-only is a list of commands that we know**, checked in main. Whatever is not on it is refused by name. The best protection is still a user with `+@read`.
3. **No scripts** from the screens. In the console `EVAL` is refused in a read-only group and asks otherwise.
4. **A time to live is never lost by an edit.** If a change would lose one, it says so before.
5. **What was shown is what runs**, and nothing is called undone that is not.
6. **`FLUSHDB` and `FLUSHALL`** want the name of the group typed, and say how many keys go.

## The parts
Each can be used and committed by itself. The sizes compare with those in [mongodb.md](mongodb.md).

| Part | What you get | Size |
|---|---|---|
| 11a | "Not SQL" put right, connecting, and the databases with their number of keys | M |
| 11b | The key tree, finding, and a view for each type, to read | L |
| | **You could stop here: a safe browser** | |
| 11c | Changing: values, times, new keys, rename, remove, and the tray | L |
| 11d | The command line, with completion | M |
| | **Stop here and use it: a daily tool** | |
| 11e | Live, and the Server screen | M |
| 11f | Many keys at once: remove, set a time, export and import, copy to another group, backup | M |
| 11g | An agent that writes commands for you | S |
| 11h | Clusters and Sentinel | M |
| 11i | Users and their rights (`ACL`) | M |

**11a. Connect.** Host, port, password, and a user if there is one. No password at all is allowed. A pasted `redis://` or `rediss://` address fills the form in.
- Without a password, a server that wants one answers `NOAUTH`, and a wrong one is `WRONGPASS`. Each gets plain words.
- Valkey calls itself Redis 7.2.4 as well, so `server_name` is read first.
- Done when: Redis and Valkey connect directly, through SSH and with TLS, or say why; and every live test of the other engines passes as before.

**11b. Look.** The screen above, without the tray and the command line.
- `SCAN` can give a name twice, so names are kept once. It stops at 1,000,000 names and says so; a pattern goes further.
- Hashes, sets and sorted sets are read in steps, lists and sorted sets by place, strings by their first 64 KB.
- Done when: every type comes back byte for byte, names that are not text included; 1,000,000 keys fill the tree without the window hanging; and a list of 300,000 opens in the middle as fast as at the start.

**11c. Change.** The tray, and `WATCH` around every save.
- When somebody changed the same thing, nothing is written and both values are shown. `WATCH` notices any change of the key, so another field of a hash is compared first and is no reason to refuse.
- When the connection goes during a save, it says that it cannot tell.
- Done when: each line about `SET`, `HSET`, `LSET`, `RENAME`, `MULTI` and expiry in the table above has a test that somebody else writes at the same moment.

**11d. Command line.** One command at a time, quotes as `redis-cli` has them. What waits for ever, such as `BLPOP` and `SUBSCRIBE`, is refused at first. Commands that change something ask, unless you say not to for this group. What was typed is not written to disk, as with the scratchpad.

**11e. Live and Server.** As drawn. When `INFO` or `SLOWLOG` is refused, that part says which right is missing.

**11f. Many keys.** The keys are found and counted first, then the action runs in steps of 500 and can be stopped, and it says how many were done.
- Export is one file of JSON lines with the type, the time and the value, with bytes marked as such. It goes into any version, which `DUMP` does not.
- Copying tries `DUMP` and falls back to copying by type. Never over a key that is there unless you say so.

**11g. Agent.** It gets the shape of names (`session:*:cart`), types and counts. Names of keys often hold an e-mail address or a token, so whole names and values only come with the setting that lets it run. It writes into the command line and never presses Enter.

**11h. Clusters.** The names are read from each primary, and `SCAN` runs on each. A change to several keys can be on several servers, so it is said that they do not go together. Not through SSH, as for MongoDB.

**11i. Users.** What a user may do in plain words, and a check of one command on one key with `ACL DRYRUN` (Redis 7 and later). Changes are lost when the server starts again unless they are saved there, and Redis refuses to save when it has no ACL file. That is said before.

## Tests
- **Without Docker:** splitting names into a tree with 1,000,000 of them, reading a command with quotes, the list of what only reads, and what each edit sends.
- **With Docker:** Redis 8.12 and Valkey 9.1 as the newest, Redis 6.2 as the older, pinned in `images.ts`. The images take 150 to 225 MB, and start in a second.
- **All live tests of SQL and MongoDB again after 11a.**

## What could go wrong
| Risk | What is done about it |
|---|---|
| We slow down a server in use | Rule 1, and every screen that reads by itself stops when nobody looks |
| A key lives for ever because we edited it | Rule 4, with a test for each type |
| The new screen feels foreign in OwlShell | The mockup first, and only the middle is new |
| A name of a key that is not text breaks the tree | Bytes everywhere, shown as `\xff` |
| It grows without end | The two stops above |

## Not in it
Search and vector indexes, time series, writing Lua and functions, following Pub/Sub, changing the server's settings, and putting an `.rdb` file back.

## To decide
1. **Is it worth building?** Open. Redis rarely needs a tool, and `redis-cli` in a Shell group does for a quick look. If only a part is wanted, 11a and 11b are a browser that changes nothing.
2. **One screen, or a tab for each key?** Decided on 2026-12-26: one screen, with **Open in a tab** in the menu of a key for the few you want to keep.
3. **A cluster or Sentinel?** Decided on 2026-12-26: neither is in use, so 11h stays late.
4. **The oldest server?** Decided on 2026-12-26: 6.2.
5. **Does the command line come before Live?** Suggested: yes, as it makes up for every button that is still missing.
