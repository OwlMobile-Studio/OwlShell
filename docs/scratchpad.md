# The scratchpad

A place under the terminal to put text for a moment: paste into it, change it,
copy from it, or send it to the shell.

**Status: built.** `features/terminal/store/scratch.ts` holds the texts and sends them,
`scratch.ts` decides what is sent, and `features/terminal/ScratchPane.vue` is the pane.

- **There is one**, the same in every tab, group and workspace, so what you copy
  in one can be pasted in another. It is along the bottom of the window, under
  both sides when there are two.
- **Ctrl+Shift+J**, or the button at the right end of the tabs, shows and hides
  it. **Esc** goes back to the terminal and leaves it open.
- **Enter** is a new line. **Ctrl+Enter** runs the selected text, or everything.
  **Ctrl+Shift+Enter** puts it at the prompt without running it.
- **Running everything empties the pad**, so the next command starts on a clean
  one. **Up** brings back what ran, and **Ctrl+Z** the text itself. Running a
  selection is only part of what is there and leaves the rest, and Insert leaves
  it all, to be finished at the prompt.
- It goes to **the tab with the focus**, which the pane names with its group. In
  a tab with no terminal, such as an explorer or a query, there is nothing to
  send to, and the rest still works.
- **Up** in the first line shows what you sent before, and **Down** in the last
  one goes back, in the end to what you were typing. The last 100 are kept, each
  once.
- **Ctrl+Shift+C** and **Ctrl+Shift+V** work in it as they do in a terminal.

**Several lines.** They are sent as a paste. bash and zsh take one as a whole. A
program that did not ask to be told of pastes would run each line as it comes,
so then you are asked first.

**It is never written to disk**, as it can hold a password. Neither is what
you sent from it. Both last until OwlShell closes. Only the height of the pane is
kept. A [new window](workspace.md#a-new-window) has a scratchpad of its own.
