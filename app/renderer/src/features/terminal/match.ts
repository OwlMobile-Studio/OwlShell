// Which command to offer for what has been typed so far, or null. The
// project's own commands come before history, and among those the one used
// last. `history` is newest first.
export function match(typed: string, { commands, history }: { commands: string[]; history: string[] }): string | null {
  if (!typed.trim() || /^\s/.test(typed)) return null;
  const fits = (c: string) => c.length > typed.length && c.startsWith(typed);
  const mine = commands.filter(fits);
  if (mine.length) {
    const set = new Set(mine);
    return history.find(c => set.has(c)) || mine[0];
  }
  return history.find(fits) || null;
}
