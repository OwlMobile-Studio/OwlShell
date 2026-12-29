# Group types: from the mockup to the app

**Status: all parts are built.** [group-types.md](group-types.md) says what to build and why. This says in what order, which screen of `mockup/database.html` each part is, and where it goes in the code.

Open a screen by its name: `mockup/database.html#edit`. `npm run mockup` serves the folder on port 12312.

**Starts after** the move to [TypeScript](typescript.md) is done. The file names below are today's; new files are `.ts`.

## How to use the mockup
- It still offers a Files type in `new`, with a placeholder inside. Leave that out: file tabs stay in Shell groups.
- It settles the layout, the wording and the order of questions. Copy those.
- Do not copy its code. It is one file that draws from strings, with made-up data and a pretend SQL engine. The app is Vue components, and everything that touches a database is in the main process.
- Worth porting as pure functions, with tests: `ddl`, `sqlOf`, `changes`, `copyPlan`, `inOrder`, `roleSql` and `newDdl`. They build SQL, and today they put values into the text. In the app, values that change rows go as parameters, and only names are quoted into it.

## The order
Each part can be committed and used by itself. The number is the step of the plan it belongs to.

| Part | What you get | Screens | Needs |
|---|---|---|---|
| 1a | Groups have a type | none | |
| 1b | One file, one panel tab | none needed | |
| 2a | A connection is saved with its group, and New group asks for the type | `new` `settings` | 1a |
| 2b | PostgreSQL, MariaDB and MySQL connect | `asleep` `failed` `password` `nokeyring` `badcert` `certchanged` `dropped` | 2a |
| 2c | Connect through SSH | `settings` (Reach it through) | 2b |
| 2d | A server's files get a process of their own | none needed | 2c |
| 3a | The list, and a table's rows | `table` `schemas` `filters` `valjson` `valtext` `valbin` | 2c |
| 3b | Query tabs and the SQL pane | `query` `error` `danger` `sql` | 3a |
| 3c | An agent beside the SQL, and the group setting that lets it run read-only SQL | `agentallow` `agent` `agentrun` `agentrefused` `settings` | 3b |
| 4 | Edit rows | `edit` `review` | 3b |
| 4b | Several databases in one group, chosen by you | `databases` `dbpick` `dbnone` `dbquery` `dbmenu` `dbfailed` `dbacross` `settings` | 4 |
| 5a | Look at the structure; columns and indexes | `structure` `column` `index` | 4b |
| 5b | Views, sequences and new tables | `view` `sequence` `newtable` `menu` `tables` | 5a |
| 5c | Truncate and drop | `truncate` `drop` | 5b |
| 6a | Compare how tables are made, one or a whole schema | `compare` `compared` `compareall` `comparedall` | 5a |
| 6c | Compare the rows of one table | none | 6a, 6b |
| 6d | Make the rows of one side like the other, and save the SQL of that or of 6b to a file | none | 6c |
| 6e | Compare the rows of a whole schema | none | 6c |
| 6f | Rows between two products | none | 6c |
| 6b | Copy one table, then many | `copy` `copyall` | 5b, 6a |
| 7a | Export | `export` | 3a |
| 7b | Import | `import` | 5b, 7a |
| 7c | The database's own programs | `pgdump` `mysqldump` `psql` `notool` | 2c, 7b |
| 8 | Users and rights | `roles` `newrole` `droprole` `users` | 4 |
| 9 | MongoDB, in parts of its own: [mongodb.md](mongodb.md) | `mongoconnect` and all that begin with `mongo` | 2c, 4b |
| 10 | Finish | all | |

**Good places to stop and use it:** after 3b (a read-only database browser), after 3c (an agent that writes the SQL), and after 4 (a daily tool). Compare and export come after 3 in what they need, so they can move up if you want them sooner.

## Step 1: types
**1a.** `type` on a group, set when it is made. A group without one is a shell group.
- Code: `saveGroup` and `readSpaces` keep it; `openFiles`, `newTab`, `moveTab` and the drop handlers in `TabBar.vue` and `Sidebar.vue` check it, through one function in `renderer/src/features/groups/groups.ts`; `GroupDialog.vue` shows the fields of the type.
- Unlike the mockup, a Shell group keeps its colour swatch in the sidebar. Only a Database group has an icon, in the group's colour. The engines' icons come with 2a.
- **New group** does not ask for a type until 2a: before that a Database group could hold nothing.
- Done when: a tab dragged or moved to another type is refused, reopening a closed tab included, and a restart keeps the types.

**1b.** One file has one panel tab, however it was opened.
- Code: `fileKey` in `filetabs.ts`. The key has to be the real path, which main has to answer with. A file on a server keeps the server in its key.
- Done when: one local file opened from a shell and from the explorer is one tab, and the same path on two servers is still two.

## Step 2: connecting
**2a.** `app/databases.ts`, as `servers.ts` is: check, store, delete with the group. Passwords in `secrets.ts`. The window gets everything but the password, and names a connection only by its group id.
- **New group** is one dialog for both types, with Shell chosen at first: a name and Enter still make a group as before. A sub-group is made in the same one.
- The connection is saved ahead of its group, so a wrong field is said while the form is still open. One left without a group is taken out at the next start, with its password.
- A saved password is for one engine, user, host and port. Change any of them and it is forgotten.
- Encryption is on for a database elsewhere unless you turn it off, as for one on a VPN. The form then says that nothing else protects it. For one on this computer it starts as off.
- Left out until something is behind them: **Test connection** (2b), "Reach it through" (2c), the options for agents (3c) and MongoDB (9a). A Database group says that it cannot connect yet.

