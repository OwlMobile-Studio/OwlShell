# Commands in the scrollback

Jump from one command to the one before it, and take what a command printed
without selecting a screenful of it by hand.

**Status: built**, on Linux with bash. What each shell gives is in
[section 4](#4-what-each-shell-gives). The code is `app/renderer/src/features/terminal/blocks.ts`,
wired up in `terminals.ts`, `shortcuts.ts` and the terminal's context menu in
`App.vue`.

---

## 1. What it does

- **Ctrl+Up and Ctrl+Down** scroll to the command before or after the one at
  the top of the screen. At either end nothing moves.
- **Ctrl+Shift+O** copies everything the last command printed.
- **Right-click on any line of a command** — its prompt, the command itself or
  any line of its output — and the menu gains:

| Item | What it copies or does |
|---|---|
| **Copy command** | The command as it was typed, without the prompt |
| **Copy output** | Everything it printed, trailing blanks gone, wrapped lines put back together |
| **Run again** | Types it at the prompt and runs it |

**Run again** is only offered for a command of one line, and only with the tab
at its prompt. Typing into a tab that is busy would be typing into whatever
program is holding it, which is never what the menu appeared to offer.

Nothing is shown and no key is taken in a tab that has no shell hook: a server,
a sandbox, or a shell there is no hook for.

## 2. Where the facts come from

**Decision: the OSC 133 marks the shell hook already prints.** Nothing is
guessed from what the output looks like, and nothing new is installed: the
hooks in [`app/shell/`](../app/shell) were already there for the `failed` tab
state, and they say everything this feature needs.

```
  ESC ] 133 ; B ; owl=<mark> BEL         the prompt ends here, typing starts
  ESC ] 133 ; P ; owl=<mark> ; <dir> ;   the folder it was entered in (bash)
  ESC ] 133 ; C ; owl=<mark> BEL         the line was entered; output starts
  ESC ] 133 ; D ; <code> ; owl=<mark>    it ended, with its exit code
```

Each mark carries the shell's own token, so **what a program prints cannot
become a command**. Printing a file that contains `$ rm -rf /` and a forged
mark leaves it as text: it has no token, and the one real shell's token is
never exported where a program could read it. This is the same rule
`app/marks.ts` follows in the main process, and it is the reason "Run again"
can exist at all.

A command's text is read off the screen **when it is entered**, because what it
prints may scroll the line away before anyone asks for it. Its output is read
when asked for, from the rows between its two marks.

| Rejected | Why |
|---|---|
| Remembering what was typed, key by key | The shell is the only one who knows what Tab, history or an edit did to the line. `suggest.ts` learned this already |
| Finding prompts in the output by pattern | Every prompt is different, and a file that prints one would become a command |
| Keeping the text of each command and its output | A second copy of the scrollback, holding the same secrets. The buffer already has it; markers only say where |

## 3. Why those keys

Ctrl+Up and Ctrl+Down are what VS Code's terminal uses for this, and at a bash
prompt they are otherwise unbound, so nothing is lost by taking them. They are
**only** taken while the shell itself is at its prompt:

- **While a program is running, its keys are its own.** An agent, `vim`, `htop`
  or anything else in the foreground gets Ctrl+Up as it always did. This is what
  makes taking the key safe, and it is checked by `canJump()` in
  `terminals.ts` before the shortcut claims the event.
- **In a full-screen program there is nothing to jump through** anyway: the
  marks describe the normal buffer, not the alternate screen.

Scrolling by hand is still Shift+PageUp, untouched.

## 4. What each shell gives

Only bash prints the `B` mark, so only bash can say where its prompt ends.

| | B (prompt) | C / D (command, exit code) | Command text | Output | Jumping |
|---|---|---|---|---|---|
| **bash** | yes | yes | yes | yes | at the prompt line |
| **zsh** | no | yes | **no** | yes | at the row above the output |
| **PowerShell** | no | yes | **no** | yes | at the row above the output |

Adding `B` to the zsh and PowerShell hooks is all it would take to light the
rest up, and nothing in `blocks.ts` would change. It is not done yet because
appending a mark to a prompt that the user's own config may rebuild needs the
same care `bashrc` took, and bash is what this was built against.

## 5. What it costs

Two or three xterm markers per command, and the last 500 commands per tab. A
marker is a reference to a line, not a copy of it; when a line is trimmed off
the end of the scrollback its marker goes with it and the command is forgotten,
which is exactly when its output stopped existing anyway.

No output is written to disk or survives a restart. The one thing that does is
the last command of each open tab: see [workspace.md](workspace.md#2-what-is-written-down). See [the roadmap](roadmap.md#deliberately-not-in-scope) on
persisting output.

## 6. Still to check

- Windows, where `cmd.exe` has no hook at all and PowerShell has no `B`.
- A remote tab. Sessions on a paired device carry their output through the
  relay, but not their marks, so a remote tab has none of this today.
- Whether anything the user runs daily wants Ctrl+Up for itself while sitting
  at a prompt. If one does, the escape hatch is a checkbox under
  **Settings → Terminal**, beside the one for suggestions.
