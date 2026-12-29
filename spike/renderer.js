// Renderer: xterm.js only. No Node here by design.
const $ = id => document.getElementById(id);

const term = new Terminal({
  fontFamily: '"Ubuntu Sans Mono","Ubuntu Mono","DejaVu Sans Mono",Consolas,monospace',
  fontSize: 14,
  cursorBlink: true,
  scrollback: 10000,
  allowProposedApi: true,
  theme: { background: "#171613", foreground: "#ece6d8", cursor: "#f2a93b",
           selectionBackground: "#3b362c" },
});

const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
term.open($("term"));

// WebGL is what makes xterm fast under heavy output. Prove which one we got.
let renderer = "canvas (fallback)";
try {
  const webgl = new WebglAddon.WebglAddon();
  webgl.onContextLoss(() => { webgl.dispose(); $("renderer").textContent = "renderer: lost"; });
  term.loadAddon(webgl);
  renderer = "webgl";
} catch (e) {
  console.warn("WebGL renderer unavailable:", e);
}
$("renderer").className = renderer === "webgl" ? "ok" : "warn";
$("renderer").textContent = "renderer: " + renderer;

fit.fit();

(async () => {
  const info = await window.pty.spawn({ cols: term.cols, rows: term.rows });
  $("plat").textContent = "platform: " + info.platform;
  $("shell").textContent = "shell: " + info.file;
  $("state").textContent = "pid " + info.pid;
  $("state").className = "ok";
  term.focus();
})();

window.pty.onData(d => term.write(d));
window.pty.onExit(({ exitCode, signal }) => {
  $("state").className = "warn";
  $("state").textContent = `exited (code ${exitCode}${signal ? ", signal " + signal : ""})`;
  term.write(`\r\n\x1b[33m[shell exited: ${exitCode}]\x1b[0m\r\n`);
});

term.onData(d => window.pty.write(d));

const showSize = () => { $("size").textContent = `${term.cols}×${term.rows}`; };
term.onResize(({ cols, rows }) => { window.pty.resize({ cols, rows }); showSize(); });
showSize();

let t;
addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => fit.fit(), 50); });
