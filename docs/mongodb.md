# MongoDB: the plan for step 9

**Status: all of it, 9a to 9m, is built: it connects, lists what there is, shows documents and their fields, suggests what to type, takes a `SELECT`, changes documents, aggregates step by step, has an agent beside it, changes indexes, rules and collections, exports, imports, backs up and restores, follows a replica set or cluster, copies collections to another group or database, compares how they are made, and shows and changes users and roles.** This replaces the short step 9 in [group-types.md](group-types.md) and [group-types-build.md](group-types-build.md). The look is settled in `mockup/database.html` (`#mongo` and the screens after it), except where this says otherwise.

**Goal:** a Database group for MongoDB that is as safe as the ones for SQL. A value never changes its type by itself, what will run is shown first, and nobody else's change is overwritten unseen.

## What was tried first
On 2026-12-26, with the driver `mongodb` 8.0.0 against MongoDB 7.0.50 and 9.0.9 in containers. The plan rests on this.

| Question | What happens | So |
|---|---|---|
| Does the driver keep a document as it is? | **No.** Fields `b, 10, 2` come back as `2, 10, b`, as JavaScript puts names that are numbers first. By default 5 (int) and 5.0 (double) also become the same | Ask for `raw` and read the bytes ourselves |
| Can we write it back exactly? | Yes. A `Map` keeps the order, and with every type kept the bytes are the same | Send a `Map`, never a plain object |
| Can one see that somebody changed a value? | Comparing in the server takes 5 and 5.0 for equal, a missing field for null, and a list for one of its items | Compare the bytes on our side, and guard the write as well |
| `$set` on a field called `a.b` | Says it worked, and makes a new field `a` with `b` inside. The real one stays | Never use `$set` for names with a dot or a `$` |
| A transaction on a server that stands alone | Refused, with code 20 | Know it from `hello` before Save, and say so |
| A guard that fails inside a transaction | The change before it is taken back | Same promise as on PostgreSQL |
| A certificate that you trusted yourself | Works with our own `tlsOptions`, and is refused without | Nothing new to build |
| Through a socket of ours, for SSH | Works | Use what `relay.ts` does. TLS is from the first byte here, so it is simpler |
| A replica set by an address its members do not know | Works only with `directConnection` | Always use it for one host |
| Stopping a slow query | Dropping it here can leave it running on the server. `killOp` ends it, also for a user with only `read` | Mark each query with a comment, find it, end it |
| Is an index used? | `explain("queryPlanner")` says so without running the query | Show it beside every find |
| A user with few rights | Sees only their own databases and collections. May be refused the indexes | Say so there, and go on |
| `$where` in a filter | Runs JavaScript on the server, and cannot be counted | Refuse it |
| Memory of its process | About 73 MB idle, as for the others | One process for each group, as now |

