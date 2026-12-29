// The only bridge between the terminal and Node. Keep it this small.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pty", {
  spawn: size => ipcRenderer.invoke("pty:spawn", size),
  write: data => ipcRenderer.send("pty:write", data),
  resize: size => ipcRenderer.send("pty:resize", size),
  interrupt: () => ipcRenderer.send("pty:interrupt"),
  onData: cb => ipcRenderer.on("pty:data", (_e, d) => cb(d)),
  onExit: cb => ipcRenderer.on("pty:exit", (_e, i) => cb(i)),
});
