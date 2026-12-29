# Moving to TypeScript

**Status: done.** All six steps are. Of step 3, a paired device was only tried with two copies on one computer, through the real relay, and not yet with a second machine.

**Goal:** a wrong field name, a missing argument or a message nobody handles is found by a command, not by using the app. It comes before the [database work](group-types-build.md), which will add the most code yet and should start out typed. **That work, group types included, starts only when every step here is done.**

## The rules
- **The app does not change.** No new features and no redesign in these commits. A bug found on the way gets a commit of its own.
- **Small steps.** The app runs and every test passes after each commit. JavaScript and TypeScript live side by side until the end.
- **Rename and type in one commit, a few files at a time**, with `git mv`, so the history can still be followed.
- **New files are TypeScript** from the end of step 1.
- **Types are not checks.** They are gone when the app runs. Whatever comes from a settings file, a paired device, a server or a database is still checked by code, as `servers.ts` does now, and is `unknown` until it has been.
- **No `any` to make an error go away.** Use `unknown` and look, or leave the file for later.

## What was tried first
Checked with Electron 45.8.2 (Node 24.24), from a checkout and laid out as the package is:

| Question | Answer |
|---|---|
| Does the main process need a build step? | No. Electron runs `.ts` files itself, by removing the types. It does **not** check them |
| Does that work once installed? | Yes, in the same folder layout as the `.deb`. The real `.deb` is still to be tried |
| Can `.js` and `.ts` files use each other? | Yes. A `.js` file can `require("./x.ts")`, and a `.ts` file can `import` from a `.js` one. The file ending has to be written out |
| Can `preload.js` be TypeScript? | No. It is loaded another way, and fails. It stays JavaScript |
| `enum`, `namespace`, `import x = require()`? | Not allowed: they need a real compiler. Use lists of allowed words, such as `"shell" \| "files"` |
| Can Vue files be checked? | Yes, by `vue-tsc` 3.4 with TypeScript 6.0. TypeScript 7 was not tried with it |

**`.ts` files use `import`, not `require`.** In a `.ts` file, what `require` returns has no type, so the types would stop at every file's edge. So `__dirname` becomes `import.meta.dirname`, and a `require` inside a function stays late as `await import()`, or moves to the top if nothing needed it late. There are about 24 to look at.

## The size of it
| Part | Files | Lines |
|---|---|---|
| Main process | 46 | 7,400 |
| Window scripts | 30 | 3,800, without the emoji list |
| Vue components | 38 | 4,200 |
| Tests | 48 | 4,300 |

A loose check of the main process as it is today finds 123 errors.

## Step 1: Set up
- Add `typescript` (6.0), `vue-tsc`, `@types/node` and `@types/ssh2`, all for development only. The others bring their own types.
- Two settings files, since the main process has Node and the window has a page: `tsconfig.main.json` and `tsconfig.window.json`. Strict for `.ts`; `.js` is allowed and not checked. Turn on `erasableSyntaxOnly`, which refuses what Electron cannot run, and `verbatimModuleSyntax`.
- `npm run typecheck` runs both at the same time. `npm test` takes `.test.ts` too.
- **Fix `packaging/deb.js`.** Its check that every dependency is packed reads only `.js` files and only `require`. As it is, a `.ts` file that needs something missing would pass, and the installed app would not start. It has to read `.ts` and `import` as well.
- Move `app/paths.js`, the smallest, to prove the whole way through.
- **Done when:** the app starts from a checkout, in `npm run dev`, and from an installed `.deb`, each with that one `.ts` file in it, and a deliberate type error fails `npm run typecheck`.

## Step 2: The shared types
Types only, in `app/types/`. This is where most of the gain is.
- `settings.ts`: what is in `settings.json`: groups, saved tabs, workspaces, servers.
- `state.ts`: a tab and a group in the window. A tab is one of several kinds, told apart by `kind`, so code that forgets one is an error. Group types and database tabs then fit in as new kinds.
- `ipc.ts`: every message between the window and the main process, with what goes in and what comes back. There are about 86 handlers and nothing checks them today.
- What main answers with is checked from step 3 on, through `MainIpc` in `wiring.ts`. The types cannot see that a message has nobody to answer it, so `test/messages.test.ts` compares the names, both ways.
- `window.owl` gets its type from `ipc.ts`, and `preload.js` is checked against it through a typed comment.
- `protocol.ts`: the messages between paired devices. Their form must not change, since the other machine may be older.
- **Done when:** renaming a message on one side only is an error.

