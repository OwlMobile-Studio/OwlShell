// What the strips and lists that things are dragged over have in common.

// Whether this drag carries something of a type. While it is still over the
// page only the types can be read, not the data.
export const carries = (e: DragEvent, type: string): boolean => !!e.dataTransfer?.types.includes(type);

export function carry(e: DragEvent, type: string, data: string): void {
  if (!e.dataTransfer) return;
  e.dataTransfer.setData(type, data);
  e.dataTransfer.effectAllowed = "move";
}

// The element the handler is on, whichever one inside it the pointer is over.
export const handlerOf = (e: Event): HTMLElement => e.currentTarget as HTMLElement;