**MongoDB 8 and 9 do not start on this computer.** They refuse Linux 6.19 to 7.0.13 ([SERVER-121912](https://jira.mongodb.org/browse/SERVER-121912)), and this one has 7.0.0. 7.0.50 does start. With `GLIBC_TUNABLES=glibc.pthread.rseq=1` 9.0.9 starts too. That is good enough for a test container, and not advice for a real server. It has nothing to do with connecting to a server elsewhere.

## How it fits in
- **A new engine, beside the SQL ones and not inside them.** `Engine` becomes `SqlEngine | "mongodb"`. Everything that makes SQL takes a `SqlEngine`, so TypeScript points at each place that has to choose. This comes first and changes nothing you can see.
- **The process, the lock, passwords, certificates, SSH, reconnecting and read-only stay as they are.** In `worker.ts` a MongoDB group gets a `DocPlace` for each database instead of a `Place`, with questions of its own (`DocAsk`). None of `Link` is bent to fit.
- **`app/db/bson.ts`** reads bytes into fields in their order, each value with its type, and writes them back. It is pure, and tested against the driver's own `bson`. The window gets this and never a driver's object, so it cannot lose a type by accident.
- **`app/db/mongosh.ts`** reads and writes what you type: `{ price: { $gt: 50 } }`, `ObjectId("…")`, `ISODate("…")`, `NumberLong("…")`, `/x/i`. It never runs it. An error says at which character. A bare `5` is an int and `5.0` a double. When a value is written out, a type that could be mistaken is always named.
- **Several databases:** as for the others. The list has only those you choose, and a tab belongs to its database.
- **Driver:** `mongodb`, 12 packages and 8 MB, no native code. All of them go into `packaging/deb.js` in the first part, or the installed app breaks.

### Rules that hold in every part
1. **Read-only is ours to keep.** MongoDB has no transaction that can only read. The window never sends a command, only a filter, sort, fields or steps, and main builds the command. `$out` and `$merge` are looked for at every depth. The best protection is still a user with the role `read`, and the form says so.
2. **No code runs**, neither here nor on the server: `$where`, `$function` and `$accumulator` are refused by name.
3. **Every find has a limit**, a time limit and a comment.
4. **A document can be 16 MB.** Long texts, big lists and bytes are cut in the list and asked for when opened, as in tables now.
5. **What was shown is what runs**: made once in main, kept by a number, as for rows.

## The parts
Each can be used and committed by itself. Sizes are against each other: M is about the size of users and rights.

| Part | What you get | Screens | Size |
|---|---|---|---|
| 9a | The engine apart from SQL, connecting, and the list of collections | `mongoconnect` | M |
| 9b | Documents: list, grid, filter, sort, fields to show, pages | `mongo` `mongogrid` `mongofind` | L |
| 9c | Which fields there are, and completion while you type | `mongofields` | M |
| 9k | A `SELECT` in SQL, turned into a find. It comes here; the letter is only its name | to be drawn | M |
| | **You could stop here: a safe browser** | | |
| 9d | Edit, add, copy and delete documents | `mongoedit` `mongojson` `mongosave` | L |
| 9e | Aggregation, step by step, and `GROUP BY` in SQL | `mongoagg` `mongoresult` | M |
| 9f | An agent that writes filters and steps for you | as `agent` `agentrun` | M |
| | **Stop here and use it: a daily tool, with help for the queries** | | |
| 9g | Indexes, rules, new and dropped collections | `mongoindexes` `mongoindex` `mongorules` `mongonew` | M |
| 9h | Export and import, backup and restore | none was drawn | M |
| 9i | Clusters: several members, and `mongodb+srv://` | `mongoconnect` | M |
| 9j | Copy collections to another MongoDB group or database | `mongocopy` `mongocopydocs` `mongocopyall` | M |
| 9l | Compare how collections are made, and make them the same | `mongocompare` `mongocompared` `mongoapply` | S |
| 9m | Users and roles | `mongouser` `mongousernew` `mongousersave` `mongorole` `mongouserdrop` `mongousernone` | L |

**9a. Connect.** Host, port, user, password, and the database that holds the user (`admin` unless you say so). No user at all is allowed, as MongoDB can be without one.
- Pasting an address fills the form in. The password in it goes to the saved ones and is taken out of the field at once. Options it does not know are named, not dropped in silence. `+srv` says that it comes in 9i.
- One host, always `directConnection`, through SSH too. A member that is only a copy says so and which one is the primary, and editing is off.
- The list has collections, time series and views, and leaves out `system.*`.
- Done when: a server alone, one in a replica set, TLS with a certificate you trusted, SSH, a wrong password and a user with one collection each connect or say why, and the SQL engines pass all their tests as before.

As it was built:
- `app/db/mongo.ts` is the only file that knows the driver. It has a link and questions of its own (`DocLink`, `DocAsk`), and `Connections.docs` asks them. `Connections.ask` refuses a MongoDB group.
- **SSH is a private socket.** The driver opens connections by itself and only by an address, so it gets a socket in a folder that only you can open. Its name has to end in `.sock`, or the driver takes it for a host. TLS still checks the name you typed.
- **Whether a member is a copy is read when it connects.** When the set chooses another primary after that, the note is wrong until you connect again. It has to be followed from 9d on, where editing depends on it.
- Without a user it asks for the list of databases before it says "connected", as a server that wants a user lets anybody connect.
- An address with several servers was refused, as `+srv` was, until 9i.

**9b. Documents.** A list where nested fields unfold, or a grid that tells **missing** from null.
- Order is by `_id` when nothing else is chosen, and `_id` is added to every sort, so a page never repeats or misses one. Going to the next page by `_id` starts after the last one instead of `skip`, which gets slower with every page.
- The number beside a collection is the server's guess, with `~`. Counting is asked for, and can be stopped.
- The command is shown as `mongosh` has it, to copy, with the index it uses or **No index: reads everything**.
- Done when: every type comes back byte for byte, names with dots, `$` and only digits included; a slow find is stopped on the server too; and 200,000 documents page as fast at the end as at the start by `_id`.

As it was built:
- `mongofind.ts` makes every command out of the text of a filter, fields and a sort. `docplace.ts` runs them, one for each tab. The window gets a `DocNode`: text and types, and never an object of the driver.
- **The next page asks `$expr: { $gt: ["$_id", …] }`**, and not `{ _id: { $gt: … } }`, which finds only an `_id` of the same type as the last one. It uses the index on 7.0 and 9.0. A page that was not come to by the ones before it uses `skip`, and so does one with a sort of your own.
- **A view and a time series use `skip`**, and get no sort by `_id`. A view can have one twice, and in a time series sorting by it reads everything.
- **Whether an index helps is told by its bounds.** A filter without one still goes along the index of `_id`, from one end to the other.
- A page holds 48 MB at most. What does not fit begins the next one, so nothing is left out.
- Stopping looks for the comment in `$currentOp` and ends it with `killOp`, also when the tab asks for something else, and when it closes.
- `null` and a missing field are told apart in "Show documents with this" too: `{ $type: "null" }`.
- A tab that is kept has only its name in the settings, and not what you asked.

**9c. Fields.** From a sample of 1,000: types, how many have it, some values. A field with more than one type is pointed out. It says that it is a sample, and is asked for, never done by itself.

**Completion** comes with it, as both need to know the fields. The query language is hard to remember, so it suggests what fits **where the cursor is**:

| Where | What is suggested |
|---|---|
| A name in Filter, Sort or Fields | The fields, nested ones as `address.city`, each with its type |
| After a field, inside `{ }` | `$gt`, `$in`, `$exists` and the like, each with a few words on what it does. The ones that suit the type come first |
| At the start of a filter | `$and`, `$or`, `$nor`, `$expr` |
| A value | What the type needs: `ObjectId("")`, `ISODate("")`, `true` and `false` |
| In Sort and Fields | `1` and `-1`, or `1` and `0`, with what they mean |
| A step of an aggregation (9e) | The steps, with their shape filled in; inside one, its own words, `"$field"`, and the names of collections in `$lookup` |

- **The same editor as for SQL**: `CodeEditor.vue`, our own, with other colours. SQL has the list of suggestions already, and what to suggest is given to it from outside (`suggest`), so only that part is new here.
- What fits is worked out by `mongosuggest.ts` in the window, which reads a filter that is not finished yet. `mongosh.ts` could not do it: it needs the driver, and it stops at the first mistake. It is pure, so it is tested without a window.
- The fields are those of the documents on screen, and of the sample once it was read. Typing never asks the server for anything.
- It opens while you type a name and with Ctrl+Space. Enter or Tab takes one, Escape closes it, and Ctrl+Enter always runs. Brackets and quotes are closed for you.
- What is refused, such as `$where`, is not suggested.
- Done when: each row of the table works with a filter that is half written, in quotes or not, and with a field called `a.b` or `first name`; and one Ctrl+Z takes back what was put in.

As it was built:
- `mongofields.ts` counts the fields of a sample from `$sample`. A field of an object in a list is counted as `items.price`, as MongoDB finds it.
- **A field called `a.b` cannot be asked for by its name**: MongoDB takes that for a `b` in an `a`. What is put in for it uses `$getField`, and in Sort and Fields it is not suggested.
- The three fields are `MongoField.vue`, the editor on one line. Enter runs, Shift+Enter begins a line, and it grows with what you paste.
- Values that were in the sample are suggested too, so they are on screen while you type. They stay in the window.

**9k. SQL.** For who knows SQL better than MongoDB: type `select id, name from users`, see what it becomes, and run that. Only the basics, and only reading.

```js
db.users.find({}, { id: 1, name: 1, _id: 0 })
```

| SQL | MongoDB | When |
|---|---|---|
| `SELECT a, b`, `*`, `AS` | The fields to show | 9k |
| `WHERE` with `=` `<>` `<` `<=` `>` `>=`, `AND` `OR` `NOT`, `IN`, `BETWEEN`, `IS NULL`, `LIKE` | A filter. `LIKE` is a pattern for the whole value, with what is special in it escaped | 9k |
| `ORDER BY`, `LIMIT`, `OFFSET` | Sort, limit, skip | 9k |
| `address.city` | A nested field | 9k |
| `COUNT` `SUM` `AVG` `MIN` `MAX`, `GROUP BY`, `HAVING` | Steps of an aggregation | with 9e |

Not in it: joins, subqueries, `UNION`, window functions, and anything that writes.

- **Reading the SQL is done by a library**, `node-sql-parser`, with its dialect `noql`. It makes a tree of it. Turning the tree into a filter or steps is ours, in `app/db/mongosql.ts`, which is pure.
- **Only what we know gets through.** The parser takes much more than we can translate. So each part of the tree is one we know or the query is refused with its name, and nothing is left out in silence. More than one statement is refused too. After that all the rules above hold, as for a filter you typed.
- **What it became is always shown**, and is what runs. It can be copied, or opened as a filter to go on from there.
- **Where SQL and MongoDB differ, it does as SQL does if it can, and says so if not:**
  - `a <> 1` leaves out null and missing, as in SQL. MongoDB's own `$ne` has them in. The same goes for `NOT`.
  - `IS NULL` finds a missing field too.
  - `a = 1` also finds a list with a 1 in it. That stays as MongoDB does it.
  - `LIKE` tells upper from lower case, as in PostgreSQL.
- **Nothing is guessed about types.** `_id = '65f…'` compares with text, and finds nothing where `_id` is an ObjectId. When a text looks like one, `ObjectId('65f…')` is suggested. The same for a date and `ISODate('…')`.
- **`id` is not `_id`.** If no document that was seen has an `id`, `_id` is suggested.
- An item of a list is written `` `items.0.sku` ``, as the parser refuses `items[0].sku`. What is in quotes is a path as well, so a field with a dot in its name cannot be reached from SQL, and the filter is there for that.
- The editor and its suggestions are those of SQL, with the fields of 9c.
- Done when: each row of the table gives the same rows as PostgreSQL does from the same data, but for the differences above; what is not in it is refused by its name; and a large number, `5.0`, a name in upper and lower case and a path of five names come through as they were typed.

As it was built:
- **It is a query tab**, as for the other databases: **New query**, or a right click on a database or a collection. What you typed is kept in the same way.
- What it becomes is shown while you type. It is worked out in the process of the connection, so a slow one holds up nothing else. Nothing is run until you say so.
- **The parser has mistakes of its own, and they were found by comparing.** It gives `AND` and `OR` the same weight, reads `\n` in a text as a new line, rounds a large negative number, and takes twice as long for every open bracket when something is wrong. So texts, numbers and names in quotes are taken out before it sees them, brackets are checked first and go six deep at most, and `AND` goes before `OR` by our own hand.
- The live test makes 400 queries by chance and compares the rows with those of PostgreSQL. **Run it after every update of the parser**, which is why its version is fixed.
- The fields that are suggested are those of documents that were shown before. For a collection that was never opened there are none until the first query.
- A document has its fields in its own order. The grid has them in the order of the `SELECT`.
- `SELECT` with a number in the path, such as `items.0.sku`, shows nothing in MongoDB, and it says so. In `WHERE` it works.
- With a value of its own under the name `_id`, the next page is found by counting and not by the last `_id`. This holds for Fields of 9b too, where it was a mistake.

**A find as mongosh has it** goes in the same tab: `db.users.find({ … }, { … }).sort({ … }).skip(5).limit(10)`. What begins with `db.` is taken for one, and the rest for SQL.
- `mongosh.ts` reads it, as it does a filter. It is never run as JavaScript, so there are no variables and no functions.
- It takes `find` and `findOne`, and after `find` also `sort`, `skip`, `limit` and `projection`. `toArray()` and `pretty()` change nothing here. `aggregate` with a list of steps works too, since 9e. Everything else is refused by its name.
- The collection is `db.users`, `db.getCollection("my users")` or `db["my users"]`.
- What was typed for the filter is sent on as it is, so a mistake in it has its place in the whole.

**Which parser** was tried on 2026-12-26, with 19 queries like these:

| Library | What happened |
|---|---|
| `node-sql-parser` 5.4.0, `noql` | **Chosen.** Apache-2.0. Keeps names, large numbers and `5.0` as typed, and takes `ObjectId('…')` and long paths. About 0.2 ms for a query |
| `pgsql-ast-parser` 12.0.2 | Makes `createdAt` into `createdat`, `9007199254740993` into `…992`, and refuses `a.b.c.d` |
| `sql-parser-cst` 0.48.0 | GPL, so not tried |
| `@synatic/noql` 6.0.22 | Does all of it, up to the query for MongoDB. GPL, 11 dependencies, and little control over what gets through. Not tried |

- The package is 89 MB, for all its dialects. The one for `noql` is a file of 273 KB, and only that goes into `packaging/deb.js`.
- A path comes in three shapes: `a.b`, `a.b.c`, and anything longer. One function makes a list of names of each.
- A mistake in the SQL comes with its place, and a list of every sign that could have been there. The place is kept, and the words are ours. No place was seen in the tree itself, so what is refused is named and perhaps not underlined.

**9d. Edit.** The part where a mistake costs data.
- A value is edited with its type. The types of the mockup are too few: **number** becomes int, long and double, and decimal stays. What has no editor of its own, such as a timestamp, is changed only as JSON.
- Save sends `$set` and `$unset` for only what changed. When a name on the way has a dot or a `$`, the whole document is replaced instead.
- **Somebody else's change:** the document is read again and compared by its bytes, in the fields you changed. If they differ, both are shown and nothing is saved. The write then only fits the document as it was just read. With a transaction the gap between is closed. Without one, a change of only the type in those milliseconds is not seen.
- In a replica set all of a Save is one transaction. A server alone keeps each change as it goes, and the dialog says so before, and which ones stayed after.
- `_id` cannot be changed. Views, time series and results are not edited, and neither is anything while **Fields to show** hides a part of it.
- Cut off during a Save: nobody knows whether it went through, so say that and load again.
- Done when: two windows that change the same field, and different fields, of one document both end right; a stopped Save leaves what the dialog says; and no value that was not touched has another byte.

As it was built:
- **A change is worked out in the process of the connection** and never in the window, since JavaScript there would make an int of a double. The window holds the bytes before and after, and only hands them back. So changes stay through a lost connection and the lock.
- `docedit.ts` says what is different, what has to be sent and who else was there. It asks no server. `docsave.ts` saves.
- **The whole document is also replaced when the order would not come out right:** the server puts several new fields in an order of its own.
- **A field that begins with `$`** cannot be in a plain replacement. It is then sent as an update with `$replaceWith` and `$literal`. An empty timestamp goes the same way, or the server would fill in the time.
- **An item of a list is known by its place only.** So when somebody else changed anything in that list, that counts as the same field.
- Before anything is sent, what the driver makes of it is compared with our own bytes. A value it would write in another way is refused.
- The `_id` is compared by the server without the collation of the collection. Else `"a"` could change the document of `"A"`.
- After somebody else's change, yours is put on top of what is there now, and **there now** shows the other value beside it. Saving again is then your decision.
- All documents are read and compared before the first is written, on a server alone too.
- When the connection is cut, a Save that is running still says what it had written, before the connection is given up.
- A list whose items have names instead of places, and a document with a name twice, are not changed.
- A member that only follows is asked again at every Save, so it is refused also when the primary has changed since you connected. The note in the bar is still that of when you connected.

**9e. Aggregation.** Steps that can be moved and switched off, each with a sample of what comes out. A sample puts a limit on what goes in, and says so, since totals of a sample are not the real ones. `$out` and `$merge` only run after a question that names what is replaced, and never in a sample or a read-only group. A saved tab keeps its steps encrypted, as SQL is.

As it was built:
- **A tab of steps is a query tab** whose text is its steps. So it is kept, encrypted, brought back and forgotten by what does that for SQL. It opens with **Aggregate** on a collection, where the filter becomes the first step, or with **Open as steps** below a query.
- `mongoagg.ts` reads and checks the steps and asks no server. `$out` and `$merge` can only be the last one, and are found at every depth.
- **A sample** is of the first 1,000 documents, after the `$match` steps at the beginning. Otherwise a sample of something rare would be empty. Three are shown, and each step has 5 seconds.
- **The pages of a result are of one run.** What comes out has no order of its own, so asking again for page 2 could give other documents. Up to 10,000 documents or 48 MB are kept, and it says when there were more. Run and Reload ask again.
- **Writing** is by the number of what was shown, as with a Save, and never twice. `$out` that is stopped or fails leaves the collection as it was. `$merge` may have written some, and says so.
- **`GROUP BY` in SQL** becomes steps, with `HAVING`, `COUNT`, `SUM`, `AVG`, `MIN` and `MAX` of one field. `DISTINCT`, `OVER`, `FILTER` and sums of a calculation are refused by name.
- The live test makes 200 of these by chance and compares them with PostgreSQL. Two things differ, and the first is said beside the query: with nothing to count, MongoDB gives no row instead of a 0, and `SUM` of only nulls is 0 and not null.

**9f. An agent.** The query language is hard to remember, so this helps more here than with SQL. Ask in your own words, and Claude Code, Codex or OpenCode writes it into the tab. You read it and run it.
- The **Agent** button is on a tab of documents, where it writes Filter, Sort and Fields, and on an aggregation, where it writes the steps. As with SQL, it belongs to that tab and works in the database of that tab only.
- It has the tools it has for SQL, under the same names, so what it learned there holds:

| Tool | What it does here |
|---|---|
| `info` | MongoDB and its version, the database, read-only or not, and what it may do |
| `tables` | The collections and views |
| `describe` | The fields of one: types and how many documents have them, from a sample, and its indexes |
| `show` | What is in the tab now, and the error of the last run |
| `write` | Puts a filter or steps into the tab. It goes through our own parser first, so a mistake goes back to the agent with its place |
| `run` | Finds or aggregates, only when the group allows it |

- **What it may do** is the setting the group has now: nothing, write, or run as well. With write alone it learns the names and types of fields and reads no value from a document. It does see what you typed in the tab and the words of an error, which can have a value in them, as with SQL. With run, documents go to the company behind the agent, and the setting says so.
- `run` only reads, also in a group that is not read-only: `$out` and `$merge` are refused at every depth, and so is JavaScript. It has the limits on rows and time that it has for SQL. It cannot save, change or drop anything.
- It does not write over what you typed since it last looked.
- Done when: it answers "orders over 50 of last month, by customer" with steps that run; a `$out` hidden in a `$lookup` or `$facet` is refused; and with write alone `describe` and `tables` have no value of a document in them.

As it was built:
- **What `run` takes is a list of steps that only read** (`docpeek.ts`), and all others are refused. MongoDB has no transaction that cannot write, so this list is the guard. A step that a new version adds is refused until it is on the list.
- It reads no collection that begins with `system.`, where users and their passwords are, and none of another database.
- It may write a `SELECT`, a find or an aggregate. In a tab of steps, a find becomes steps. In a tab of documents only a find of that collection fits, and it is told so.
- What it writes is read by our parser first, so this needs the connection. With SQL it does not.
- `describe` gives names, types and how many have them. A name can say something too, when a program uses customer names as names of fields.
- The three fields of a tab of documents count as one: when you changed any of them, it has to look again.
- Its queries are not stopped by your Cancel, and end with the tab.
- Tried with Claude Code: "orders over 50 of last month, by customer" gave steps that ran, with the right totals. Codex was not tried with MongoDB.

**9g. Indexes, rules, collections.** The same way: a form, the command below it, then run.
- An expiry index says how many documents would go at once. A unique one looks for doubles first.
- A rule is a JSON Schema. The documents that break it now are counted and listed before it is kept.
- Dropping or emptying says how many documents go. Capped and time series can be chosen only when a collection is made.

As it was built:
- **Indexes** and **Rules** are beside Documents and Fields. New collection, Delete all documents and Drop are in the menus of the list. None of them is there in a read-only group.
- `docmade.ts` makes the command once, keeps it, and runs it by its number, as a Save. What it would do is looked up when you press the button. With nothing to say about it, it runs right away, since the command was on screen. Emptying, dropping, removing an index and rules always ask.
- **What is unique** is looked for as the index sees it: a missing field is null, and a list counts by each item. The live test compares this with what the server then says.
- An index that has values twice cannot be added. One that would delete documents names how many, and the button says so.
- **Dropping is of what you looked at.** If somebody made another collection by that name in the meantime, it is refused. The dialog names the views that read from it.
- **Rules that are a filter** and no JSON Schema are shown and saved as a filter. If somebody else changed the rules since you opened them, nothing is saved.
- How often an index was used is of this server only, and starts again when the server does.
- Where looking takes more than a minute, it says so, and you decide.
- Not there: changing an index (remove it and add it again), hiding one, renaming a collection, and making a view.

**9h. Files.** JSON with every type (Extended JSON), plain JSON for other programs, which says what it loses, and CSV of chosen fields. Import checks all of it first, as now. For whole databases `mongodump` and `mongorestore`, through `native.ts`. To try first: whether they can use our socket, and take a password from a file.

As it was built:
- **They can do both.** `mongodump` and `mongorestore` connect to our socket and read the password from a file that only you can open. SSH and TLS are OwlShell's part, as with the other databases. A server without users needs no file.
- **Export…** is in the menu of a collection and below the documents. From there it is what the tab shows, but every page of it: a filter, a SELECT, a `find` or steps. Steps run again for it.
- **Extended JSON** writes numbers and dates as people know them, and uses a word like `$numberLong` only where the type would get lost. The live test compares the bytes after OwlShell and after `mongoimport`.
- **Plain JSON and CSV** say before which types become text, and after how many. Fields that only later documents have are named, as a CSV has no column for them. What is in a list has no column of its own.
- **Import…** reads JSON as one list or one document after another, Extended JSON as `mongoexport` writes it, and CSV. All of the file is checked first, and every `_id` is looked up. If one is there already you choose: import nothing, skip it, or replace it.
- In a CSV each column gets the type that all of its values fit, and you can change it. `maker.city` becomes a field inside `maker`. An empty cell is no field.
- **An import cannot be taken back**, since MongoDB has no transaction that large. So a new collection is removed again when something fails. In one that was there, the documents before that stay, and OwlShell says how many.
- The file is read in the process of the connection (`docfiles.ts`), so a big one does not hold up the window. The main process chooses the file and writes the new one (`docjobs.ts`). The formats are in `docfile.ts`.
- **Back up…** and **Restore backup…** are in the menu of a database. A backup is one file, an archive. It has no users and roles in it.
- Before anything is put back, OwlShell reads the front of the archive: which databases and collections it has. A collection that is there already stops it, unless you choose to replace. It can go into a database of another name. `admin`, `config` and `local` are never put back.
- A restore cannot be taken back either, and the dialog says so.
- Not there: saving the rows that were left out as a file, exporting many collections at once, and backing up only some of them.

**9i. Clusters.** The driver finds the members itself and follows a new primary. Each member's certificate is checked. Not through SSH. A replica set can be tested here. Atlas needs an account, so somebody has to try that by hand.

As it was built:
- **You choose between three:** one server, a replica set or cluster, and `mongodb+srv`. One server stays as it was. A pasted address chooses by itself: several servers, or `replicaSet` without `directConnection=true`, is a set.
- **One server that answers is enough**, a follower too. The driver finds the others by the names they have for each other, so this computer has to know those names. When it does not, OwlShell says which name, and that one server alone still works.
- **A new primary is followed without connecting again.** In the live test one steps down and the next is killed, and both times the change after it is saved. Only when no server has answered for three seconds is the connection lost.
- With no primary nothing is read or changed for that time, and it says so after 12 seconds. OwlShell does not read from a follower by itself, as that can be older.
- **Each certificate is checked against the name of its own server.** Trusting a single certificate is not offered here, as every server has its own: you choose the file of their authority.
- `+srv` asks DNS for the servers, and is encrypted unless you turn that off. DNS can also say which database holds the user, so a pasted address leaves that empty. The driver refuses servers of another domain.
- A saved password belongs to the list of servers. Another order is the same list. One more server is another, so it is asked for again.
- `mongodump` and `mongorestore` go to the primary of that moment. When it changes on the way they fail, and have to be started again.
- A sharded cluster works through `mongos`: read, and saved as one transaction.
- **Not tried: Atlas**, as that needs an account. Not there: a cluster through SSH.

### What was tried first for 9j to 9m
On 2026-12-26, against 9.0.9 and 7.0.50. Both answer the same.

| Question | What happens | So |
|---|---|---|
| Can a user be given a right directly? | No, only a role | The tab of a user has roles, and below them what those let them do |
| Can a role made in one database have rights in another? | Only one that is made in `admin` | Roles are made in the database that is open, and give rights there |
| What if a role is dropped that somebody has? | It is dropped without a word, and they lose its rights | Look up who has it first, and name them |
| Can a user or role be renamed? | No | The name cannot be changed later, and the form says so |
| Who sees the users? | With `userAdmin`, those of that database. With `userAdminAnyDatabase`, all. Others only see themselves | The list says so, as for MariaDB |
| Can `userAdmin` give itself more? | Yes, every role of that database | Say so where it is given |
| What does `listCollections` say of a collation? | Its `version` too, which is the server's own | Leave it out when copying, and when comparing |
| Does renaming take the place of another collection? | Refused, unless asked for | Not needed: a copy makes the new collection itself |

**9j. Copy.** From the menu of a collection, or of the **collections** heading for many. The other side is any MongoDB group, or another database of this one.
- Documents go over as bytes and are never taken apart, so every type and order is kept. They go in batches through the processes of both connections, as in 6b, so the servers need not reach each other.
- **Everything** is documents, indexes, rules, and what kind of collection it is: capped, time series, collation. Or only how it is made, or only the documents.
- A collection that is there is never replaced. It needs another name, or **Documents only**, with the choice of 9h when an `_id` is there: nothing, skip, replace.
- **It cannot be taken back**, as an import cannot. So a collection that this copy made is dropped when it fails or is stopped. In one that was there, what was added stays, and the number is said.
- It is not one moment of the source either: what changes there meanwhile may or may not be in it, and the dialog says so. A replica set could read as of one moment, but only for some minutes.
- Indexes are made after the documents. Views come last, and one whose source is not there is left out. Users are not copied.
- Done when: every kind of value, index and option is the same on the other side, between 7.0 and 9.0 both ways, and a stop half way leaves nothing new behind.

As it was built:
- `app/db/doccopy.ts` reads on one side and writes on the other, `doccopyjob.ts` goes between them, and `docraw.ts` sends the bytes. The driver has no public way to send a document as bytes, so that file uses the one it has for its own large writes. A test without Docker looks at what it sends, in case a new driver changes it.
- Two things of the server had to be told off: an empty timestamp would become the time of now (`bypassEmptyTsReplacement`), and a document from before the rules would be refused in the new collection. Who has only `readWrite` may not pass by the rules, and is then told which collection it was.
- **What is not the same afterwards:** the order of the fields in a time series, which the server keeps by field, and the format of an index for places or words, where 9.0 has one that 7.0 refuses. Each server makes its own newest.
- An index without a collation in a collection that has one is given the plain one by name. Otherwise it would get that of the collection.
- **Skip it** goes by what the server answers for `_id`, so nothing can come in between. Another unique index is not taken for it, and stops the copy. **Copy nothing** looks up every `_id` before the first write.
- With many, **Add the documents** skips those whose `_id` is there.
- What this copy made is only removed if it is still the same collection, by its `uuid`. When the connection to the destination is cut, OwlShell names the new collections that may still be there.
- A new database can be chosen too. It is there with its first collection, and comes on the list when the copy is done.
- Not copied: collections with encrypted fields, and how a collection is spread over shards.

**9l. Compare.** How they are made and not their documents, as decided for SQL on 2026-12-25.
- Indexes by their name, rules and what happens when one is broken, the options, and the steps of a view. The order of fields in an index counts. The order of what is in a rule does not.
- **Make the destination the same** goes by what 9g can do: rules, and adding and removing indexes. An index that is different is removed and made again. When that fails the old one is put back. What cannot be changed, such as capped or time series, is only named.
- A collection that is on one side only is not made or dropped here. **Copy to…** does the one, and its own menu the other.

As it was built:
- `app/db/doccompare.ts` finds what differs and works out the steps, and `docmatchjob.ts` goes between the two connections. The page is the one for SQL, with rules in the place of columns.
- **What counts as the same:** 1 and 1.0, an option that is left out and the same one said, and the order of fields, but not in the value that a document is compared with. The format of an index is up to each server. A copy that 9j made is the same as its source, on both versions.
- Before anything runs it looks what it means: how many documents break the new rules, which value is there twice where an index is to be unique, and how many documents an index would delete by their age. The last is not chosen for you, and neither is removing an index.
- The same index by another name cannot be made beside the first, so it is one step: remove and make again.
- Each step looks first if it is still as it was shown. If somebody changed the rules or the index since, it does not run.
- Either side can be the one that is changed, as with SQL. Two collections with different names can be made alike too.
- The steps of a view are only named, not changed.
- Not compared: documents, and which fields they have.

**9m. Users and roles.** Below the views in the list, as roles are for SQL. First only looking, then changing.
- A user has the roles that are for the open database, with what each means in plain words. Roles for other databases are named and not changed here. Below is what follows from it, for each collection, with the role it comes from. That comes from the server (`showPrivileges`), and not from our own idea of what a role does.
- A role has rights of its own for each collection, in six plain columns. An action that has no column is named below the table and never lost.
- Settings: the password, and from which addresses they may connect. New users are kept in `admin` unless you choose otherwise.
- **The password** is shown as dots, sent only with **Run and save**, and kept nowhere. MongoDB leaves it out of its log by itself, which the test checks.
- MongoDB has no transaction for this. Each step stays as it runs, and OwlShell says which did.
- The user you are connected as is marked, cannot be dropped here, and changing them warns that you can lock yourself out.
- Done when: signed in as each user, what the table says is what they can do, on both versions.

As it was built:
- `app/db/docwho.ts` does all of it. The tab is `DocWho.vue`, a tab of the kind that roles of SQL have.
- **Who is in the list:** users kept in `admin` or in this database, and any other with a role for it. Who may not see them sees themselves, and is told why.
- The first row of the table is *all collections*, which also goes for those that are made later. A collection that a role names and that is not there has a row too, so that the right can be taken away.
- Only what differs becomes a command, and what is given comes before what is taken. Before the first one runs it is looked at again, and it does not run when somebody changed the same user or role since.
- **Addresses are checked here.** The server takes a wrong one without a word, and then nobody can sign in as that user. Rules with more to them than a list of addresses are shown and not changed.
- An error of the server can have the whole command in it. If the password is in there, the text is not shown.
- In `admin` the roles for the whole server are in the list as well.
- Not here: the addresses of a role, how a password is kept (SCRAM), and users that sign in without one, who are shown and can be given roles.

## Tests
- **Without Docker:** `bson.ts` and `mongosh.ts` both ways, with every type and thousands of made-up documents; what each edit sends; that `$out` is found at any depth.
- **SQL (9k):** what each query becomes, and that a tree with anything unknown in it is refused. With Docker, the same rows in PostgreSQL and MongoDB, and the same SQL on both.
- **The agent's tools:** what each may do under every setting, and that `describe` never has a value in it.
- The tests are in `test/mongodb/`, and those for SQL in `test/sql/`. What serves both is in `test/` itself.
- **Copying:** `test/mongodb/doccopy.live.test.ts` has 7.0 and 9.0 at once and copies both ways. `doccompare.live.test.ts` does the same for comparing.
- **Users:** `docwho.live.test.ts` signs in as twelve users with different roles, tries each right on each collection, and compares it with what the table says. It also looks for the passwords in the log of the server.
- **With Docker:** `test/mongodb/mongo.live.test.ts`, on 9.0 and on 7.0 as the older one, pinned in `images.ts`. A server alone with TLS and a password, and a replica set of one. Each image takes 1.2 to 1.6 GB on the disk. The containers get a small cache and go away with their data (`rm -f -v`).
- **Every SQL suite runs again after 9a**, as it touches what they share.

## What could go wrong
| Risk | What is done about it |
|---|---|
| 9a breaks PostgreSQL or MariaDB | Splitting the engines is a commit of its own, with every live test run on it |
| A type or an order is lost somewhere between server and screen | One place that reads and writes, compared by bytes |
| SQL that runs, and means something else | Unknown parts are refused, what it became is shown, and the results are compared with PostgreSQL |
| It grows without end | The two stops above. 9g and later wait until you have used what is there |
| Tests do not run on this computer | The setting above, only in test containers. MongoDB 7.0 runs without it |

## Not in it
Joins and writing in SQL, copying between MongoDB and SQL, change streams, search and vector indexes, GridFS as files, sharding settings, client-side encryption (shown as encrypted bytes), and running `mongosh` scripts.

## To decide
1. **Where are the servers?** Decided on 2026-12-26: at a plain address, a host and a port. So the order above stays, and clusters and `+srv` addresses (9i) can wait.
2. **Is comparing without documents enough?** Suggested: yes, as for SQL. Finding documents that differ would be a part of its own.
3. **Is `$where` refused altogether?** Suggested: yes. Nearly everything it does can be written as `$expr`.
4. **Stop after 9f, and use it for a while?** Suggested: yes. After 9d was the first idea, but the agent helps most with the queries, so it comes before the stop.