## Step 3: The main process
From the files nothing depends on, to the ones that depend on everything. Each row is one or two commits.

| Order | Files |
|---|---|
| 1 | `groups` `closing` `safefile` `suggest` `marks` `knownhosts` `protocol` |
| 2 | `run/`: `jsonc`, `detect/util`, each detector, `index` |
| 3 | `store` `secrets` `servers` `lock` `identity` `notify` `agents` |
| 4 | `files` `git` `usage` `askpass/index` |
| 5 | `sftp` `transport` `remote` `network` |
| 6 | `sessions` `diffwindow` `instance`, then `ipc` |

- `ipc.js` was 577 lines of handlers for everything. It is split by subject: `ipc/files.ts`, `ipc/git.ts`, `ipc/servers.ts` and so on. The database gets its own file there.
- `main.js` stays JavaScript and is short; the rest of it is in `start.ts`. It has to choose the settings folder before anything else loads, and `import` lines always run first.
- `askpass/helper.js` stays JavaScript: `ssh` starts it as a program of its own.
- **Done when:** besides those two and `preload.js`, no `.js` is left in the main process, all tests pass, and these work by hand: a shell, a sandboxed tab, an SSH server with its files, a paired device, the lock.

## Step 4: The window's scripts
- Small ones first: `util` `md` `hl` `diff` `find` `filetabs` `filetree` `groups` `spaces` `workspace` and the like, and the `.mjs` ones, which become plain `.ts`. `main` and `diffmain` are named in `index.html` and `diff.html`, so those change with them.
- Then `shortcuts` and `terminals`.
- `store.js` last. It is 1,400 lines and does everything. Split it by subject first, still in JavaScript and with the same exports, so nothing that uses it changes. Then type each part.
- `emoji-data.js` stays as it is: it is made by a script.
- **Done when:** all of them are `.ts` and `npm run typecheck` is clean.

## Step 5: The components
- `<script setup lang="ts">`, with typed props and events. Start with the ones the group types work will change: `GroupDialog` `Sidebar` `TabBar` `FilesPane` `FileView` `ServersDialog`.
- **Done when:** every component is checked, its template too.

## Step 6: Finish
- Move the tests to `.ts`, a folder at a time. The same number must pass before and after.
- Turn off `allowJs` where nothing needs it. Add to `AGENTS.md`: new code is TypeScript, and run `npm run typecheck` and `npm test` before a commit.
- Update [architecture.md](architecture.md).
- As it turned out, all three settings files still need `allowJs`: the main process for `preload.js`, which is checked through its comment, the window for `emoji-data.js`, and the tests for that and `packaging/imports.js`. The tests have a settings file of their own, `tsconfig.test.json`, since they use both Node and the window's files.
- **Done when:** the only `.js` left in `app/` and `test/` is `main`, `preload`, `askpass/helper` and `emoji-data`, and `npm run typecheck` and `npm test` are clean. Then the group types work begins, at part 1a.

## What can go wrong
| Risk | What we do |
|---|---|
| Two agents work in one folder, and files are being renamed | Only one works in `app/` until all the steps are done. Docs and the mockup are safe |
| Nobody runs the check, so the types drift from the truth | `npm run typecheck` goes beside `npm test`, and into `AGENTS.md` |
| A `require` with the old file ending is only found when that line runs | After each rename, search for the old name, and start the app |
| `import` runs in another order than `require` did | Look at what a file does as it loads before moving it. `instance.ts` and `lock.js` matter most |
| Windows is not checked | Same as today. Nothing here depends on the system |

## Not in this plan
- A bundler for the main process, a linter or a formatter, and other package upgrades.
- Moving `preload.js`. It is short, and checked through its comment.

## Decided
- The database and group types work waits until all of this is done.
- The window's store is split by subject, into the `store/` folder of each feature in `app/renderer/src/`. The database tabs would otherwise make it larger still. What a component uses is still imported from one place, `store.ts`, which lists it.
