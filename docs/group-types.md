# Group types: Shell and Database

**Status: all ten steps are built, for PostgreSQL, MariaDB, MySQL and MongoDB. Never tried: MongoDB Atlas, and databases of many gigabytes.**

**Goal:** a database gets a group of its own. **Shell** holds terminals and file tabs side by side, as every group does today. **Database** holds the data of one login on a PostgreSQL, MariaDB, MySQL or MongoDB server, with the databases you choose from it.

## The rules
- Each group has a `type`, chosen when it is made and fixed after that. Groups you have now become Shell.
- Tabs of different types never mix. Dragging a tab, or using Move to group, into another type is refused.
- **+** does the obvious thing: a new shell or a new query.
- Any type can be a sub-group, so one project can be `shop` and `shop / db`.

## Step 1: Group types
- **New group** asks for the type. In the sidebar a Shell group keeps its colour swatch, and a Database group has the icon of its engine: an elephant for PostgreSQL, a seal for MariaDB and MySQL, a leaf for MongoDB. The tooltip names it, and group settings show only the fields that type needs.
- Files stay as they are: the Files button in a Shell group's tab strip, **Browse files** in the servers list, and Ctrl+click on a path in a shell. A Database group has no Files button.
- Fix a small gap that exists today: the same local file opened from a shell and from the explorer gets two panel tabs. Make it one, so you never edit two copies.

