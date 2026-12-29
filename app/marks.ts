// Shell integration: how OwlShell learns that a command started and how it
// ended. The shell is started with a small hook of ours that reads the user's
// own config and then prints OSC 133 marks, which terminals do not show.
// Nothing of the user's is edited.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DIR = path.join(import.meta.dirname, "shell");

export interface Hook { mark: string; args: string[]; env: Record<string, string> }

// Arguments and environment that install the hook, or null for a shell we have
// none for, which then works as it always did.
export function launch(shell: string, env: NodeJS.ProcessEnv = process.env): Hook | null {
  const name = path.basename(shell).replace(/\.exe$/i, "").toLowerCase();
  const mark = crypto.randomBytes(12).toString("hex");
  if (name === "bash") {
    return { mark, args: ["--rcfile", path.join(DIR, "bashrc")], env: { OWL_SHELL_MARK: mark } };
  }
  if (name === "zsh") {
    return { mark, args: [], env: {
      OWL_SHELL_MARK: mark, ZDOTDIR: path.join(DIR, "zsh"),
      ...(env.ZDOTDIR === undefined ? {} : { OWL_ZDOTDIR: env.ZDOTDIR }),
    } };
  }
  if (name === "pwsh" || name === "powershell") {
    // Read as text, because Windows does not run script files by default.
    return { mark,
      args: ["-NoExit", "-Command", ". ([scriptblock]::Create([IO.File]::ReadAllText($env:OWL_SHELL_HOOK)))"],
      env: { OWL_SHELL_MARK: mark, OWL_SHELL_HOOK: path.join(DIR, "hook.ps1") } };
  }
  return null;
}

// The same for the shell of a container. Our files are not in there, so the hook
// goes along in the environment and the shell writes it down before it starts
// again with it. Where it cannot, it starts without. Mounting the file instead
// would fail where Docker may not see our folder, and in a packaged app.
const BOXED = `h=$OWL_SHELL_HOOK; unset OWL_SHELL_HOOK
if (umask 077; set -C; printf '%s\\n' "$h" >/tmp/.owlshell) 2>/dev/null; then
  case "$1" in
    bash) exec "$0" --rcfile /tmp/.owlshell ;;
  esac
  if [ -n "\${ENV+x}" ]; then export OWL_ENV="$ENV"; fi
  export ENV=/tmp/.owlshell
else unset OWL_SHELL_MARK
fi
exec "$0"`;

export function launchBoxed(shell: string): Hook | null {
  const name = path.posix.basename(shell);
  if (!["bash", "sh", "ash", "dash"].includes(name)) return null;
  const mark = crypto.randomBytes(12).toString("hex");
  const hook = fs.readFileSync(path.join(DIR, name === "bash" ? "bashrc" : "shrc"), "utf8");
  return { mark, args: ["-c", BOXED, shell, name], env: { OWL_SHELL_MARK: mark, OWL_SHELL_HOOK: hook } };
}

// Finds the marks in output that arrives in arbitrary pieces. Anything without
// this shell's own mark is ignored: printing a file must not be able to say
// that a command failed.
export function reader(mark: string, onStart: () => void, onEnd: (code: number) => void): (data: string) => void {
  const re = new RegExp(`\\x1b\\]133;(?:(C)|D;(\\d+));owl=${mark}\\x07`, "g");
  let tail = "";
  return data => {
    const text = tail + data;
    let end = 0;
    if (text.includes("\x1b]133;")) {
      for (const m of text.matchAll(re)) {
        end = m.index + m[0].length;
        if (m[1]) onStart(); else onEnd(Number(m[2]));
      }
    }
    tail = text.slice(Math.max(end, text.length - 64));   // longer than any mark
  };
}