**2b.** `app/db/index.ts` holds the open connections. **Each runs in a process of its own**, `worker.ts`, which ends with it: what a driver holds on to goes then, and one that crashes is a lost connection and nothing more. The drivers, `postgres.ts` and `mariadb.ts`, are loaded only there. Passwords, trusted certificates and the lock stay in the main process, which tells the other what it needs. `mariadb.ts` serves MySQL too: it reads the server's version on connecting, and one list of what each can do decides the rest, not checks spread through the code. IPC is `db:*`, refused while locked, as `sftp:*` is. Errors go through one `plain(err)`, with the database's own words kept under it.
- **A password that is not saved** is asked for on the group's page. Without a keyring it is held in memory only, until OwlShell is closed or locked.
- **A certificate nobody vouches for** is ordinary: MariaDB and MySQL often make their own. The page shows its fingerprint, and you can trust that one certificate or choose the file of the authority that signed it. There is no way to connect without checking. If the certificate changes later, the connection is refused, and only the settings can forget the old one.
- Encryption and the certificate come before the password, on every engine. Otherwise the password would go to whoever answered.
- **A connection that drops** leaves everything on screen, unsaved changes too, and OwlShell does not connect again by itself. If it dropped during a Save or a query that writes, nobody knows whether that went through: say so, and load the rows again before another Save.
- Measured on this computer: a process starts in about 0.1 s, takes about 70 MB while connected, and is gone within 20 ms of disconnecting. Later parts keep results in there and send the window only the rows it shows.
- The MariaDB driver is always given a list of authorities. Without one it signs in first and checks the certificate afterwards, for any server that says it is MariaDB 11.4 or later. `test/sql/db.test.ts` has a made-up server that says so.
- **`npm run test:db`** starts the three real servers in containers of its own, on free ports of this computer, and removes them at the end. `npm test` does without Docker.
- **The versions are pinned**, to the digest, in `test/helpers/images.ts`. `npm run test:db` takes the newest version of each that is kept up for years (PostgreSQL 19.0, MariaDB 12.3.4, MySQL 9.7.4). `npm run test:db:older` takes ones that many still have (16.16, 11.4.14, 8.4.13), and is run before a release. `npm run db:versions` says when there is a newer one. To take it, change it there, run both, and commit what had to be fixed with it.
- **A type that is new in a version** fails `test/sql/dbcopy.live.test.ts` with its name. PostgreSQL has a list of its types. MariaDB and MySQL have none, so their help pages are looked at, and a type without a page is missed: read the release notes too. What is known is in `test/helpers/types.ts`.
- **A server newer than those** has a small "Tested up to PostgreSQL 19" next to its name. Nothing is held back. The versions are `TESTED` in `app/renderer/src/features/database/databases.ts`, and a test fails when they are not those of `images.ts`.
- Still to check: an authority's file against a real server.
- The shared interface is only: connect, close, cancel, list, and what an engine can do. SQL stays in the two SQL adapters, so MongoDB fits later.
- Done when: PostgreSQL, MariaDB and MySQL 8 connect in Docker, MySQL with `caching_sha2_password` both with and without TLS, a wrong password and a bad certificate say so, a dropped connection shows Connect again, and locking the app closes them.

**2c.** Comes straight after 2b and before any browsing, since some databases can be reached in no other way.
- **Reach it through** in the connection's fields: directly, or one of the saved SSH servers. Host and port are then as that server sees them, so `localhost` is the server itself.
- The tunnel is in the connection's own process, so it ends with it as well. An engine's file is given a socket that is already open, so this adds a way there and changes neither of them.
- Encryption may be off through a tunnel, since SSH encrypts it as far as the server. From there to a database on another machine it is not, and the form says so.
- A saved password is also for the server it goes through, and for that server's address: choose another, or edit that one to point elsewhere, and it is forgotten. `localhost` behind another machine is another database. A server that a group still uses says so before it is removed.
- **Test connection** says which half failed: the SSH server or the database.
- The tunnel is made by `sshclient.ts`, which was taken out of `sftp.ts` and serves both. Nothing is asked for there: the server has to have been met in a terminal tab, with its password or passphrase saved, or a key without one.
- Done when: all three engines connect through a server in Docker, with a key and with a password; a tunnel that drops shows Connect again; locking closes it; nothing listens on a port of this computer; and an unknown host key is refused through the tunnel exactly as it is for files.

**2d.** The SSH connection behind a server's files runs in a process of its own too, one for each server. `sftp.ts` does the work in there, `sftpworker.ts` is where it starts, and `sftphost.ts` stands in for it in the main process. `child.ts` is what this and the databases share. Shells and SSH tabs need none of this, since `bash` and `ssh` are programs of their own already.
- Done when: browsing, editing, uploading and downloading work as before, the process ends with the connection, and a crash in it is an error in the explorer and nothing more. `test/sftphost.test.ts` runs all of `sftp.test.ts` once more through the process.

