// Markdown, rendered for the file view.
//
// The file is not trusted: it can be anything a clone or a download put there,
// and what comes out of here goes into the page as HTML. So nothing in the file
// is passed through. Raw HTML keeps a short list of plain tags with every
// attribute taken off. A link carries its target in data-href, never in href:
// following one would replace the app's own page, so FileView opens it instead.
import { Marked } from "marked";
import { highlightLines, languageOf } from "../../shared/hl.ts";

export const isMarkdown = (path: string) => languageOf(path) === "markdown";

const escape = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// The same, for text that may already hold entities, as raw HTML does.
const escapeOnce = (s: string) => s.replace(/&(?!#?\w+;)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const TAGS = new Set(["b", "strong", "i", "em", "u", "s", "del", "ins", "mark", "small", "sub", "sup",
  "kbd", "code", "samp", "var", "pre", "br", "hr", "p", "div", "span", "blockquote", "center",
  "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd", "details", "summary",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption"]);

export type Target =
  | { url: string; anchor?: undefined; path?: undefined }
  | { anchor: string; url?: undefined; path?: undefined }
  | { path: string; url?: undefined; anchor?: undefined };

/**
 * What a link or an image in the file points at, or null for anything that is
 * not to be opened: { url }, { anchor } or { path }, a path being relative to
 * the file's own folder.
 *
 * Only relative paths. An absolute one means a site's root rather than this
 * disk's, and on Windows //host/share would make this computer sign in to a
 * machine the file chose. A backslash is refused for the same reason.
 */
export function target(href: unknown): Target | null {
  const h = String(href ?? "").trim();
  if (/^https?:\/\//i.test(h)) return URL.canParse(h) ? { url: h } : null;
  let plain: string;
  try { plain = decodeURIComponent(h.startsWith("#") ? h.slice(1) : h.replace(/[?#].*$/s, "")); }
  catch { return null; }
  if (h.startsWith("#")) return { anchor: plain };
  if (!plain || /^[/\\]|\\|\0|^[a-z][a-z\d+.-]*:/i.test(plain)) return null;
  return { path: plain };
}

/** `rel`, written in the file at `file`, as a path spelled the way that one is. */
export function beside(file: string, rel: string): string {
  const sep = file.includes("\\") && !file.includes("/") ? "\\" : "/";
  const out = file.split(sep).slice(0, -1);
  for (const part of rel.split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && out.length && !["", ".", "..", "~"].includes(out.at(-1)!)) out.pop();
    else out.push(part);
  }
  return out.join(sep);
}

const link = (href: string, title?: string | null) => {
  if (!target(href)) return "<a>";
  return `<a role="link" tabindex="0" data-href="${escape(href)}" title="${escape(title || href)}">`;
};

// A picture beside the file is read by FileView once this is on the page. One
// on the web is named and not fetched: opening a file must not tell anyone.
const image = (src: string, alt: string) => (target(src)?.path
  ? `<img data-src="${escape(src)}" alt="${escape(alt)}">`
  : `<span class="mdimg" title="${escape(src)}">${escape(alt || "image")}</span>`);

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
};

function rawHtml(text: string): string {
  const TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][a-z\d-]*)((?:"[^"]*"|'[^']*'|[^'"<>])*)>/gi;
  let out = "", at = 0;
  for (const m of text.matchAll(TAG)) {
    out += escapeOnce(text.slice(at, m.index));
    at = m.index + m[0].length;
    const name = m[2]?.toLowerCase() || "";
    if (name === "a") out += m[1] ? "</a>" : link(attr(m[3], "href"));
    else if (name === "img") out += image(attr(m[3], "src"), attr(m[3], "alt"));
    else if (TAGS.has(name)) out += `<${m[1]}${name}>`;
  }
  return out + escapeOnce(text.slice(at));
}

const code = (text: string, lang: string) =>
  `<pre><code>${highlightLines(text.split("\n"), lang).join("\n")}</code></pre>\n`;

// The name GitHub gives a heading, which is what links to it are written for.
const slug = (text: string) => text.toLowerCase().replace(/<[^>]*>/g, "").replace(/&#?\w+;/g, "").trim()
  .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

export function renderMarkdown(source: string): string {
  const used = new Map<string, number>();
  const marked = new Marked({
    gfm: true,
    renderer: {
      html: ({ text }) => rawHtml(text),
      code: ({ text, lang }) => code(text, (lang || "").trim().split(/[\s,{]/)[0].toLowerCase()),
      image: ({ href, text }) => image(href, text),
      link({ href, title, tokens }) { return `${link(href, title)}${this.parser.parseInline(tokens)}</a>`; },
      // Not an id: the page has its own, and a heading called "sidebar" would
      // take the sidebar's styles.
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const name = slug(html), n = used.get(name) || 0;
        used.set(name, n + 1);
        return `<h${depth} data-slug="${escape(n ? `${name}-${n}` : name)}">${html}</h${depth}>\n`;
      },
    },
  });
  // Front matter is settings for some other program, not a rule and a heading.
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const front = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  return (front ? code(front[1], "yaml") : "") + marked.parse(front ? text.slice(front[0].length) : text);
}
