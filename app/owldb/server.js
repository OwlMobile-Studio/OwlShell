// An MCP server, which is how an agent is given tools. Started by the agent and
// not by OwlShell, so it knows nothing: each call goes to OwlShell, which knows
// the terminal by its token and decides. See index.ts.
"use strict";
const net = require("node:net");

const { OWL_DB_SOCK: SOCK, OWL_DB_TOKEN: token } = process.env;
const TIMEOUT_MS = 60000;

const text = description => ({ type: "string", description });
const tool = (name, description, properties = {}, required = Object.keys(properties)) =>
  ({ name, description, inputSchema: { type: "object", properties, required } });
const TOOLS = [
  tool("info", "Which database this is: its engine and version, its name, whether it is read-only, whether you may run queries, and how many rows one gives."),
  tool("tables", "All tables and views, by schema. With MongoDB, all collections."),
  tool("describe", "The columns, types, keys, references and indexes of one table. With MongoDB, the fields of one collection and their types, from a sample, and its indexes.", { table: text("Its name, with the schema if it needs one: orders, or billing.invoices") }),
  tool("show", "The SQL or the MongoDB query that is in the person's pane now, and the error if its last run failed. Call this before you change what is already there."),
  tool("write", "Replaces the SQL or the MongoDB query in the person's pane. They read it and run it themselves. Refused if they typed since you last called show.", { sql: text("The whole of the SQL, or of the MongoDB query") }),
  tool("run", "Runs one read-only query and gives back its rows, up to the number that info says. Only if the person allowed it, which info says."),
];
TOOLS[5].inputSchema = { type: "object", properties: { sql: text("One SELECT, WITH, SHOW or EXPLAIN. With MongoDB one SELECT, find or aggregate") }, required: ["sql"] };
const HOW = "You are in a terminal beside a SQL pane in OwlShell, to help a person write queries. " +
  "Look at the tables and describe the ones you need, then put the SQL in the pane with write: do not only print it. " +
  "Call info first: use the SQL of the engine it names, and with MongoDB it says what can be written. You cannot change data, and write runs nothing.";

function ask(name, args) {
  return new Promise(resolve => {
    let got = "";
    const c = net.connect(SOCK || "", () => c.write(JSON.stringify({ token, tool: name, args }) + "\n"));
    c.setEncoding("utf8");
    c.setTimeout(TIMEOUT_MS, () => c.destroy());
    c.on("data", d => { got += d; });
    c.on("error", () => {});
    c.on("close", () => { try { resolve(JSON.parse(got)); } catch { resolve({}); } });
  });
}

const say = m => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
async function handle(m) {
  if (m.id === undefined) return;                       // told, and not asked
  switch (m.method) {
    case "initialize":
      return say({ id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} },
                                       serverInfo: { name: "owl-db", title: "OwlShell database", version: "1" }, instructions: HOW } });
    case "ping": return say({ id: m.id, result: {} });
    case "tools/list": return say({ id: m.id, result: { tools: TOOLS } });
    case "tools/call": {
      const { name, arguments: args } = m.params || {};
      const r = TOOLS.some(t => t.name === name) ? await ask(name, args || {}) : { error: "There is no such tool." };
      const said = typeof r.text === "string" ? r.text : r.error || "OwlShell did not answer. This terminal may be closed.";
      return say({ id: m.id, result: { content: [{ type: "text", text: said }], ...(typeof r.text === "string" ? {} : { isError: true }) } });
    }
    default: return say({ id: m.id, error: { code: -32601, message: "Method not found" } });
  }
}

let line = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", d => {
  line += d;
  for (let at; (at = line.indexOf("\n")) >= 0;) {
    const one = line.slice(0, at);
    line = line.slice(at + 1);
    if (!one.trim()) continue;
    let m;
    try { m = JSON.parse(one); } catch { say({ id: null, error: { code: -32700, message: "Parse error" } }); continue; }
    handle(m);
  }
});
process.stdin.on("end", () => process.exit());