## Step 3: browse and query
**3a.** `DatabasePane.vue` (connection bar, list, work area), `DatabaseList.vue`, `DatabaseTable.vue`, and one `DatabaseGrid.vue` for every grid after this. The SQL is built in `app/db/sql.ts`, in the connection's process, and `browse.ts` there asks it. The window sends what to show and never SQL.
- **Schemas.** With one, the list is as in `table`. With more, each is a row that folds, and is read only when it is opened; the ones the user finds by default are open at first. A tab says the schema only when it is not one of those. The search looks in all of them. Schemas of the database itself are left out.
- **Filters.** The fields in the bar add one. They show as chips: click to change, x to remove, and with two or more, whether all or any have to match. They are parameters, never put into the text; only the SQL pane spells them out.
- **Values that do not fit.** A cell gets the first 200 characters, cut by the database, so a page stays small whatever is in it. A sign in the cell, Space or a click opens the whole value beside the rows, fetched by the row's key, and it follows as you go to other cells. JSON is laid out, or shown as stored. Binary shows its kind, size and first bytes, and is saved as a file.
- Up to 1 MB is shown; more is saved as a file. Without a primary key a row cannot be asked for again, so there cells come whole up to 64 KB, and the rest says that it was cut.
- Every value is asked for as text, which keeps a long number exact. So an order names the table's own column: by its name alone it would be that text, and 10 would come before 2.
- Rows, sorting and filtering stay in the connection's process, and the window gets the page it shows. Nothing of it is written down: a table's tab comes back after a restart with its name, and without its filters, which can be somebody's data.
- **Rows on a page** is chosen under the table: 100, 500, 1,000 or 2,000, and 500 to begin with. It is remembered for tables opened later, and the first row on screen stays on the page. With 5,000 the window took a second to draw, so that is not offered.
- A count of the rows is the database's guess until **Count** is pressed. The keys go around the cells, Space opens a value and Ctrl+C copies it.
- The buttons of the mockup for Structure, Export and Add row come with their parts.
- Done when: a table of a million rows opens at once, and pages, sorts and filters in the database; a page of rows with 1 MB values each opens as fast as any; and a table and a column with quotes, spaces and capitals in their names work.

**3b.** `DatabaseQuery.vue`, `DatabaseResult.vue` and `SqlEditor.vue`. The editor is the two layers `FileView.vue` had, now `CodeEditor.vue` for both, with `hl.ts` for the colour in place of the mockup's `paint`.
- **Each tab that runs SQL has a connection to itself**, in the process of the group. A slow query keeps nobody waiting, a transaction is that tab's alone and ends with it, and Cancel ends it on the server, through one more connection. A stop can come when its query has just ended, so nothing else runs on that connection until it has been taken.
- `app/db/statements.ts` finds where a statement ends, and what would take something away. They run one after the other and stop at the first that fails, which says how many went before it. A routine is one statement, with all that comes after it in MySQL.
- **Up to 10,000 rows or 64 MB of a result are kept**, in that process, and shown a page at a time. It then lets go of the query, so that no table is held while you read. More than that needs a `LIMIT` or a `WHERE`, and it says so.
- Values come as the server sends them, which is text and exact.
- The questions before a `DROP` and the like are the plain ones the rest of the app has, and not asked in a read-only group, whose database refuses them by itself.
- Done when: cancel stops the query on the server and not only on screen, and exact numbers survive (`9007199254740993`, `0.10`).
- Keeping the SQL: `saveTab` writes only an id for the tab. The text goes through the encryption in `secrets.ts`, in a file of its own, so that typing never rewrites the saved passwords. `lock.ts` has to convert and clear that file as well when the PIN is turned on, off or reset. Save a moment after typing stops, and before locking, since the key is dropped then.
- Done when: the SQL is back after a restart, with and without a PIN, and none of it can be found in any file as plain text. Without a keyring nothing is written. Closing the tab removes it.

**3c.** An agent's terminal in a query tab, and `owl-db` for it to use.
- **Tried first** (2026-12-25), with Claude Code 2.1 and Codex 0.180: Codex runs commands in a sandbox that refuses the socket, wherever it is, unless they may use the whole network. So `owl-db` is not a command but an **MCP server**, which both start outside of that and which gives the agent tools instead. Asked for "the 5 biggest open orders", each looked at the tables and the columns and wrote the right SQL. Gemini is not on this computer and was not tried.
- It is named when the agent is started, and none of its settings change: `--mcp-config` for Claude Code, with its tools allowed so that it does not ask at each one, and `-c mcp_servers.owl-db...` for Codex. For Gemini it would be a `.gemini/settings.json` in the folder it starts in.
- **OpenCode 2** (2026-12-27, tried with 2.6.7) takes its settings for one start from `OPENCODE_CONFIG_CONTENT`: the server, with `codemode` off so that its tools are offered as they are, and leave to use them. It replaces one of your own in that terminal. It is started with `--standalone`, as the background server its tabs otherwise share would give one query's agent the database of another. Tried in the app with a stand-in for the model: beside two queries at once, each saw the tables of its own database and wrote in its own pane.
- The token stays in the terminal's environment, and Codex is told to hand it on with `env_vars`. It is not in the command, which is on screen and goes in the shell's history.
- Code: `app/owldb/index.ts` decides what an agent may do, `server.js` beside it is the MCP server, and `localsocket.ts` is what this and `askpass` share. Each terminal gets a token in its environment, which names the query tab and dies with it. What arrives is `unknown` until it was looked at.
- The SQL is the window's, so main asks the window for it and hands it what to write, with the version the agent last saw. Only typing changes the version.
- `run`: main reads the option from the stored group on every call, never from the window or the agent, so turning it off works at once. One statement that reads is taken, on a connection apart from yours, in a read-only transaction that is always taken back, for at most 15 seconds and 100 rows. `test/sql/db.live.test.ts` tries the ways around it on all three servers.
- The agent starts in a folder of OwlShell's own, which is empty but for the file that names the server. Claude Code asks once whether to trust it. What it is told to do comes from the server. Nothing about the database is written to disk.
- Asked in the app with real servers (2026-12-25): Claude Code without `run` took "unpaid" for everything not paid, and Codex with it looked at the values first and got it right.
- Not yet: Gemini, which is not on this computer.
- The terminal is an ordinary local session, started as other agents are. It does not come back by itself after a restart.
- Linux first. On Windows the socket is a named pipe with a name nobody can guess, and the agent starts Electron as Node itself, since Windows runs no `owl-db.sh`. `test/owldb.test.ts` speaks to it there as an agent does; it has not been tried with a real agent on Windows.
- Done when: each agent, asked in plain words, puts a query in the pane that runs; a write over newer typing is refused; a token from a closed tab, or any while locked, gets nothing; there is no way through `owl-db` to get the password; with the option off nothing runs and no row comes back; and with it on, `INSERT`, `DROP`, a `WITH` that deletes, two statements in one and a `COMMIT` before a write are all refused on PostgreSQL, MariaDB and MySQL.