## Step 2: Database groups and connecting
- One group is one login on one server: engine, host, port, user, password, the database to open first, TLS, SSH server, read-only, and **Test connection**.
- `app/databases.ts` checks and stores connections, as `servers.ts` does. Deleting the group deletes its connection and password.
- Passwords go in `secrets.ts`, under the keyring and master PIN. With no keyring, ask on each connection.
- `app/db/`: one adapter for PostgreSQL (`pg` with `pg-cursor`) and one for MariaDB and MySQL (`mariadb`), in the main process only and refused while locked.
- **MariaDB and MySQL are two engines** that share a driver and a form. The server says which it is on connecting, and from then on the name, the SQL and what is offered follow that. See [where they differ](#mariadb-and-mysql).
- SSH tunnels share the sign-in and host key check in `sftp.ts`. Jump hosts stay unsupported, as for files today.

## Step 3: Browse and query
- A panel lists tables, views and sequences by schema. Each section folds, stays as you left it, and opens while you search. Clicking a table opens it as a tab with sort, filter and paging.
- Every table tab has a raw SQL pane above its rows. It shows the SQL behind them and follows the filter, sort and page; edit it to run your own, or open it as a query tab.
- Every column can be made wider or narrower by dragging its right edge, with the arrow keys when that edge has the focus, or fitted to what is in it by a double-click. The widths belong to the tab and are not written down.
- The list on the left and the agent beside a query are made wider or narrower the same way, by the edge between them and the middle. In a narrow window, where the agent is below the query, its top edge is dragged. A double-click gives the usual size back. These sizes hold for every Database group and are kept after a restart.
- Every column sorts from its header: up, down, then off. In a table tab the database sorts the whole table; in SQL results only the rows that were kept are sorted, and the SQL is left alone.
- Query tabs: Ctrl+Enter to run, cancel, time, row count and errors. Results load a page at a time, 500 rows unless you chose another size, with exact numbers.
- **While you type SQL, what could come next is suggested**: tables where one is due, columns of the tables in the query with their type, what a foreign key joins on, functions of that engine and words of SQL. Behind a table or its short name and a dot there are only its columns. Names that need quotes get them. It opens by itself or with Ctrl+Space; Enter or Tab takes one and Escape closes it. The columns of a table are read once, when a query names it, and again after a `CREATE`, `ALTER` or `DROP`.
- A query tab comes back after a restart with its SQL and no rows. Nothing connects or runs until you ask.
- Copy cells, or export as CSV or JSON.

### Several databases in one group
It holds for every engine, MongoDB too.

- **The list shows only the databases you choose.** A server can have hundreds, so OwlShell never lists them all by itself. A new group starts with the one in **Open first**, and a group made before this keeps the one it has.
- **+** beside "databases" opens the chooser: a search, a checkbox for each database, and how many are shown. **Choose databases…** in the menu of a database opens it too. The server is asked for its databases only then. System databases are left out, and those the login may not open are shown greyed. The choice is saved with the group.
- **Schemas are chosen the same way** on PostgreSQL, for each database by itself: the line under its name, such as "3 of 40 schemas", or **Choose schemas…** in its menu. All are shown until you choose, and with all of them on, ones that are made later are shown too. Leaving one out closes no tab.
- **Open first** may be empty. The group then connects with nothing in the list and offers the chooser. PostgreSQL always needs a database to connect to, so it uses `postgres` for that, and says so if it cannot.
- A chosen database is folded until you click it, and is opened then. One that cannot be opened says why under its own name, with **Try again**; the others go on working. One that is no longer on the server stays in the list and says so, until you leave it out.
- **New database…** is in the menu of the "databases" heading and of a database, and in the chooser. It asks for a name and shows the SQL. The new one is shown and opened. On MariaDB and MySQL it takes all letters (`utf8mb4`).
- The chooser is the one place where databases are shown and hidden. Leaving one out closes the tabs of that database, asks first if rows in them are not saved, and changes nothing on the server.
- **A tab belongs to a database.** Tables of two databases can be open side by side. A tab names its database when it is not the one opened first, and comes back in the same one after a restart.
- **A query tab says where it runs**, in a picker beside Run that has the chosen databases. Changing it clears the result and keeps the SQL. What the query had open in the other one ends, a transaction too. It cannot be changed while a query runs. **+** makes a query in the database of the tab you are in.
- The Save dialog and the questions before `DROP` and the like name the database.
- Search looks in the databases that are open, and at the names of the others in the list.
- Password, SSH, TLS, read-only and what agents may do belong to the group, and so hold for all of its databases. Users and roles are the server's, and are listed once, below the databases.
- Each open database has a connection of its own, so a slow one keeps no other waiting. On **PostgreSQL** a query cannot join two databases. On **MariaDB and MySQL** it can, so `archive.orders JOIN crm.users` works, also with a database that is not in the list. A foreign key into another database opens that one if it is shown.
- **The list is for order, not protection.** Leaving a database out does not stop SQL from naming it. Only the rights of the database user do.
- **An agent works in the database of its query tab**, and `tables` and `describe` tell it about no other. On PostgreSQL its queries cannot reach another either. On MariaDB and MySQL a query it runs can name any database the user can read, and OwlShell does not try to guess that from the SQL: the setting that lets agents run SQL says so.

### An agent beside the SQL
Ask Claude Code, Codex or OpenCode 2, and later Gemini, for a query in your own words. It knows the tables, and writes the SQL straight into the pane. You read it and run it.

- An **Agent** button on a query tab opens a terminal beside the SQL pane, with the agents from Settings to choose from. It belongs to that query tab and is not a tab of its own, so a Database group still holds no shells. Closing the query tab ends it, and asks first while the agent is working.
- The agent gets a few tools, called `owl-db`, which work only in that terminal and only for that query tab:

| Tool | What it does |
|---|---|
| `info` | The engine and its version, the database, and whether the group is read-only |
| `tables` | Tables and views, by schema |
| `describe` | Columns, types, keys, indexes and what it refers to |
| `show` | The SQL in the pane, and the error if the last run failed |
| `write` | Puts SQL in the pane |
| `run` | Runs one read-only query and prints its rows, if the group allows it |

- **Group settings has "Agents can run read-only SQL"**, off to begin with. Off, an agent only writes: `run` is refused and says so, and nothing reaches the database until you press Ctrl+Enter. On, it can try a query and look at the rows before it writes the SQL for you.
- **What it runs can only read.** One statement at a time, on a connection of its own, in a read-only transaction that is always rolled back, with a time limit and at most 100 rows. The group's settings can make that 500, 1,000 or 2,000, which holds from the agent's next query. The tab lists every query it ran. Changing data stays yours, with the option on as well.
- A read-only transaction stops writes to tables, not everything: a function can still do things outside of one, such as end another connection or write a file on the server. A database user that can only read is the real protection, and the option says so.
- What is in the pane is run by you alone. The questions before `DROP`, `TRUNCATE`, and `UPDATE` or `DELETE` without `WHERE` are asked as always.
- **It never writes over your typing.** If you changed the SQL since the agent last read it, the write is refused and the agent is told to look again. One Ctrl+Z takes back what it wrote, and the pane says which agent wrote it.
- **It never gets the password or the address.** With the option off it gets the structure and no rows. An error is passed on in the database's own words, and those can have a value in them.
- **You allow it for each group**, off to begin with, and can take it back in the group's settings. The question says that the names of tables and columns, the SQL in the pane and its errors go to the company behind the agent. Turning on read-only SQL says that rows do too.
- While OwlShell is locked, `owl-db` is refused.
- **What it does not protect against:** an agent is a program running as you. It could use `psql` with a password it finds in your project, as it can in any shell. This only makes sure OwlShell gives it no way to.

## Step 4: Edit rows safely
- Only in tables with a primary key. Changes wait in the table until **Save** or **Revert**; one row can be reverted by itself.
- **Save** first shows the exact SQL and where it will run. Once confirmed, it runs in one transaction, with values as parameters.
- Roll back if any update or delete does not touch exactly one row, or if a row is not what it was when you loaded it.
- What is not saved stays through a lost connection and the lock, in memory only. Closing the tab, the group or the app asks first.
- Read-only groups open read-only sessions, which stops accidents; a restricted database user is the real protection.
- Ask before `DROP`, `TRUNCATE`, and `UPDATE` or `DELETE` without `WHERE`.

## Step 5: Change the structure
- In a table's Structure view: add, edit and remove columns and indexes. Views and sequences are listed beside the tables, and can be added, edited and removed there.
- **New table** from the **+** or the right-click menu of the **tables** heading: name, columns, primary key, automatic numbers, defaults and foreign keys, with the `CREATE TABLE` below as you type.
- Right-click a table for **Modify table**, which opens its Structure view, **Truncate table** and **Drop table**, beside the copy and compare of step 6. Views and sequences have Modify and Drop.
- Truncating or dropping a table says how many rows go with it. After truncating, PostgreSQL carries on numbering and MariaDB starts again from 1, so say which. Never add `CASCADE`: if views or foreign keys still use the table, list them. MariaDB does not protect views, so OwlShell has to check and warn.
- One change at a time, each in a form that shows its SQL as you type. Nothing runs until you confirm. Removing says what is lost.
- Editing a MariaDB column restates all of it, so keep what the form does not show, such as `AUTO_INCREMENT`, comments and collation.
- PostgreSQL runs several steps in one transaction. MariaDB cannot take back a structure change, so say so before running more than one.
- If the database refuses, because a view uses the column for example, show its reason and keep the form open.

## Step 6: Copy and compare tables
- Right-click a table for **Copy to…** and **Compare with…**. Both ask for a target, which can be another Database group, on either engine. They work from a read-only group too; only a copy's target must be writable.
- Right-click the **tables** heading for the same with many tables: choose which to copy, then one target. Compare takes the whole schema, matched by name, and opens an overview that leads to each table.
- With many, tables that others refer to go first, and links between the copied tables are kept. A table already there is skipped unless you choose to add or replace its rows.
- Rows pass through OwlShell in batches, so the two servers never need to reach each other. Show progress, and allow stopping.
- Copy structure and rows, structure only, or rows only. Between engines, show the new column types and what is lost, such as time zones. With one table, foreign keys are not copied.
- The target can be a **new database**, which the copy makes first, and removes again if it fails or is stopped. On PostgreSQL the tables keep the name of their schema there, unless you give another.
- Never overwrite: an existing table needs another name, or rows only, with a choice to add rows or delete the old ones first. The same id twice stops the copy.
- Copy rows in one transaction. If it fails or is stopped, roll back, and drop the new table only if this copy made it. After a copy, move the id numbering past the highest id.
- Compare opens a tab with how both are made, side by side: columns, indexes, and the query of a view. It changes nothing.
- With one table, compare can show the **rows** instead, or both: which changed, with the old and the new value in the cell, and which only one side has. Rows are matched by their primary key, also between PostgreSQL, MariaDB and MySQL. Columns can be left out. With a whole schema it counts the rows that differ in each table, and a table opens in a tab of its own.
- **Apply…** makes the rows of one side like the other: update, add and delete are chosen apart, in one transaction, after a copy of the table if you want. **Save SQL…** there, and where the structure is applied, writes the SQL to a file instead, also for a read-only group.

## Step 7: Export and import
- **Export…** on a table, or on the **tables** heading for many: SQL, CSV or JSON, with a sample of the file before you save. SQL makes one file; CSV and JSON make one per table.
- Export settings: which columns, SQL written for either engine, dropping tables first, the CSV separator and how NULL is written, one JSON row per line, and compression.
- **Import…** on the **tables** heading takes the same three formats. For CSV and JSON, choose the table, or a new one, and where each column goes. Work out the CSV separator, and let the person change how the file is read.
- If an id is already there: import nothing, skip the row, or update it.
- Check every row before importing. Show the ones that do not fit, and either import nothing or leave those out. The SQL is shown first, as everywhere.
- A `.sql` file can do anything the user may do, so list what it holds and point out `DROP`, `TRUNCATE` and `DELETE`. PostgreSQL runs it in one transaction; MariaDB cannot take back structure changes, so say so.
- Read and write files as a stream in the main process, which opens the file dialogs. Write to a temporary name first, so a stopped export leaves nothing behind.

### With the database's own programs
- An option beside OwlShell's own export and import: `pg_dump` and `pg_restore`, or `mysqldump`, which MariaDB now calls `mariadb-dump`. OwlShell stays the default and needs none of them.
- **Export…** can have its SQL made by that program, for the tables that are ticked. It keeps checks, triggers and what a link does on delete, which OwlShell's own leaves out. It takes whole tables, and only for the same engine.
- **Leave out owners** and **Leave out privileges**, for PostgreSQL, in export, backup and restore. Both are on, as the roles are seldom the same on another server.
- **Back up…** and **Restore backup…** on a database. They save a whole database, with views, functions and triggers, and make or read a compressed `.dump` file. CSV, JSON, choosing columns and writing for the other engine stay with OwlShell.
- Look for them on this computer, and allow a path to be set. Say so when one is missing. `pg_dump` must not be older than the server, so compare the two first.
- Show the exact command before running it. Start it directly with a list of arguments, never through a shell.
- Never put the password in the command, where other users can read it. Use a private temporary file, mode `0600`, and delete it afterwards.
- They connect through OwlShell, by a socket in a folder that only you can open, and only while the program runs. So SSH and the check of the certificate are the same as for everything else.
- `psql` and `mysql` are not used, as they can start programs from inside a `.sql` file. A backup in SQL goes back in with OwlShell's own import, which shows first what is in it.
- Show what the program prints, and its error as it is. `pg_restore` runs in one transaction and stops at the first error.

## Step 8: Users and rights
- A **roles** section in the list for PostgreSQL, **users** for MariaDB. They belong to the server, not to one database. Clicking one opens it as a tab with Rights, Groups and Settings.
- **Rights** is a grid of tables and what may be done with each, plus the database, schema, sequences, and tables made later. Presets set all tables to nothing, read, read and write, or everything.
- Tell apart what was given directly and what comes from a group, from ownership or from everyone, and say which. Only what was given directly can be taken away there.
- Changes wait for **Save** or **Revert**, and Save shows the `GRANT` and `REVOKE` first. PostgreSQL saves them all or none; MariaDB keeps each as it runs.
- Passwords are never shown, not in the SQL either, and never logged. Send PostgreSQL the SCRAM form of a new one, so that the server's log does not hold it.
- Warn about: changing the user OwlShell is connected as, making a superuser, table rights without `USAGE` on the schema, and a MariaDB user who may connect from anywhere.
- Dropping a role that owns something asks who gets it (`REASSIGN OWNED`), and only covers this database. The user you are connected as cannot be dropped.
- If the connected user may not see or change roles, show what can be read, and say why the rest is off.

- **Built so far:** looking, changing rights and groups, and making, changing and dropping users. Rights on tables and sequences made later have a row for each who makes any in a schema, since PostgreSQL keeps those rules by the maker. Only those whose rules the connected user may change are listed. A password is never in the SQL that is shown. On PostgreSQL, dropping somebody who owns things asks who gets them. The user OwlShell is connected as cannot be dropped, renamed or shut out. A click gives or takes a right. Only what was given directly on that one thing can be taken, so not what an owner has, nor rights on some columns alone.
- The list is asked for when it is unfolded. A role has a tab with Rights, Groups and Settings, for one database at a time. A right says where it comes from: directly, as the owner, through a role, from everyone, or from a wider grant such as `shop.*`. One that needs `SET ROLE` first, or is on some columns only, is shown but does not count as had.

## Step 9: MongoDB
A third engine for a Database group, with screens of its own, as its data has no fixed columns. It has a plan of its own: [mongodb.md](mongodb.md).

## Step 10: Finish
- Local file tabs reopen by themselves, as now. Database tabs connect only on click. The SQL of an open query tab is kept encrypted, as saved passwords are: by the system's keyring, and by the master PIN too when there is one. It can hold a secret, such as a password in `CREATE USER`, so it never goes in `settings.json`. With no keyring it is not kept, and the tab says so. Closing the tab removes it, and so does Reset on the lock screen. Rows are never written to disk, except when you export them.
- Shortcuts and search follow the group type. Pack the drivers in `packaging/deb.js`; update the docs and roadmap.

## Checks
- Unit tests for types, refused moves, one panel tab per file, validation, SQL building and restore.
- PostgreSQL, MariaDB and MySQL tested in Docker, directly and through SSH, including wrong password, unknown host key, bad certificate, dropped tunnel and locked app.

## MariaDB and MySQL
MariaDB began as a copy of MySQL, and they have grown apart. Everyday `SELECT`, `INSERT` and `UPDATE` are the same. What matters here is not:

| | MariaDB | MySQL 8 |
|---|---|---|
| Sign-in | `mysql_native_password`, `ed25519` | `caching_sha2_password`, which needs TLS or the server's public key |
| Sequences | Yes, so the list has them | None: no section, no New sequence |
| `JSON` | Text with a check on it | A type of its own, stored as binary |
| Default collation | Its own `uca1400` ones in new versions | `utf8mb4_0900_ai_ci`, which many MariaDB versions do not know |
| Changing a column | `IF EXISTS` and `IF NOT EXISTS` allowed | Not allowed |
| Column types | Also `UUID`, `INET4`, `INET6` | None of these |
| Time limit for a query | `max_statement_time`, in seconds | `max_execution_time`, in milliseconds, `SELECT` only |
| Roles | One default role per user | Several |
| Dump programs | `mariadb-dump`, `mariadb` | `mysqldump`, `mysql` |

- Copy, compare and import between the two count as between two engines: types and collations are translated, or the difference is shown first.
- Where the rest of this plan says MariaDB, check MySQL as well before building that part.

## Not in this version
- Scheduled backups, ER diagrams, renaming tables, changing the primary or foreign keys of a table that exists, and files or databases on paired devices.

## Decided
- **MySQL is supported as well as MariaDB** (2026-12-25), and tested by itself.
- **Query tabs come back with their SQL, encrypted, and never their rows** (2026-12-25).
- **No separate Files groups** (2026-12-25). An explorer beside the shells it belongs to is useful, so file tabs stay in Shell groups and nothing saved has to move.
- **A group is one login, and shows the databases you choose** (2026-12-25). Not one database per group, and not every database on the server: the list could be far too long.
- **An agent can write SQL into a query tab** (2026-12-25), as part 3c. It can run read-only SQL where the group's settings allow it, and otherwise only writes.

## Decisions to confirm
- None at the moment.
