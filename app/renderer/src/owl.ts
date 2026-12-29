// The only way out of the page, put there by preload.js. A type and nothing
// else: no file has to import this one.
import type { Owl } from "../../types/ipc.ts";

declare global {
  interface Window { owl: Owl }
}