## Step 4: edit rows
Changes live in the tab, as in the mockup. The window sends what changed, not SQL; the process of the connection builds the statements, answers with them for the Save dialog, and runs those same ones.
- Code: `app/db/save.ts` keeps what was shown and runs it, `sql.ts` builds it, `renderer/src/features/sql/dbedits.ts` is what is changed as pure functions, `features/sql/store/edits.ts` holds it for each tab, `SaveRows.vue` is the dialog.
- **Saving has a connection to itself**, which ends with it. It is strict in MariaDB and MySQL, or a value that is too long would be cut and called saved, and waits 10 seconds at most for a row that somebody else holds.
- **Somebody else's change.** Every row is read again and held before anything is written, and compared with what was on screen, all columns of it. If one differs nothing is saved, and the cells you both changed are marked with what is there now. Of a long value only the first 200 characters are compared, unless it is the one you changed.
- Deletes go first, since a new row can have the key of one that goes.
- Cut off while it is made final, it says that it cannot tell. Your changes stay, and those the table turns out to have are dropped when it is loaded again. A new row cannot be told that way, so it says to look.
- A table without transactions (MyISAM) says so before it is saved, and afterwards how much of it stayed.
- An emptied cell is an empty text in a text column, and NULL in any other. The NULL button beside the field says it outright. Binary values and texts over 1 MB are not edited here.
- **Closing** a tab, a group or a workspace, Disconnect, and pointing the group at another database ask the plain question. Quitting is asked by main, which is told how many rows there are.
- **Locking keeps them** in the window's memory, as it does files that are not saved. They are never written to disk.
- Done when: a row changed by somebody else meanwhile rolls everything back, and closing a tab, a group or the app with changes asks first (`closing.ts`).

## Step 5: structure
One dialog, `ShapeDialog.vue`, for columns, indexes, views and sequences, as `openS` is in the mockup. `DbNewTable.vue` for tables. The SQL is built in the process of the connection, next to the adapter, since the engines differ most here.

**5a.** Rows and Structure are two sides of a table's tab. `DatabaseStructure.vue` shows the columns and indexes, or the query of a view, which 5b makes editable.
- Code: `app/db/ddl.ts` builds the SQL and reads `SHOW CREATE TABLE`, `shape.ts` keeps what was shown and runs it, as `save.ts` does for rows, `renderer/src/features/sql/dbshape.ts` is what the form works out, `features/sql/store/structure.ts` holds it.
- **The form asks for its SQL with every letter**, and the table is read again each time. A type and a default are SQL that you type, so each has to be one piece: no `;`, comment, open bracket or comma outside of one.
- **MariaDB and MySQL restate a column.** Everything the server says of it is kept as it was written, but for what the form changes. A line that cannot be read is not edited here. Each change is one statement, also when an index is replaced, so there is never half of one to warn of.
- **PostgreSQL** runs its steps in one transaction. The mockup's `USING c::varchar(5)` would cut longer texts without a word, so it goes by way of `text`, and is refused.
- **An index with more to it than the form has** (an expression, a condition, a length, an order) can only be renamed or removed. One that a `UNIQUE` rule made stays a rule.
- Removing a column says which indexes go with it, or lose it. PostgreSQL refuses while a view uses it; MariaDB and MySQL do not, so the views of the same database that name it are listed first. That goes by the text of the view, so it can name one too many.
- It waits 10 seconds at most for a table that is in use, and Stop ends it on the server. Cut off while it runs on MariaDB or MySQL, it says that it cannot tell.
- A column is not changed while the tab has rows that are not saved. A filter and a sort follow a new name, and go with a column that is removed.
- Done when: each form's SQL runs on PostgreSQL, MariaDB and MySQL, and editing a MariaDB or MySQL column keeps its comment, collation and `AUTO_INCREMENT`.

**5b.** The headings of the list have a **+** and a menu, and so has each thing below them. A section is there while it is empty, where something can be made. MySQL has no sequences.
- Code: the same path as 5a. `Shaper` plans and runs it, `ddl.ts` builds it, `ShapeDialog.vue` is the form, with `NewTableFields.vue` for the columns of a new table.
- **A view keeps what the form does not show**: its options and check on PostgreSQL; the algorithm, who it runs as, its column names and its check on MariaDB and MySQL. Otherwise it would run as whoever edited it. `SHOW CREATE` is never prepared, since MariaDB answers a prepared one with what the view was when it was first asked.
- The query of a view is one statement. PostgreSQL refuses to drop or reorder its columns, and that is shown. The query of a materialized view cannot be changed here, only its name.
- **A new query and a new name are two steps.** PostgreSQL takes both back if one fails. MariaDB and MySQL keep the first, so the form says so before, and how many ran after.
- **The next value of a sequence** is only set if you change it, as it goes on while the form is open. Numbers are kept as text, being too big for JavaScript. MariaDB puts numbers aside, so what it shows as next can be ahead.
- PostgreSQL refuses to remove what is still used, and names it. MariaDB and MySQL do not, so the views and defaults of the same database that name it are listed first.
- **A new table** refers only to tables of its own schema with a key of one column, and takes over the type of that key as the server writes it.
- Done when: each form's SQL runs on PostgreSQL, MariaDB and MySQL.

