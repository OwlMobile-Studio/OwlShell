// Said in the corner of the window for a moment. One for each tab, the newest first.
import { ui } from "./state.ts";
import type { Toast } from "../../../../types/ipc.ts";

const MAX_TOASTS = 4;
export const showToast = (toast: Toast): void => {
  ui.toasts = [toast, ...ui.toasts.filter(t => t.key !== toast.key)].slice(0, MAX_TOASTS);
};
