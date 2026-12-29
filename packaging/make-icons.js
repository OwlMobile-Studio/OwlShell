// Draws the app icon at every size a Linux desktop asks for, from the same owl
// as the sidebar. Run after changing it:  npm run icons
"use strict";
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "../app/renderer/src/shared/icons.ts"), "utf8");
const owl = /owl: '([^']+)'/.exec(src)[1];
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="512" height="512">
  <rect x="2" y="2" width="44" height="44" rx="10" fill="#211f1b" stroke="#3a362e" stroke-width="1"/>
  <g transform="translate(7.2 8) scale(1.4)" fill="none" stroke="#f2a93b" stroke-width="1.7"
     stroke-linecap="round" stroke-linejoin="round">${owl}</g></svg>`;

app.setPath("userData", fs.mkdtempSync(path.join(require("node:os").tmpdir(), "owl-icons-")));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL("about:blank");
  for (const size of [16, 32, 48, 64, 128, 256, 512]) {
    const url = await w.webContents.executeJavaScript(`new Promise((ok, no) => {
      const i = new Image(); i.onerror = no;
      i.onload = () => { const c = document.createElement("canvas"); c.width = c.height = ${size};
        c.getContext("2d").drawImage(i, 0, 0, ${size}, ${size}); ok(c.toDataURL("image/png")); };
      i.src = "data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"; })`);
    fs.writeFileSync(path.join(__dirname, "icons", `${size}x${size}.png`), Buffer.from(url.split(",")[1], "base64"));
  }
  app.quit();
});