**5c.** Truncate and Drop are in the menu of a table, in the same dialog as the rest.
- **What is tied to the table is said before**, in `ties()` of each engine, and never taken along with `CASCADE`. A foreign key from another table stops both, on every engine. A view stops a drop on PostgreSQL; on MariaDB and MySQL it is a warning, as they would let it break. What is not looked for, such as a table that inherits, PostgreSQL refuses by itself, and that is shown.
- **The rows are counted exactly**, but the dialog does not wait for it. The count is ended when you run or close it, as it would be in the way of the change.
- Emptied, PostgreSQL carries on numbering, and MariaDB and MySQL start again from 1. It says which. Sequences and partitions that go with a table are named.
- A tab of the table is closed when it is dropped. Rows you changed there and did not save go too, and the dialog says so.
- Done when: both run on PostgreSQL, MariaDB and MySQL, and nothing is lost that was not named.

## Step 6: compare and copy
**6a.** Compare how tables are made. Their rows are 6c, which was left out on 2026-12-25 and asked for on 2026-12-27.
- Code: `renderer/src/features/sql/dbcompare.ts` says what differs, `features/sql/store/compare.ts` reads both sides as the Structure side does, `CompareDialog.vue` asks what to compare with, `DatabaseCompare.vue` is the tab. Nothing new runs on the server.
- **One table or view**, from its menu, or **a whole schema**, from the menu of its **tables** or **views** heading. The other side can be of another group, on another engine, or another schema or database of the same group. All tables and views are matched by name; there is no list to choose from, since a schema is read quickly and only the differences are shown at first.
- **Between two products** the names of types differ, so `integer` and `int(11)` are the same, and so are `now()` and `current_timestamp()`. What is shown is as each server says it. Queries of views are only compared within one product, as each writes them in its own way.
- Compared are columns (type, default, nullable, key, what it refers to, comment) and indexes. The order of columns, collations and sequences are not.
- A tab of it is not kept for next time: it would need both connections.
- **Apply** makes one side like the other, either way round, within one product only. You tick which differences; those that delete values are never ticked for you. Its SQL is shown whole before it runs. What the forms of 5a and 5b cannot change (primary keys, foreign keys, comments, worked-out columns) is listed as not possible.
- **Back up first** is offered per table that is changed or dropped, with an estimate of its size from the server. The copy is a table beside it, `<name>_backup_<date>_<time>`, of rows only. Comparing a whole schema leaves these copies out. From 1 GB in all it is not ticked for you, and another way (`pg_dump`, `mysqldump`, a snapshot) is suggested.

**6b.** Copy one table, from its menu, or many, from the menu of the **tables** heading.
- Code: `app/db/copy.ts` plans and runs it, in the app itself, between the processes of both connections. `carry.ts` has the types, defaults and values from one engine to another, and is only text in and out. `move.ts` has the two ends: `Giver` reads as of one moment, `Taker` writes and takes back. In the window `features/sql/store/copy.ts` and `CopyDialog.vue`, with `target.ts`, `TargetFields.vue` and `BackupFields.vue` shared with compare. Import and export can use the progress part of the dialog.
- **Taking it back.** PostgreSQL does all of it in one transaction. MariaDB and MySQL keep each `CREATE` as it runs, so there the tables and links are made first, the rows go in one transaction, and the tables this copy made are dropped when it fails. If the connection is lost and that cannot be done, the SQL that is left is shown.
- **Links** between the copied tables are kept, and others are not. MariaDB and MySQL check a link row by row, so a table that refers to itself is loaded without that and looked at before it is kept.
- **Enums** stay held to their values: one of PostgreSQL becomes an `ENUM`, and the other way it becomes `text` with a `CHECK`. A `SET` becomes plain text.
- **Vectors** go between MariaDB and MySQL byte by byte, and to PostgreSQL as text with a list of numbers. An `xmltype` of MariaDB becomes `xml`, or text on MySQL. An `oid8` becomes `bigint unsigned`.
- **Text keys** from PostgreSQL get `utf8mb4_bin`, or `a` and `A` would be the same key.
- Not copied: checks, triggers, rights, what a link does on delete, links of several columns, and indexes on expressions or part of a table. The dialog says what is lost for each table.
- `npm run test:db` copies every kind of value between PostgreSQL, MariaDB and MySQL, each way and back.
- The two sides are called **Source** and **Destination**, here and in compare, with all of their name: `PROD.shops.ebooks`, and with the schema on PostgreSQL (decided 2026-12-25).
- **A new database** is made by `app/db/newdb.ts`. It cannot be in a transaction, so it is a statement of its own (`alone`). For a copy, `newSide` stands in for a database that is not there yet, and is empty until the copy runs. Only one that this copy made is ever dropped, and never when it is not known whether the copy was kept.
- **MariaDB before 10.7 has no `uuid`**, so it becomes `varchar(36)` there, and that is said. `newer` in `mariadb.ts` knows which types a version has. A new table for a file goes by the same.
- **Back up first** is an option for each target table that is already there, as in 6a: the same sizes, names and limit (`backupName` and `Link.size` in `app/db/`, `sizeOf` and `BIG` in `dbcompare.ts`). Asked for 2026-12-25.
- Done when: stopping a copy half way leaves the target as it was.

