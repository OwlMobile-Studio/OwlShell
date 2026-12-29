#!/usr/bin/env python3
"""tabsh - a terminal with a vertical, grouped, searchable tab list.

VTE draws the terminal and runs your normal shell. This file only manages tabs.
"""
import os
import signal
import sys

try:
    import gi
    gi.require_version("Gtk", "4.0")
    gi.require_version("Adw", "1")
    gi.require_version("Vte", "3.91")
    from gi.repository import Adw, Gdk, GLib, Gtk, Pango, Vte
except (ImportError, ValueError) as error:
    sys.exit(f"{error}\n\nInstall what tabsh needs with:\n"
             "  sudo apt install python3-gi gir1.2-adw-1 gir1.2-vte-3.91")

# ---------------------------------------------------------------- settings

FONT = "Monospace 11"
SCROLLBACK_LINES = 10_000
SIDEBAR_WIDTH = 240
BACKGROUND = "#1e1e2e"
FOREGROUND = "#e4e4ef"
REFRESH_MS = 1000  # how often tab names and status dots update

# shortcut -> name of the MainWindow method it calls
SHORTCUTS = {
    "<Ctrl><Shift>t": "new_tab",
    "<Ctrl><Shift>w": "close_current",
    "<Ctrl><Shift>p": "show_search",
    "<Ctrl><Shift>r": "rename_current",
    "<Ctrl><Shift>g": "group_current",
    "<Ctrl><Shift>c": "copy",
    "<Ctrl><Shift>v": "paste",
    "<Ctrl>Page_Down": "next_tab",
    "<Ctrl>Page_Up": "previous_tab",
    "<Ctrl>equal": "zoom_in",
    "<Ctrl>plus": "zoom_in",
    "<Ctrl>minus": "zoom_out",
    "<Ctrl>0": "zoom_reset",
}

CSS = """
.dot { font-size: 10px; color: transparent; }
.dot.running { color: #f5a524; }
.dot.done { color: #2ec27e; }
.group-title { font-size: 0.8em; font-weight: bold; opacity: 0.6; }
"""

# ----------------------------------------------------------------- helpers


def match_score(query, text):
    """Fuzzy match. Lower is better; None means no match.

    Every word must appear in the text. A word whose letters only appear
    in order, with gaps, still matches but ranks lower.
    """
    text = text.lower()
    total = 0
    for word in query.lower().split():
        position = text.find(word)
        if position >= 0:
            total += position
            continue
        position = -1
        for letter in word:
            position = text.find(letter, position + 1)
            if position < 0:
                return None
        total += 1000 + position
    return total


def short_path(path):
    home = os.path.expanduser("~")
    if path == home or path.startswith(home + "/"):
        return "~" + path[len(home):]
    return path


# --------------------------------------------------------------------- tab


