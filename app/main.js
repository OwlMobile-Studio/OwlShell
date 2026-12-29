// Where Electron starts. JavaScript on purpose: the settings folder has to be
// chosen before anything can read a setting, and `import` lines always run
// first. Everything else is in start.ts.
const { app } = require("electron");
const { claim } = require("./instance.ts");

// Opening the app a second time brings the one already running to the front
// instead.
if (claim()) require("./start.ts");
else app.quit();
