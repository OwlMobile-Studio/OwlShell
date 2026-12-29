// Emoji to put in front of a group's name. Part of the name itself, not a
// setting beside it, so it shows wherever the name does: the sidebar, search,
// a notification. Any other can be typed or pasted into the name.
import DATA from "./emoji-data.js";

export interface Emoji { emoji: string; name: string; words: string }

// The likeliest for a project, ahead of the full list.
const SUGGESTED = "💼 📁 💡 🔧 🧪 🔒 📦 🏠 💻 🐳 🐍 🦀 🐧 🐛 🤖 🌐 🧠 🎮 🚀 🔥 ⭐ ⚡ 🎨 🦉".split(" ");

// What stands for each group on its tab.
export const TAB_ICONS: Record<string, string> = {
  "Suggested": "⭐", "Smileys & Emotion": "😀", "People & Body": "👋", "Animals & Nature": "🐻",
  "Food & Drink": "🍔", "Travel & Places": "🚗", "Activities": "⚽", "Objects": "💡",
  "Symbols": "💜", "Flags": "🏁",
};

// [label, [{ emoji, name, words }]], in Unicode's own order. Taken apart the
// first time it is asked for: most runs never open the picker.
let groups: [label: string, list: Emoji[]][] | undefined;
export function allEmoji() {
  return groups ||= (DATA as [string, string][]).map(([label, text]) => [label, text.trim().split("\n").map(line => {
    const [emoji = "", name = "", words = ""] = line.split("|");
    return { emoji, name, words };
  })]);
}

export function suggested(): Emoji[] {
  const by = new Map(allEmoji().flatMap(([, list]) => list).map(e => [e.emoji, e]));
  return SUGGESTED.map(e => by.get(e)).filter(e => !!e);
}

// How well one typed word fits, best first: a word of the name, the start of
// one, the same for the other words, then anywhere at all. -1 is not at all.
function fit(e: Emoji, word: string): number {
  const name = ` ${e.name} `, words = ` ${e.words} `;
  const at = [name.includes(` ${word} `), name.includes(` ${word}`),
              words.includes(` ${word} `), words.includes(` ${word}`),
              word.length > 2 && (name + words).includes(word)];
  return at.indexOf(true);
}

// Every word typed has to be found. An emoji itself can be searched for too.
export function findEmoji(query: string): Emoji[] {
  const all = allEmoji().flatMap(([, list]) => list);
  const pasted = leading(query);
  if (pasted) return all.filter(e => e.emoji === pasted);
  const typed = query.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[a-z0-9+]+/g);
  if (!typed) return [];
  const found = [];
  for (const e of all) {
    const fits = typed.map(w => fit(e, w));
    if (fits.includes(-1)) continue;
    // Between equals, the one whose name says least else: "cat" before "cat face".
    found.push({ e, rank: fits.reduce((a, b) => a + b), size: e.name.split(" ").length });
  }
  return found.sort((a, b) => a.rank - b.rank || a.size - b.size).map(f => f.e);
}

const LEADING = /^\p{RGI_Emoji}\s*/v;

export const leading = (name: string): string | null => name.trimStart().match(LEADING)?.[0].trim() || null;

// The name with this emoji in front, in place of the one that was there. Null
// takes it off.
export function withEmoji(name: string, emoji: string | null): string {
  const rest = name.trimStart().replace(LEADING, "");
  return emoji ? `${emoji} ${rest}` : rest;
}
