// An agent tab is called after an animal, Claude.Rabbit 🐰, since a name and a
// picture are easier to tell apart at a glance than (1) and (2).

// Only emoji old enough to be in any system's font, one animal per picture.
export const ANIMALS = [
  ["Rabbit", "🐰"], ["Tiger", "🐯"], ["Bear", "🐻"], ["Fox", "🦊"], ["Panda", "🐼"],
  ["Koala", "🐨"], ["Lion", "🦁"], ["Wolf", "🐺"], ["Cat", "🐱"], ["Dog", "🐶"],
  ["Mouse", "🐭"], ["Hamster", "🐹"], ["Frog", "🐸"], ["Monkey", "🐵"], ["Pig", "🐷"],
  ["Cow", "🐮"], ["Horse", "🐴"], ["Chicken", "🐔"], ["Penguin", "🐧"], ["Eagle", "🦅"],
  ["Duck", "🦆"], ["Bat", "🦇"], ["Turtle", "🐢"], ["Snake", "🐍"], ["Lizard", "🦎"],
  ["Octopus", "🐙"], ["Crab", "🦀"], ["Dolphin", "🐬"], ["Whale", "🐳"], ["Shark", "🦈"],
  ["Elephant", "🐘"], ["Camel", "🐫"], ["Deer", "🦌"], ["Butterfly", "🦋"], ["Bee", "🐝"],
  ["Snail", "🐌"],
].map(([name, emoji]) => `${name} ${emoji}`);

// A random animal that no open tab has, whichever agent that tab is for, so
// Claude.Fox and Codex.Fox are not open together. With every animal out, they
// are shared, and numbered where the whole name would be the same.
export function animalName(base: string, open: string[], random = Math.random): string {
  const free = ANIMALS.filter(a => !open.some(name => name.endsWith(`.${a}`)));
  const from = free.length ? free : ANIMALS;
  const name = `${base}.${from[Math.floor(random() * from.length)]}`;
  if (!open.includes(name)) return name;
  for (let i = 2; ; i++) if (!open.includes(`${name} ${i}`)) return `${name} ${i}`;
}