class Tab:
    """One terminal, plus its row in the sidebar."""

    def __init__(self, number, group=""):
        self.number = number      # creation order, used for sorting
        self.group = group
        self.custom_name = ""     # set by Rename; empty means automatic
        self.pid = None
        self.cwd = os.path.expanduser("~")
        self.command = ""         # program in the foreground, "" when idle
        self.done = False         # finished while you were in another tab

        self.terminal = Vte.Terminal(hexpand=True, vexpand=True)
        self.terminal.set_font(Pango.FontDescription(FONT))
        self.terminal.set_scrollback_lines(SCROLLBACK_LINES)
        foreground, background = Gdk.RGBA(), Gdk.RGBA()
        foreground.parse(FOREGROUND)
        background.parse(BACKGROUND)
        self.terminal.set_colors(foreground, background, None)
        self.page = Gtk.ScrolledWindow(child=self.terminal)

        self.dot = Gtk.Label(label="●", css_classes=["dot"])
        self.title = Gtk.Label(xalign=0, ellipsize=Pango.EllipsizeMode.END)
        self.subtitle = Gtk.Label(
            xalign=0, ellipsize=Pango.EllipsizeMode.START,
            css_classes=["dim-label", "caption"])
        text = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, hexpand=True)
        text.append(self.title)
        text.append(self.subtitle)
        self.close_button = Gtk.Button(
            icon_name="window-close-symbolic", tooltip_text="Close tab",
            valign=Gtk.Align.CENTER, css_classes=["flat", "circular"])
        box = Gtk.Box(spacing=8, margin_top=4, margin_bottom=4)
        for widget in (self.dot, text, self.close_button):
            box.append(widget)
        self.row = Gtk.ListBoxRow(child=box)
        self.row.tab = self
        self.update_row()

    @property
    def name(self):
        if self.custom_name:
            return self.custom_name
        return self.command or os.path.basename(self.cwd) or "/"

    @property
    def search_text(self):
        return " ".join((self.name, self.group, self.command,
                         short_path(self.cwd)))

    def start_shell(self, cwd):
        self.cwd = cwd
        shell = os.environ.get("SHELL") or "/bin/bash"
        self.terminal.spawn_async(
            Vte.PtyFlags.DEFAULT, cwd, [shell], None,
            GLib.SpawnFlags.DEFAULT, None, None, -1, None, self.on_started)

    def on_started(self, terminal, pid, error, *_):
        if error:
            terminal.feed(f"Could not start shell: {error.message}\r\n".encode())
        else:
            self.pid = pid

    def refresh(self, selected):
        """Read the current folder and running program from the system."""
        if self.pid is None:
            return
        try:
            foreground = os.tcgetpgrp(self.terminal.get_pty().get_fd())
            command = ""
            if foreground != self.pid:
                with open(f"/proc/{foreground}/comm") as file:
                    command = file.read().strip()
            self.cwd = os.readlink(f"/proc/{self.pid}/cwd")
        except (OSError, AttributeError):
            return  # the program ended while we were looking; try next time
        if selected:
            self.done = False
        elif self.command and not command:
            self.done = True
        self.command = command
        self.update_row()

    def update_row(self):
        self.title.set_label(self.name)
        self.subtitle.set_label(short_path(self.cwd))
        self.row.set_tooltip_text(short_path(self.cwd))
        state = "running" if self.command else "done" if self.done else ""
        self.dot.set_css_classes(["dot", state] if state else ["dot"])

    def hang_up(self):
        """Tell the shell its terminal is gone, as closing a window does."""
        if self.pid is not None:
            try:
                os.kill(self.pid, signal.SIGHUP)
            except ProcessLookupError:
                pass
            self.pid = None


# ------------------------------------------------------------------ window


