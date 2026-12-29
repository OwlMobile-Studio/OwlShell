// What went wrong, in plain words, with the database's own kept beside it.
import { codeOf, messageOf } from "../errors.ts";
import type { Database } from "../types/settings.ts";

const first = (err: unknown): unknown => (err instanceof AggregateError && err.errors.length ? err.errors[0] : err);
const BAD_PASSWORD = new Set(["28P01", "ER_ACCESS_DENIED_ERROR", "ER_ACCESS_DENIED_NO_PASSWORD_ERROR"]);
export const isBadPassword = (err: unknown): boolean => BAD_PASSWORD.has(String(codeOf(err)));

export function plain(e: unknown, d: Pick<Database, "host" | "port" | "user" | "database">, port: number): { error: string; detail?: string } {
  const err = first(e), code = String(codeOf(err)), detail = messageOf(err).trim();
  const at = `${d.host}, port ${port}`;
  const say = (error: string) => ({ error, ...(detail && detail !== error ? { detail } : {}) });
  if (isBadPassword(err)) return say(`The server refused the password for ${d.user}.`);
  switch (code) {
    case "ECONNREFUSED": return say(`Nothing is listening at ${at}.`);
    case "ENOTFOUND": case "EAI_AGAIN": return say(`There is no address for ${d.host}. Check the name, and your network.`);
    case "ETIMEDOUT": case "ER_CONNECTION_TIMEOUT": return say(`${at} did not answer in time.`);
    case "EHOSTUNREACH": case "ENETUNREACH": return say(`${d.host} cannot be reached from here.`);
    case "3D000": case "ER_BAD_DB_ERROR": return say(`There is no database called ${d.database}.`);
    case "ER_DBACCESS_DENIED_ERROR": case "42501": return say(`${d.user} may not use the database ${d.database}.`);
    case "28000": return say(`The server does not let ${d.user} in from here.`);
    case "53300": case "ER_CON_COUNT_ERROR": return say("The server has no connection left to give.");
    case "ER_SERVER_SSL_DISABLED": return say("The server does not offer encryption, so OwlShell did not sign in.");
  }
  if (/does not support SSL/.test(detail)) return say("The server does not offer encryption, so OwlShell did not sign in.");
  return say("Could not connect.");
}

// Of a question that was asked, not of connecting. What the database says is
// the best there is, without the driver's own around it.
export function inWords(err: unknown): { error: string; detail?: string } {
  const e = err as { sqlMessage?: unknown; hint?: unknown; code?: unknown };
  const text = typeof e?.sqlMessage === "string" ? e.sqlMessage : messageOf(err).trim();
  const code = typeof e?.code === "string" && /^[0-9A-Z_]{5,}$/.test(e.code) ? e.code : "";
  const more = [typeof e?.hint === "string" ? e.hint : "", code].filter(Boolean).join("\n");
  return { error: text || "That did not work.", ...(more ? { detail: more } : {}) };
}

// It was told to stop, by Cancel.
const STOPPED = new Set(["57014", "ER_QUERY_INTERRUPTED"]);
export const isStopped = (err: unknown): boolean => STOPPED.has(String(codeOf(err)));

// Whether it is for what is in a row, and not a lock, a full disk or the connection.
// What is not known to be is not taken for it. MariaDB and MySQL say some only by number.
const ROW = new Set([1048, 1265, 1292, 1364, 1366, 1367, 1406, 1411, 1525, 1526, 1644, 3140, 3156, 3819, 4025]), LINK = new Set([1216, 1452]);
export function rowOf(err: unknown): "bad" | "link" | undefined {
  const e = err as { errno?: unknown; sqlState?: unknown; code?: unknown };
  if (typeof e?.errno === "number" && typeof e.sqlState === "string") return LINK.has(e.errno) ? "link" : ROW.has(e.errno) || /^2[23]/.test(e.sqlState) ? "bad" : undefined;
  const code = typeof e?.code === "string" && e.code.length === 5 ? e.code : "";
  return code === "23503" ? "link" : /^(2[23]|44|P0001|54000)/.test(code) ? "bad" : undefined;
}
