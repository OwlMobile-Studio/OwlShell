import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath, URL } from "node:url";

const here = p => fileURLToPath(new URL(p, import.meta.url));

// Electron loads the built page from disk over file://, so every asset path
// has to be relative. The dev server is only used by `npm run dev`.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data:; font-src 'self'; connect-src 'self'";

export default defineConfig(({ command }) => ({
  root: "app/renderer",
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "chrome134",   // Electron 45 ships Chromium 134
    chunkSizeWarningLimit: 1500,   // xterm is large and is meant to be bundled
    // Two pages: the app, and the diff window it opens. Paths are resolved
    // here because rollup reads them against the project root, not the cwd.
    rollupOptions: {
      input: { main: here("app/renderer/index.html"), diff: here("app/renderer/diff.html") },
    },
  },
  server: { port: 5173, strictPort: true },
  plugins: [
    vue(),
    {
      // The strict policy belongs in the shipped page only. Vite's dev server
      // needs inline scripts and a websocket, and loosening the built page to
      // match would weaken the one that actually runs.
      name: "owl-csp",
      transformIndexHtml(html) {
        if (command !== "build") return html;
        return html.replace("<head>",
          `<head>\n  <meta http-equiv="Content-Security-Policy" content="${CSP}">`);
      },
    },
  ],
}));
