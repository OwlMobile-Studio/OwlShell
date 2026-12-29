# An agent in its own worktree

Open an agent in a copy of the project of its own, on a branch of its own, so that
several can work at once and none writes over another's files.

**Status: all of the [build order](#9-build-order) is built.** `app/worktrees.ts`
makes one, with the folders that were chosen, looks at what is in it and deletes it, and
`features/worktrees/` has the dialogs.

---

## 1. What it does

- **It is a choice, and off** until you turn it on for a repository. An agent opens in
  the group's folder, as it does today. A question does not need a copy, and a copy
  takes space.
- **The menu next to +** always has both ways, and says which one a click gives. See
  [section 2](#2-choosing-it).
- Before the first one it shows the branch, the folder, and **how much space it takes
  and how much is free**.
- The tab shows its branch. Its menu has **Changes**, **Merge…** and **Delete
  worktree…**.
- **Resume** goes back to that folder, as it does for any other.
- Nothing is deleted by itself: not when the agent finishes, and not when its tab is
  closed.
- Only in a group whose folder is in a git repository. Elsewhere the choice is not there.

## 2. Choosing it

**For a repository**, in the group's settings: **Open agents in their own worktree**,
with what one takes and which folders are in it. It is
kept for the repository, so two groups in one project share it. There is no switch for
all repositories, as one click in a large one could then take gigabytes.

**For one agent**, in the menu next to +. The line under the agents is always the
other way, and the dialog it opens has the agents to choose from:

| The repository | A click on an agent | The last line |
|---|---|---|
| Off | The project's folder | In its own worktree… |
| On | A new worktree, and the menu says so | In the project's folder… |

**The dialog** opens when it is chosen for one agent. It has **Always for this
repository**, which is the same setting. Where that is on there is no dialog, unless
space is short.

**Which folders are in it** is chosen in that dialog, with a checkbox and a size for
each folder that git knows. All are ticked at first, and one can be opened to choose
inside it, three deep. **Folders…** in the tab's menu brings one in later, and takes none
away, as an agent can have written there. Files at the top are always
in it. The choice is remembered for the repository, as the
folders that are *not* in it, so that a new folder is in the next worktree.

## 3. The space it takes

The history is shared, so a worktree takes what its files take, and later what is
built in it.

Measured on 2026-12-27:

| | A small repository | A large game, with its art in Git LFS |
|---|---|---|
| The folder as it is used | 0.2 GB | 13 GB |
| **A new worktree** | under 0.1 GB | **3.1 GB**, most of it art |
| After a build in it | | about 4 GB more |

So the size is said first, and there are two ways to make it smaller:

- **Leave folders out.** Git calls it a sparse checkout. The agent does not see them,
  and merging does not touch them. A build that needs one fails there.
- **Delete it when it is merged.** The list in [section 6](#6-deleting) says what each
  one takes.

With Git LFS the size is of the real files, and not of the small ones that git keeps
in their place. When it would leave less than 5 GB free, that is said in the dialog.

## 4. How it works

```
~/Projects/shop/                     yours, on main
~/Projects/shop.worktrees/fox/       Claude.Fox, on owl/fox
~/Projects/shop.worktrees/panda/     Codex.Panda, on owl/panda
```

```
git worktree add -b owl/fox ../shop.worktrees/fox HEAD
   with folders left out:  add --no-checkout, git sparse-checkout set --cone <those in it>, git checkout
→  copy the files you named, such as .env
→  open the tab there, and type your command to prepare it && the agent's
```

The folder, the branch and the commit it began at are kept with the tab in
`settings.json`.

- **It begins at your last commit.** What you have not committed is not in it, and
  the dialog says so when there is any.
- **Files that git ignores are not in it**, such as `.env` and `node_modules`. For each
  repository you can name files to copy and one command to run first, such as
  `npm ci`. Both are in OwlShell's settings and never read from the repository, or
  cloning one would be enough to run its commands.
  - Only a file that git ignores is copied. Any other would be new to git there, and
    `git add .` would put your keys in a commit. What was not copied is said.
  - A copy is no reason to ask before deleting, until it was changed there.
  - The command is typed in the tab, before the agent's and on the same line. If it fails
    the agent does not start, and the tab says so. In Windows PowerShell, which has no
    `&&` in version 5, the agent starts anyway. Resume and Run again leave it out.

What was tried, with git 2.43:

| Question | What happens | So |
|---|---|---|
| The same branch in two worktrees | Refused | Each has its own |
| `worktree remove` with files not committed | Refused | Say which, and ask |
| `worktree remove` with only ignored files | **They are deleted without a word** | Look first, and name each. Not a whole folder, which was built or fetched |
| `branch -d` with commits not merged | Refused | Show them, and ask |
| `branch -d` after a squash merge | Refused, though the work is in | Ask `git merge-tree` whether a merge would change anything, and say so |
| The folder was deleted by hand | It stays in the list, and `worktree remove` takes it off | Say so. Never `prune`, which would forget yours on a disk that is not there now |
| A folder left out, then merged | The merge is right, and the folder is as it was | Safe to offer |
| `--cone` with `server/src` | Files right inside `server` come along | Said in the dialog |
| Leaving folders out | Adds `worktreeConfig` to the repository's settings | Only done when chosen |

## 5. Bringing the work back

**Changes and merge…** in the tab's menu shows each file the agent changed since the two
parted, with what is not committed marked. Its button runs `git merge` in the project's
own folder, on the branch that is there.

- Not while the worktree has files that are not committed: they would not come along.
  The agent can be asked to commit them.
- Not when your own folder has changes that the merge would write over. Git refuses
  before it begins, and everything else you have not committed stays as it is.
- Conflicts are said before, from `git merge-tree`, which touches no file. It can be
  merged anyway, and then it stops there and **Take the merge back** undoes it. OwlShell
  does not resolve conflicts. The agent can: ask it to merge your branch into its own.
- What is merged is what was shown. If either branch moved since, nothing is.
- Your git hooks do not run for it, as nowhere in OwlShell. In a repository that names a
  program for merging or signing in its own settings, it is left to you.
- Or keep the branch, and push it yourself for a pull request.

`app/treemerge.ts` does this.

## 6. Deleting

| What is in it | What happens |
|---|---|
| Nothing changed, or all of it merged | Deleted at once, with its branch |
| Commits not merged | They are shown: **Merge…**, **Keep the branch**, or **Delete anyway** |
| Merged as other commits, by a squash | It says so, and asks |
| Commits on no branch, as in a rebase | It says so, and there is no Keep the branch |
| Files not committed, or ignored by git | They are listed, and it asks. Git cannot bring them back |
| An agent running in it | End it first |

**The list**, in the menu next to + as **Worktrees (2)…**, has every worktree OwlShell made, with its size, its
branch and whether it is merged, and a button for all that have nothing to lose. Those made by
you or by another program are shown and never deleted.

## 7. Rules

- **Never `--force`, and never `branch -D`,** except from Delete anyway, for what was
  shown there.
- Git calls sparse checkout experimental, so it is only used when a folder is left out.
- What is deleted is what was shown. Main looks again first, and if anything changed
  since then nothing is deleted.
- That OwlShell made it is written in git's own folder, `.git/worktrees/<name>`, and not
  in the worktree, where an agent could write it.
- Only a folder that OwlShell made, and that git still calls a worktree of that
  repository, is ever deleted. `settings.json` alone is not believed.
- Git runs as everywhere in `app/git.ts`: with none of the repository's hooks, and
  without filters that it names for itself. Your own Git LFS works.
- Names of branches and folders are made here, from letters, digits and `-`.

## 8. What it does not do

- **It is not a sandbox.** An agent can still reach your other folders. This is
  against accidents. For the other there is [sandbox.md](sandbox.md).
- Ports and databases are shared: two dev servers both want port 3000.
- Two agents can still change the same lines. That is then a conflict when merging,
  and not a file that was lost.
- Claude Code may ask whether to trust each new folder.
- Not in sandboxed groups, on servers or on paired devices, and not in a
  [new window](workspace.md#a-new-window), whose tabs are gone when it closes. Submodules are not filled.

| Rejected | Why |
|---|---|
| On for every agent | Takes space, and most questions need no copy |
| A full clone | The history again for each, and commits have to be fetched |
| Claude Code's own worktrees | Only for that agent, and the tab would not know of them |
| Inside the project's folder | Editors and builds would find every file twice |
| Naming the folders to leave out, `!/art/` | Git recommends naming those that are in it, and it is faster |
| Links to `node_modules` | Two agents would change one folder, which is what this avoids |

## 9. Build order

1. **Done. Open**: the choice in the menu, the dialog with the size, the branch on the tab, and Resume.
2. **Done. Delete**: the checks of section 6, and the list with sizes.
3. **Done. For a repository**: on or off, and which folders are in it.
4. **Done. Changes and Merge**: what the agent did, and the merge.
5. **Done. Prepare it**: files to copy, and a command to run first.

**Done when:** two agents change the same file at once and both changes are kept; the
size that was said is what it took; and nothing that is not committed or not merged
can be deleted without having been shown.
