# Finding text in a tab

Search what a tab has printed, without scrolling back through it by eye.

**Status: built.** The code is `app/renderer/src/features/terminal/find.ts`, the bar in
`features/terminal/FindBar.vue`, and the terminal side in `terminals.ts`.

---

## 1. What it does

- **Ctrl+Shift+F** opens a bar under the tab strip, with the keyboard in it. In a
  Database group it goes to the search of the list instead.
  Anything selected in the terminal, on one line, starts as the search.
- **Typing searches as you type**, keeping the match you are on for as long as
  it still matches, so the view does not jump about while a word is half
  written.
- **Enter** and **Shift+Enter** move to the next and previous match, and so do
  the arrows beside the field and Down and Up in it. Both directions wrap.
- **Every match is highlighted**, with the one you are on outlined in the
  accent colour and marked in the scrollbar. Past a thousand matches the bar
  gives up highlighting and says how many there are.
- **Aa** matches case. Off by default.
- **Esc**, or the cross, closes it. **The match you stopped on stays
  selected**, so Ctrl+Shift+C copies it.

It works in **every** tab, a server's and a sandbox's included: this reads the
terminal's own buffer and asks the shell for nothing. That is the difference
between this and [commands.md](commands.md), which needs a shell hook.

Switching tabs searches the new one and leaves no highlights behind in the old.
A files tab has no buffer to search, so the bar closes rather than lying.

## 2. Why not Ctrl+F

**Ctrl+F is forward-char at a shell prompt**, and in `vim`, and in anything
else using readline or its conventions. The rule the keys follow here is that
the terminal keeps what it already had, so find took Ctrl+Shift+F, which is
what GNOME Terminal uses for it and which nothing in a shell wants.

The one key this app does take, Ctrl+Up and Ctrl+Down, is
[taken only at a prompt](commands.md#3-why-those-keys) and given back the
moment a program is running.

## 3. The searching is xterm's

**Decision: `@xterm/addon-search`**, from the xterm project, version-matched to
the terminal (`0.16.0` was published the same minute as `xterm@6.0.0`). It is
loaded in the renderer and bundled, so it adds nothing to what the main
process needs and nothing to the package.

| Rejected | Why |
|---|---|
| Writing the search ourselves | A buffer search is not a regex over a string: a match can be split across two rows by wrapping, and the rows are cells with widths, not characters. The addon handles both, and `links.ts` is the reminder of what that costs to get right |
| Searching the scrollback in the main process | The buffer lives in the renderer. Sending it to be searched would be copying the whole scrollback, secrets included, over IPC for every keystroke |

### What the addon gets wrong, and what is done about it

**It keeps the matches it has highlighted for a search term, and does not
count them again when only the options change.** So turning Match case on,
without touching the term, moved to the next match of the old wider set and
went on reporting that set's count — "1 of 3" when there was one match.

`find()` in `terminals.ts` therefore throws the highlights away itself
whenever an option differs from the last search in that tab. Checked against
0.16.0; if a later version fixes it, the clear becomes harmless rather than
wrong.

Its typings also say `clearDecorations()` clears the selection. It does not,
and that is welcome — see the last point of [section 1](#1-what-it-does).

## 4. Where the counting is ours

The addon reports `resultIndex` and `resultCount`, and `-1` for the index once
there are more matches than it will highlight. Those names stop at the one line
in `terminals.ts` that subscribes to them; everything above speaks `index` and
`count`, and `label()` in `find.ts` turns them into what the bar reads out:
nothing for an empty field, `no matches`, `4210 matches` past the limit, and
`3 of 48` the rest of the time.

## 5. Still to check

- Windows, where nothing here should differ but nothing here has run.
- A very long line: the addon's own limit on how far it will look along one.
- Whether the bar taking a line from the terminal is worth it, or whether it
  should float over the output as browsers do. Taking a line means no output is
  ever covered, which is why it was built that way first.