class MainWindow(Adw.ApplicationWindow):
    def __init__(self, app):
        super().__init__(application=app, title="tabsh",
                         default_width=1100, default_height=700)
        self.tabs = []
        self.current = None
        self.next_number = 0
        self.zoom = 1.0

        self.stack = Gtk.Stack()
        self.sidebar = Gtk.ListBox(css_classes=["navigation-sidebar"])
        self.sidebar.set_sort_func(self.compare_rows)
        self.sidebar.set_header_func(self.add_group_title)
        self.sidebar.connect("row-selected", self.on_row_selected)

        side_header = Adw.HeaderBar(show_title=False)
        side_header.pack_start(self.button(
            "tab-new-symbolic", "New tab (Ctrl+Shift+T)", self.new_tab))
        side_header.pack_start(self.button(
            "system-search-symbolic", "Find tab (Ctrl+Shift+P)",
            self.show_search))
        side_view = Adw.ToolbarView(content=Gtk.ScrolledWindow(
            child=self.sidebar, hscrollbar_policy=Gtk.PolicyType.NEVER))
        side_view.add_top_bar(side_header)

        self.heading = Adw.WindowTitle(title="tabsh")
        main_view = Adw.ToolbarView(content=self.stack)
        main_view.add_top_bar(Adw.HeaderBar(title_widget=self.heading))

        self.set_content(Adw.OverlaySplitView(
            sidebar=side_view, content=main_view,
            min_sidebar_width=SIDEBAR_WIDTH, max_sidebar_width=SIDEBAR_WIDTH))

        self.add_shortcuts()
        self.timer = GLib.timeout_add(REFRESH_MS, self.refresh)
        self.connect("close-request", self.on_close_request)
        self.new_tab()

    @staticmethod
    def button(icon, tooltip, action):
        button = Gtk.Button(icon_name=icon, tooltip_text=tooltip)
        button.connect("clicked", lambda *_: action())
        return button

    def add_shortcuts(self):
        controller = Gtk.ShortcutController(
            propagation_phase=Gtk.PropagationPhase.CAPTURE)

        def add(keys, function):
            def run(*_):
                if self.get_visible_dialog():
                    return False  # let the open dialog have the key
                function()
                return True
            controller.add_shortcut(Gtk.Shortcut.new(
                Gtk.ShortcutTrigger.parse_string(keys),
                Gtk.CallbackAction.new(run)))

        for keys, method in SHORTCUTS.items():
            add(keys, getattr(self, method))
        for number in range(1, 10):
            add(f"<Alt>{number}", lambda n=number: self.select_index(n - 1))
        self.add_controller(controller)

    # ---- sidebar order and group titles

    @staticmethod
    def sort_key(tab):
        return (tab.group.lower(), tab.group, tab.number)

    def compare_rows(self, a, b):
        a, b = self.sort_key(a.tab), self.sort_key(b.tab)
        return (a > b) - (a < b)

    def add_group_title(self, row, before):
        group = row.tab.group
        if group and (before is None or before.tab.group != group):
            row.set_header(Gtk.Label(
                label=group, xalign=0, margin_start=12, margin_top=12,
                margin_bottom=4, css_classes=["group-title"]))
        else:
            row.set_header(None)

    def ordered(self):
        return sorted(self.tabs, key=self.sort_key)

    # ---- opening, closing and switching

    def new_tab(self):
        """Open a tab in the same folder and group as the current one."""
        if self.current:
            self.current.refresh(selected=True)
        cwd = self.current.cwd if self.current else os.getcwd()
        if not os.path.isdir(cwd):
            cwd = os.path.expanduser("~")
        tab = Tab(self.next_number, self.current.group if self.current else "")
        self.next_number += 1
        self.tabs.append(tab)

        tab.terminal.set_font_scale(self.zoom)
        tab.terminal.connect("child-exited", lambda *_: self.remove(tab))
        tab.close_button.connect("clicked", lambda *_: self.close_tab(tab))
        click = Gtk.GestureClick(button=0)
        click.connect("pressed", self.on_row_click, tab)
        tab.row.add_controller(click)

        self.stack.add_child(tab.page)
        self.sidebar.append(tab.row)
        tab.start_shell(cwd)
        self.select(tab)

    def on_row_click(self, gesture, presses, _x, _y, tab):
        button = gesture.get_current_button()
        if button == Gdk.BUTTON_PRIMARY and presses == 2:
            self.rename(tab)
        elif button == Gdk.BUTTON_MIDDLE:
            self.close_tab(tab)
        elif button == Gdk.BUTTON_SECONDARY:
            self.show_menu(tab)

    def show_menu(self, tab):
        popover = Gtk.Popover()
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        for label, action in (("Rename…", self.rename),
                              ("Move to group…", self.set_group),
                              ("Close", self.close_tab)):
            item = Gtk.Button(label=label, css_classes=["flat"])
            item.connect("clicked", lambda _b, act=action: (
                popover.popdown(), act(tab)))
            box.append(item)
        popover.set_child(box)
        popover.set_parent(tab.row.get_child())
        popover.connect("closed", lambda p: GLib.idle_add(p.unparent))
        popover.popup()

    def select(self, tab):
        self.sidebar.select_row(tab.row)
        tab.terminal.grab_focus()

    def on_row_selected(self, _sidebar, row):
        if row is None:
            return
        self.current = row.tab
        self.current.done = False
        self.current.update_row()
        self.stack.set_visible_child(self.current.page)
        self.update_heading()
        self.current.terminal.grab_focus()

    def select_index(self, index):
        tabs = self.ordered()
        if index < len(tabs):
            self.select(tabs[index])

    def step(self, amount):
        tabs = self.ordered()
        self.select(tabs[(tabs.index(self.current) + amount) % len(tabs)])

    def next_tab(self):
        self.step(1)

    def previous_tab(self):
        self.step(-1)

    def close_current(self):
        self.close_tab(self.current)

    def close_tab(self, tab):
        tab.refresh(selected=tab is self.current)
        if tab.command:
            self.confirm(f"Close “{tab.name}”?",
                         f"{tab.command} is still running and will be stopped.",
                         lambda: self.remove(tab))
        else:
            self.remove(tab)

    def remove(self, tab):
        if tab not in self.tabs:
            return
        tabs = self.ordered()
        index = tabs.index(tab)
        tabs.remove(tab)
        self.tabs.remove(tab)
        if not tabs:
            tab.hang_up()
            self.close()
            return
        if tab is self.current:
            self.select(tabs[min(index, len(tabs) - 1)])
        self.sidebar.remove(tab.row)
        self.stack.remove(tab.page)
        tab.hang_up()

    def on_close_request(self, *_):
        for tab in self.tabs:
            tab.refresh(selected=tab is self.current)
        busy = [tab.command for tab in self.tabs if tab.command]
        if busy:
            self.confirm("Close all tabs?",
                         "Still running: " + ", ".join(busy), self.shut_down)
            return True
        self.shut_down()
        return True

    def shut_down(self):
        GLib.source_remove(self.timer)
        for tab in self.tabs:
            tab.hang_up()
        self.tabs = []
        self.destroy()

    # ---- names, groups and status

    def refresh(self):
        for tab in self.tabs:
            tab.refresh(selected=tab is self.current)
        self.update_heading()
        return True  # keep the timer going

    def update_heading(self):
        self.heading.set_title(self.current.name)
        self.heading.set_subtitle(short_path(self.current.cwd))
        self.set_title(self.current.name)

    def rename_current(self):
        self.rename(self.current)

    def rename(self, tab):
        def save(text):
            tab.custom_name = text
            tab.update_row()
            self.update_heading()
        self.ask("Rename tab", "Leave empty for an automatic name.",
                 tab.custom_name, save)

    def group_current(self):
        self.set_group(self.current)

    def set_group(self, tab):
        def save(text):
            tab.group = text
            self.sidebar.invalidate_sort()
            self.sidebar.invalidate_headers()
        groups = sorted({t.group for t in self.tabs if t.group})
        hint = "Leave empty for no group."
        if groups:
            hint += "\nExisting groups: " + ", ".join(groups)
        self.ask("Move to group", hint, tab.group, save)

    # ---- copy, paste and zoom

    def copy(self):
        if self.current.terminal.get_has_selection():
            self.current.terminal.copy_clipboard_format(Vte.Format.TEXT)

    def paste(self):
        self.current.terminal.paste_clipboard()

    def set_zoom(self, zoom):
        self.zoom = min(max(zoom, 0.5), 3.0)
        for tab in self.tabs:
            tab.terminal.set_font_scale(self.zoom)

    def zoom_in(self):
        self.set_zoom(self.zoom + 0.1)

    def zoom_out(self):
        self.set_zoom(self.zoom - 0.1)

    def zoom_reset(self):
        self.set_zoom(1.0)

    # ---- dialogs

    def confirm(self, heading, body, action):
        dialog = Adw.AlertDialog(heading=heading, body=body)
        dialog.add_response("cancel", "Cancel")
        dialog.add_response("close", "Close")
        dialog.set_response_appearance(
            "close", Adw.ResponseAppearance.DESTRUCTIVE)
        dialog.connect("response::close", lambda *_: action())
        dialog.present(self)

    def ask(self, heading, body, text, save):
        entry = Gtk.Entry(text=text, activates_default=True)
        dialog = Adw.AlertDialog(heading=heading, body=body, extra_child=entry)
        dialog.add_response("cancel", "Cancel")
        dialog.add_response("save", "Save")
        dialog.set_response_appearance(
            "save", Adw.ResponseAppearance.SUGGESTED)
        dialog.set_default_response("save")
        dialog.set_focus(entry)
        dialog.connect("response::save",
                       lambda *_: save(entry.get_text().strip()))
        dialog.present(self)

    def show_search(self):
        SearchDialog(self).present(self)


