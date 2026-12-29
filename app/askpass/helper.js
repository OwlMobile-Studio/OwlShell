// Run by ssh, once for every question it has. OwlShell answers the ones it
// knows. Everything else is asked here in the tab, just as ssh would have.
// See docs/ssh.md §3.
"use strict";
const fs = require("node:fs");
const net = require("node:net");
const { spawnSync } = require("node:child_process");

const { OWL_ASKPASS_SOCK: SOCK, OWL_ASKPASS_TOKEN: token, SSH_ASKPASS_PROMPT: hint } = process.env;
const WIN = process.platform === "win32";
// On Windows askpass.exe stands between ssh and us, and says who started it.
const asker = WIN ? Number(process.env.OWL_ASKPASS_ASKER) : process.ppid;
const above = WIN ? Number(process.env.OWL_ASKPASS_ASKER_UP) : undefined;
const TIMEOUT_MS = 60000;      // the system may be asking to unlock the keyring

// No answer is not an error: the person is asked instead.
function tell(message) {
  return new Promise(resolve => {
    let got = "";
    const done = () => { try { resolve(JSON.parse(got)); } catch { resolve({}); } };
    const c = net.connect(SOCK, () => c.write(JSON.stringify({ token, asker, ...(WIN ? { above } : {}), ...message }) + "\n"));
    c.setEncoding("utf8");
    c.setTimeout(TIMEOUT_MS, () => c.destroy());
    c.on("data", d => { got += d; });
    c.on("error", () => {});
    c.on("close", done);
  });
}

// Hidden unless it is plainly not a secret.
const shown = prompt => hint === "confirm" || /\(yes\/no|'yes', 'no'/.test(prompt);

async function askHere(prompt) {
  if (WIN) return askConsole(prompt, shown(prompt));
  const tty = fs.openSync("/dev/tty", "r+");
  const stty = arg => spawnSync("stty", [arg], { stdio: [tty, "ignore", "ignore"] });
  const show = shown(prompt);
  if (!show) stty("-echo");
  try {
    fs.writeSync(tty, prompt);
    const bytes = [], one = Buffer.alloc(1);
    while (fs.readSync(tty, one, 0, 1, null) === 1 && one[0] !== 10) bytes.push(one[0]);
    return Buffer.from(bytes).toString("utf8").replace(/\r$/, "");
  } finally {
    if (!show) { stty("echo"); fs.writeSync(tty, "\n"); }
    fs.closeSync(tty);
  }
}

// Windows has no /dev/tty, and the Node of the app has no console when ssh
// reads its output. askpass.exe holds the tab's console and asks there for us,
// one line each way: see askpass.c.
const hex = text => Buffer.from(text, "utf8").toString("hex");
let fromAsker = null;
function askConsole(prompt, show) {
  process.stdout.write(`?${show ? "S" : "H"}${hex(prompt)}\n`);
  fromAsker ||= require("node:readline").createInterface({ input: process.stdin });
  return new Promise(resolve => {
    fromAsker.once("line", resolve);
    fromAsker.once("close", () => resolve(null));
  });
}
const toTab = text => (WIN ? process.stdout.write(`!${hex(text)}\n`) : fs.writeFileSync("/dev/tty", `${text}\n`));
// What ssh is told. On Windows the line is marked, as askpass.exe passes on only that.
const answer = text => process.stdout.write(WIN ? `=${text}\n` : `${text}\n`);

async function main() {
  const prompt = process.argv[2] || "";
  if (prompt === "--signed-in") return tell({ signedIn: true });
  if (hint === "none") {                 // "touch your key": ssh ends us when done
    toTab(prompt);
    return new Promise(() => setInterval(() => {}, 1 << 30));
  }
  if (hint === "confirm") {
    const yes = /^y(es)?$/i.test((await askHere(`${prompt} (yes/no) `)) || "");
    process.exitCode = yes ? 0 : 1;
    return;
  }
  const { answer: given, keep } = await tell({ prompt });
  if (typeof given === "string") return void answer(given);
  const typed = await askHere(prompt);
  if (typed === null) { process.exitCode = 1; return; }
  if (keep && typed) await tell({ prompt, typed });
  answer(typed);
}

main().then(() => { fromAsker?.close(); }, () => { process.exitCode = 1; fromAsker?.close(); });