**6c.** Compare the rows of one table with those of another. It only reads.
- Code: `app/db/rowcompare.ts` plans it, walks both tables and keeps what differs. It runs in the app itself and reads as a copy does (`give` and `more`), each side as of one moment. In the window `features/sql/store/rowcompare.ts` and `RowCompare.vue`, which is a side of the tab of 6a. **Compare with...** asks for the structure, the rows, or both.
- **Rows are matched by the primary key**, which has to be of the same columns on both sides. A view, or a table without one, is refused with why.
- **Both are read in the order of the key and walked side by side**, so neither is in memory whole. Servers sort text in different ways, so a key of text is sorted by its bytes, which needs a sort on the server where the index has another order. Numbers, times and bytes keep the order of the index. Each row is checked to come after the last one: out of order it stops, as rows would look like they were missing.
- On MariaDB and MySQL `a` and `A` can be one key. Here they are two, so one shows as only in the source and the other as only in the destination.
- **What counts as the same:** 1.5 and 1.50, a time with and without zeros at its end, and JSON with its keys in another order. Text has to be the same to the letter. Numbers in JSON keep all of their digits.
- Columns that only one side has are not compared, and named. Others can be left out, such as `updated_at`, and then it is read again.
- All differences are counted. The first 10,000 of each kind are kept, or 16 MB of them, and of a long value its first 64 KB. They are in the memory of main, which gives a page of 200 at a time, and go with the tab, the connection and the lock.
- `test/sql/rowcompare.live.test.ts` has keys whose order is easily wrong, on each server.
- Done when: it finds exactly the rows that a test changed, with keys of text and of several columns too, and stopping it leaves no connection behind.

**6d.** Make the rows of one side like the other, from **Apply…** above the rows. Either side can be the one that is changed.
- Code: `app/db/rowapply.ts` plans, runs and saves it in the app itself, and writes as a copy does (`take`, `edits`, `put` and `keep`). `app/db/sqlfile.ts` writes the file. In the window `features/sql/store/rowapply.ts` and `RowApplyDialog.vue`.
- Updating, adding and deleting are chosen apart. **Deleting is never chosen for you.** The table can be copied first, as in 6b.
- **Both tables are read again**, as only a part of what differs was kept. A hash of all differences has to be that of the comparison, else nothing is written and it asks to compare again. Before that the table is locked for others that write, who can still read it, so it cannot change in between.
- **All or nothing.** It is one transaction: rows that go, then rows that change, then new ones, so that a new one can have a value that was unique to one that went. The server has to say that it changed as many rows as were sent. A table that cannot take rows back, such as MyISAM, is refused, but its SQL can be saved.
- Up to 32 MB of differences wait in memory. When there is more, both tables are read once for each kind of change.
- A column that was not compared stays as it is in a row that is there, and is filled in a new one. One that the database works out is never written.
- **Save SQL…** is in this dialog and in that of 6b, with what is chosen there. Where to is asked by the main process. It also works for a group that is read-only, as nothing is changed. For rows it has them as they are at that moment, and it does not check anything when it is run later.
- The file is one transaction, except for how tables are made on MariaDB and MySQL, which cannot do that. It says so at its top.
- `test/sql/rowapply.live.test.ts` applies both ways on each server, and has each server's own program run the saved files.
- Done when: a comparison afterwards finds no difference, one that fails or is stopped leaves all as it was, and a saved file does the same as **Apply**.

**6e.** Compare the rows of all tables of two schemas, from **Compare schema with…**, which asks for the structure, the rows, or both.
- Code: `features/sql/store/rowlist.ts` asks for one table after another with `count`, so that main keeps none of the rows. `RowList.vue` shows how many differ in each.
- Tables are matched by name. Views and the copies that OwlShell made are left out. One that cannot be compared, such as one without a primary key, is always listed with why, as it would look the same otherwise.
- **A table opens in a tab of its own**, which reads it again and has all of 6c and 6d. Rows are applied there, one table at a time: a whole schema at once would need the order of its foreign keys.

**6f.** The same between two products, in either direction, for 6c, 6d and 6e.
- **Each value is read as a copy would write it into the other** (`carry.ts`), so what differs can be written as it is. `alikeAcross` in `rowcompare.ts` says when two such texts mean the same: `1` and `true`, `00ff` and `00FF`, `1e3` and `1000`. Between MySQL and another, numbers in JSON are compared as doubles, since MySQL keeps no more of them.
- Keys that are times are put in order as microseconds, and a uuid by its lower case, also where it is kept as text.
- Columns are matched by their exact names. One whose kinds do not go together, such as a shape and bytes, is not compared, and that is said.
- A list of PostgreSQL is compared with JSON, but never written from it.
- `test/sql/rowacross.live.test.ts` does it for each pair of products and both ways.
- Done when: a table that OwlShell copied to another product is the same in both, a change of any kind of value is found, and applying either way leaves no difference.

## Step 7: export and import
**7a.** Export one table, from its menu or the button above its rows, or many, from the menu of the **tables** heading.
- Code: `app/db/export.ts` plans and writes it, in the app itself. It reads as a copy does (`give` and `more`, all tables as of one moment), and has its types from `carry.ts`. In the window `features/sql/store/export.ts` and `ExportDialog.vue`.
- **Where to is asked by the main process**, and the window never names a path. One file for SQL or one table, or a new folder with a file per table. A folder that is there is never written into.
- **Nothing half made stays.** It is written as `<name>.<number>.part` beside its place, and gets its name when all of it is on the disk. Failed, stopped, or OwlShell quits: the `.part` is removed, and a file that was to be replaced is as it was. After a crash or a power cut a `.part` can stay.
- **SQL** is for PostgreSQL, MariaDB or MySQL, with names that have no schema, so it goes where it is read. PostgreSQL takes all of it in one transaction. The same is lost as in a copy, and said. Types of its own, such as an enum, are not in the file, so an enum becomes text with a `CHECK` for PostgreSQL.
- **CSV and JSON**: times with a time zone are in UTC, bytes are hex after `\x`, and shapes are WKT. In CSV an empty text is `""`, so it is not taken for NULL. In JSON numbers keep every digit, also those too big for JavaScript. MariaDB does not say that a text is JSON, so there it stays text.
- `npm run test:db` has each server's own program (`psql`, `mariadb`, `mysql`) read the files, for each pair, and compares the values. Within one product, both compare as the same with step 6.
- **The result of a query**, from the button below its rows: what is on screen, in that order, and it is not run again. It has the values as they are shown. SQL is `INSERT`s for a table you name, for the same product, as a result does not say enough of its columns to make one. Two columns of one name get a number.
- **More than the 10,000 rows that are kept**: all of them when it was one statement that reads. It is then run again on a connection of its own, in a transaction that can only read, so what the tab itself set or has in a temporary table is not there. Otherwise only the kept ones, and that is said.