class SearchDialog(Adw.Dialog):
    """Type to filter tabs, Up/Down to choose, Enter to switch."""

    def __init__(self, window):
        super().__init__(title="Find tab", content_width=520,
                         content_height=420)
        self.window = window
        self.entry = Gtk.SearchEntry(
            placeholder_text="Name, group, folder or program", search_delay=0,
            margin_start=12, margin_end=12, margin_top=12, margin_bottom=12)
        self.entry.connect("search-changed", lambda *_: self.fill())
        self.entry.connect("activate", lambda *_: self.choose(
            self.results.get_selected_row()))
        self.entry.connect("stop-search", lambda *_: self.close())
        keys = Gtk.EventControllerKey(
            propagation_phase=Gtk.PropagationPhase.CAPTURE)
        keys.connect("key-pressed", self.on_key)
        self.entry.add_controller(keys)

        self.results = Gtk.ListBox(css_classes=["navigation-sidebar"])
        self.results.connect("row-activated", lambda _l, row: self.choose(row))
        self.results.set_placeholder(Gtk.Label(label="No matching tabs"))
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        box.append(self.entry)
        box.append(Gtk.ScrolledWindow(child=self.results, vexpand=True))
        self.set_child(box)
        self.set_focus(self.entry)
        self.fill()

    def fill(self):
        query = self.entry.get_text()
        found = []
        for tab in self.window.ordered():
            score = match_score(query, tab.search_text)
            if score is not None:
                found.append((score, tab))
        found.sort(key=lambda item: item[0])

        self.results.remove_all()
        for _score, tab in found:
            title = f"{tab.group} / {tab.name}" if tab.group else tab.name
            box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
            box.append(Gtk.Label(label=title, xalign=0,
                                 ellipsize=Pango.EllipsizeMode.END))
            box.append(Gtk.Label(label=short_path(tab.cwd), xalign=0,
                                 ellipsize=Pango.EllipsizeMode.START,
                                 css_classes=["dim-label", "caption"]))
            row = Gtk.ListBoxRow(child=box)
            row.tab = tab
            self.results.append(row)
        self.results.select_row(self.results.get_row_at_index(0))

    def on_key(self, _controller, key, _code, _state):
        step = {Gdk.KEY_Down: 1, Gdk.KEY_Up: -1}.get(key)
        row = self.results.get_selected_row()
        if step is None or row is None:
            return False
        target = self.results.get_row_at_index(max(row.get_index() + step, 0))
        if target:
            self.results.select_row(target)
            # Scroll it into view, then keep typing in the search box.
            target.grab_focus()
            self.entry.grab_focus()
            self.entry.set_position(-1)
        return True

    def choose(self, row):
        if row is None:
            return
        tab = row.tab
        self.close()
        if tab in self.window.tabs:
            # After the dialog closes, or it takes the focus back.
            GLib.idle_add(lambda: self.window.select(tab))


# --------------------------------------------------------------------- app


class App(Adw.Application):
    def __init__(self):
        super().__init__(application_id="local.tabsh")

    def do_startup(self):
        Adw.Application.do_startup(self)
        provider = Gtk.CssProvider()
        provider.load_from_string(CSS)
        Gtk.StyleContext.add_provider_for_display(
            Gdk.Display.get_default(), provider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

    def do_activate(self):
        MainWindow(self).present()


if __name__ == "__main__":
    sys.exit(App().run(sys.argv))
