// The diff window: its own window, its own small app. It shares the styles,
// the diff parsing and the colouring with the main window, and nothing else.
import { createApp } from "vue";
import DiffWindow from "./features/git/DiffWindow.vue";
import "./styles/index.css";

createApp(DiffWindow).mount("#app");