**7b.** Import, in parts. The first one is a CSV file into a table that is there, from the table's menu or the button above its rows.
- Code: `app/db/csv.ts` turns bytes into rows, and `import.ts` plans and runs it in the app itself. It writes as a copy does (`take`, `put` and `keep`). In the window `features/sql/store/import.ts` and `ImportDialog.vue`.
- **Which file is asked by the main process**, and the window only learns its name. One that has changed since it was looked at is not read. `.gz` is unpacked on the way.
- **Guessed from the first megabyte, and yours to correct**: the separator, the encoding (UTF-8, UTF-16 or Windows-1252), how NULL is written, whether the first row has names, and where each column goes, by name or else by place.
- **All or nothing.** It is one transaction. When rows are refused, halves of that part are tried again behind a savepoint until one is left, so its line can be named, and then all of it is taken back. A table that cannot do that, such as MyISAM, says so before, and how far it got after.
- An empty text is NULL for whatever is not text, as many programs quote everything. Times are UTC unless they say otherwise. A row that refers to a later one is refused, as the server looks at links while the rows come in.
- **JSON files** go the same way. `app/db/json.ts` reads one list of objects, or objects one after another. The whole file is read when it is chosen, as any row can have a name that the others lack. A value stays as it is written until its column is known, so big numbers keep every digit, and what is wrong is said by row instead of line.
- A list goes into an array of PostgreSQL. A text with an object or a list in it becomes that in a JSON column, since MariaDB keeps JSON as text.
- **A `.sql` file** goes into a database, from its menu or that of its tables. `app/db/pieces.ts` cuts it into statements as a stream, and `script.ts` reads all of it once to show what is in it, and once more to run it. `features/sql/store/script.ts` and `ScriptDialog.vue` are the window's.
- It reads what `pg_dump`, `mysqldump` and `mariadb-dump` write: rows after `COPY … FROM stdin`, which go in as an `INSERT`, and `DELIMITER`. Other commands of `psql` are refused, and so are archives (`-Fc`) and files that are not UTF-8.
- PostgreSQL runs it as one transaction, and the file's own `BEGIN` and `COMMIT` are left out. What cannot be in one, such as `VACUUM`, or a `ROLLBACK`, is refused before anything runs. On MariaDB and MySQL it is one only when the file does nothing but change rows. Otherwise each statement stays, and the dialog says so before and after.
- **A key that is there already**: import nothing, skip the row, or update it, in only the columns that come from the file. `ON CONFLICT` of PostgreSQL names the primary key. `ON DUPLICATE KEY UPDATE` of MariaDB and MySQL goes by any unique column, so it could change a row with another key. A guard gives the key a value that it cannot hold when the row found is another one, and the server refuses that. It must not be NULL for an id that numbers itself, which would become 0. A counter beside it says how many rows were there.
- **A new table for the file**, from the menu of the **tables** heading. `app/db/guess.ts` reads every value once for each way to read the file, and takes a type only when nothing is lost by it: `007`, `+84…` and dates that do not exist stay text. In JSON a text that looks like a number stays text too.
- Names become `full_name` for "Full Name", so that SQL needs no quotes. The primary key is `id` when every row has another one. Name, type and key can be changed, and columns left out. The `CREATE TABLE` is shown with the `INSERT`.
- It is made without `IF NOT EXISTS`, so one that is there is never touched. PostgreSQL makes it in the same transaction. MariaDB and MySQL make it before that, as InnoDB, and it is dropped again when the import fails or is stopped. If that cannot be done, the dialog has the SQL for it.
- **A row that does not fit** stops the import, or is left out if you choose that. What was refused is tried again in halves, each behind a savepoint, until it is one row. `rowOf` in `plain.ts` says which errors are about a row. Anything else, such as a lock or a full disk, still takes all of it back, and so does a file of which no row fits.
- The first 100 are listed with the server's reason, and all are counted. Only their line numbers are kept: **Save those rows…** reads them from the file again, so it must not have changed. A row that refers to a later one is tried again within its part of 1,000 rows, but not when rows that are there are skipped or updated. Tables that cannot take rows back do not have the choice.
- Done when: an export imported into an empty database compares as the same with step 6, and the password is not in `ps` output while `pg_dump` runs.

**7c.** The database's own programs, for a whole database. `app/db/native.ts` finds and runs them, `app/db/relay.ts` is how they connect, and `features/database/store/native.ts` and `BackupDialog.vue` are the window's.
- **`relay.ts`** listens on a socket in the connection's process, and connects as `worker.ts` does. The program speaks without TLS and the server with it, so what they say of that is changed on the way: for PostgreSQL the ways to sign in lose `-PLUS`, and for MariaDB and MySQL the packets are numbered anew until the program is in. Anything that comes before TLS and does not belong there ends it.
- **The socket and the password** are in a folder of mode `0700` under `XDG_RUNTIME_DIR`, made for one run. A crash can leave one, and the next run removes it. The environment is cleaned of `PG*` and `MYSQL*`, and no settings of your own are read.
- **Which program:** `pg_dump` of the version nearest above the server's, as a newer one can write what an older server does not know. `pg_restore` is the nearest that can read the file. For MariaDB its own, or else MySQL's, which works and is said. Not the other way round. Folders that you chose are in the setting `dbTools`.
- **`SET transaction_timeout = 0`** is in all that comes from version 17 on, and a server before 17 refuses it. `script.ts` leaves it out, and `relay.ts` puts another in its place for `pg_restore`, which has no option for it.
- **Some tables**, from the export dialog (`tables` in `BackupWish`): `--table` for `pg_dump`, with the name in quotes so that nothing in it is a pattern, and the names after the database for the others, without routines and events. An empty list is refused, as the program would take it for all of them. `pg_dump` leaves out types and functions then, and the dialog says so.
- `mysqldump` can end well on a cut connection, so its last line has to be there too.
- The live tests run each server's own programs out of its image (`test/helpers/tools.ts`).

