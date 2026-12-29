# tabsh

A terminal with a vertical tab list, groups and search. It runs your normal shell.

## Run

    sudo apt install python3-gi gir1.2-adw-1 gir1.2-vte-3.91
    ./tabsh.py

Use Ubuntu's own `/usr/bin/python3`. A virtualenv or pyenv Python usually cannot see these packages.

## Keys

| Key | Action |
|---|---|
| Ctrl+Shift+T / W | New / close tab |
| Ctrl+Shift+P | Find a tab |
| Ctrl+Shift+R | Rename (or double-click the tab) |
| Ctrl+Shift+G | Move to a group |
| Ctrl+PageUp / PageDown | Previous / next tab |
| Alt+1 … Alt+9 | Go to tab 1–9 |
| Ctrl+Shift+C / V | Copy / paste |
| Ctrl + / - / 0 | Zoom |

Right-click a tab for a menu; middle-click closes it.

Orange dot: a program is running. Green dot: it finished while you were in another tab.

Font, colors and keys are at the top of `tabsh.py`.
