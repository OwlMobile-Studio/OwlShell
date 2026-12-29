// Which icon a file gets, from its name alone. A language is a small badge
// with its initials in the colour people know it by, not a copy of its logo;
// the kinds of file that are not a language get a drawing instead.
//
// A drawing is one of icons.ts, or a file or a folder; see FileIcon.vue.
export interface FileIcon {
  letters?: string;
  ink?: string;                     // what the letters are drawn in
  drawing?: string;
  color: string | null;             // null for the plain ones
}

// Each badge is [letters, background, extensions]. The letters are drawn dark
// or white, whichever reads better on that background.
const BADGES: [letters: string, color: string, exts: string][] = [
  ["JS", "#e8c93a", "js mjs cjs jsx"],
  ["TS", "#3178c6", "ts mts cts tsx"],
  ["V", "#41b883", "vue"],
  ["S", "#e8502a", "svelte"],
  ["GO", "#16a5cf", "go"],
  ["PY", "#3b76ab", "py pyi pyw ipynb"],
  ["RS", "#c4623a", "rs"],
  ["JV", "#d9782d", "java"],
  ["K", "#8a5cf0", "kt kts"],
  ["SC", "#cf3b3b", "scala sc sbt"],
  ["GR", "#2c8a94", "groovy gradle"],
  ["C", "#5c7fa8", "c h"],
  ["C+", "#2f6da8", "cpp cc cxx hpp hh hxx"],
  ["C#", "#7f45a8", "cs csx"],
  ["F#", "#378bba", "fs fsi fsx"],
  ["VB", "#5a62b8", "vb"],
  [".N", "#6a4bd6", "sln slnx csproj fsproj vbproj"],
  ["OC", "#5b83e0", "m mm"],
  ["SW", "#ee6340", "swift"],
  ["D", "#1f86c4", "dart"],
  ["RB", "#c23a30", "rb erb gemspec rake"],
  ["P", "#7378b4", "php"],
  ["PL", "#4f6f96", "pl pm"],
  ["LU", "#4a56c0", "lua"],
  ["EX", "#7c5796", "ex exs"],
  ["ER", "#b53a5c", "erl hrl"],
  ["CJ", "#5a9a34", "clj cljs cljc edn"],
  ["HS", "#6d5f99", "hs"],
  ["EL", "#4d95b0", "elm"],
  ["ML", "#e08a1e", "ml mli"],
  ["R", "#3672b8", "r"],
  ["JL", "#9558b2", "jl"],
  ["ZG", "#ee9f2a", "zig"],
  ["NM", "#e0c030", "nim"],
  ["NX", "#5f86c4", "nix"],
  ["PS", "#2f6fb4", "ps1 psm1 psd1"],
  ["H", "#e0562f", "html htm xhtml"],
  ["#", "#6a4fc4", "css"],
  ["S", "#c9639a", "scss sass"],
  ["L", "#3a5a94", "less"],
  ["M", "#4a8fd6", "md mdx markdown"],
  ["Y", "#b8484c", "yml yaml"],
  ["T", "#98603c", "toml"],
  ["<>", "#c98330", "xml xsl xsd plist"],
  ["GQ", "#d1409c", "graphql gql"],
  ["PB", "#4a8f80", "proto"],
  ["TF", "#7a55d8", "tf tfvars hcl"],
  ["TX", "#3c8276", "tex"],
];

// [drawing, colour, extensions]
const DRAWINGS: [drawing: string, color: string, exts: string][] = [
  ["braces", "#c99a2e", "json jsonc json5 jsonl"],
  ["shell", "#5da34a", "sh bash zsh fish bat cmd"],
  ["database", "#4a90c8", "sql db sqlite sqlite3"],
  ["image", "#a06fc8", "png jpg jpeg gif webp avif bmp ico svg"],
  ["archive", "#a8844a", "zip tar gz tgz xz bz2 zst 7z rar deb rpm jar"],
  ["lock", "#8f8877", "lock"],
  ["sliders", "#8f8877", "ini cfg conf env properties service desktop"],
  ["text", "#8f8877", "txt log csv tsv pdf rst"],
];

// Names that say more than their ending does, or that have no ending.
const DOCKER: FileIcon = { letters: "DK", color: "#2a8fdc" };
const MAKE: FileIcon = { letters: "MK", color: "#7a8a4a" };
const GIT: FileIcon = { drawing: "branch", color: "#e0603c" };
const LOCK: FileIcon = { drawing: "lock", color: "#8f8877" };
const NAMES: Record<string, FileIcon> = {
  dockerfile: DOCKER, containerfile: DOCKER, ".dockerignore": DOCKER,
  makefile: MAKE, gnumakefile: MAKE, "cmakelists.txt": { letters: "CM", color: "#3a78b8" },
  ".gitignore": GIT, ".gitattributes": GIT, ".gitmodules": GIT, ".gitkeep": GIT,
  "package-lock.json": LOCK, "npm-shrinkwrap.json": LOCK, "pnpm-lock.yaml": LOCK, "go.sum": LOCK,
  "go.mod": { letters: "GO", color: "#16a5cf" },
  gemfile: { letters: "RB", color: "#c23a30" }, rakefile: { letters: "RB", color: "#c23a30" },
  ".editorconfig": { drawing: "sliders", color: "#8f8877" },
  license: { drawing: "text", color: "#8f8877" },
};

// Perceived brightness: only the yellows and light greens want dark letters.
function ink(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#1c1a16" : "#ffffff";
}

const EXT = new Map<string, FileIcon>();
for (const [letters, color, exts] of BADGES) for (const e of exts.split(" ")) EXT.set(e, { letters, color });
for (const [drawing, color, exts] of DRAWINGS) for (const e of exts.split(" ")) EXT.set(e, { drawing, color });
for (const icon of [...EXT.values(), ...Object.values(NAMES)]) if (icon.letters && icon.color) icon.ink = ink(icon.color);

const PLAIN: FileIcon = { drawing: "file", color: null };
const FOLDER: FileIcon = { drawing: "folder", color: null };

export function fileIcon(name: string): FileIcon {
  if (name.endsWith("/")) return FOLDER;
  const n = name.toLowerCase();
  if (Object.hasOwn(NAMES, n)) return NAMES[n];
  if (/^(docker|container)file\./.test(n)) return DOCKER;
  if (/^\.env(\.|$)/.test(n)) return EXT.get("env") || PLAIN;
  const dot = n.lastIndexOf(".");
  return (dot >= 0 && EXT.get(n.slice(dot + 1))) || PLAIN;
}