## Step 8: users and rights
Looking is built, and so is changing rights and groups (`app/db/granting.ts`): `app/db/roles.ts` asks, `app/db/grants.ts` works out what comes of `SHOW GRANTS`, and `DatabaseRole.vue` shows it.
- **PostgreSQL** says itself what somebody can do (`has_table_privilege` and the like), so that is what is shown. The access lists only say why. The rights there are come from `acldefault`, so a newer version's are there too.
- **MariaDB and MySQL** only say what was given. Roles are followed, with those that are not on from the start marked. Of the patterns that fit a database, only the closest counts, as on the server. MariaDB puts the hash of a password in `SHOW GRANTS`; it is dropped where the line is read, and never leaves that process.
- Without SELECT on the database `mysql`, a user sees themselves and the roles they have, and the list says so.
- `test/sql/dbroles.live.test.ts` signs in as each user, tries each right, and compares.

- **What was asked for is looked at again before it is kept.** PostgreSQL passes over a `REVOKE` of what somebody else gave, and a `GRANT` that one may not give, with only a warning. All of it is then taken back, and said. MariaDB and MySQL keep each statement.
- **A database on MariaDB and MySQL goes by its closest pattern.** Rights that were given for `sh%` end where there is a grant on `shop` alone, so that is refused. An `_` in a name is written with a `\` in front, or it would let them into other databases.
- A role that is joined is made one that is on when they connect: MariaDB has room for one, MySQL for all.

- **Users (`app/db/accounts.ts`).** The plan has a hole where the password goes, and dots are shown there. The password is only sent with "run it", is kept nowhere, and is taken out of what the server says went wrong.
- PostgreSQL gets the SCRAM form and MariaDB the hash, both made here, because both write a statement in their log as it came. MySQL has to have the password itself, and hides it in its log. MariaDB gets it too for `ed25519`, or where a plugin checks new passwords, and then a note says so.
- `DROP OWNED` clears one database only. With something of theirs in another one, dropping is refused with its name.
- MariaDB cannot rename a role.

The SQL is built per engine in main. The one screen where a mistake locks you out, so test it against real servers more than the others.
- Done when: rights shown for a user match what that user can really do, group and public rights included.

## Step 9: MongoDB
See [mongodb.md](mongodb.md).

## Step 10: finish
As in the plan. `packaging/deb.js` copies `ssh2` and what it needs by name, so each driver is added there **in the step that adds it**, or the installed app breaks before step 10.

As it was built:
- Most of it came with the steps before: tabs come back, SQL is kept encrypted, and the drivers are packed.
- **Ctrl+K** says what a tab of a database shows, and finds tables and collections by name, first those of the group you are in. It only knows the lists that were read, so not a schema you never opened (`app/renderer/src/features/groups/searchhits.ts`).
- **Ctrl+Shift+F** goes to the search of the list, as there is no terminal text to go through. **Ctrl+Shift+T** is a new query.
- The package was built, unpacked and used with PostgreSQL, MariaDB and MongoDB.

## Step 4b: several databases
[What it does](group-types.md#several-databases-in-one-group). It comes before step 5, because every screen after it has to know which database it is in.
- `database` in a connection becomes the one to open first, and may be empty. `databases`, the chosen names, is new. A group without it has the one it was saved with.
- `database` is added to table tabs, query tabs and what is saved of them. A saved tab without one belongs to the group's first database. That is written into the tab, so changing **Open first** later does not move it.
- `app/db/worker.ts` keeps a `Place` (`place.ts`) for each database that was asked for, with a connection of its own on every engine. Sharing one on MariaDB and MySQL would let a slow database hold up the others, and leave a name without its database to mean whichever was used last. All are in the one process of the group, and share its SSH tunnel.
- Everything that is asked for by group id now names the database too: the list, pages, values, saves, query runs and `owl-db`. Main checks that the name is one of the chosen ones, and takes an agent's from its query tab, never from the agent.
- A database name comes from the server and can hold anything, so it is quoted as every other name is.
- Done when: rows of two databases are open side by side and saved each to its own; a query runs where its picker says, after a restart as well; a group saved by an earlier version opens as before; one database failing leaves the others working; a server with 500 databases connects without listing them; and an agent on PostgreSQL cannot read another database.

## What the mockup does not show
Nothing that is known of. Closing something with changes that are not saved asks the plain question the rest of the app does (2026-12-25).

## Where the mockup is simpler than real databases
1. **Primary keys.** It takes the first column as the key. Real keys can be several columns, so a row is known by a list of values from step 3a on.
2. **Pages without a sort.** Its SQL has `LIMIT` and `OFFSET` and no `ORDER BY`, so a page can repeat or miss rows. Order by the primary key when nothing else is chosen, and show that in the SQL pane.
3. **Row counts.** It shows an exact count beside each table. On a big table that is slow, so show the database's own estimate, marked `~`, and count exactly only when asked and before a truncate or drop.

## Decided
1. **A query tab comes back after a restart** with its SQL and without its rows, asleep until it is run. The SQL is encrypted. Part 3b does this.
2. **MySQL is supported as well as MariaDB.** They differ in [more than the name](group-types.md#mariadb-and-mysql), so each is checked by itself from 2b on.
