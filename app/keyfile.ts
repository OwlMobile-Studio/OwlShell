// Whether ssh will take a private key as it is, and making it so. ssh refuses a
// key that others can read: on Linux by its mode, on Windows by who is in its
// list of permissions. Only that list is looked at, never what is in the key.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { KeyAccess } from "./types/ipc.ts";

// The accounts Windows' OpenSSH lets have a key besides you: SYSTEM and Administrators.
const TRUSTED = ["S-1-5-18", "S-1-5-32-544"];

// PowerShell is given the path in the environment, never in the command, so no
// name of a file can be read as code. Accounts are told by their SIDs, which are
// the same in every language Windows is in; the names are only for showing.
const LOOK = `
$ErrorActionPreference = 'Stop'
$sid = [System.Security.Principal.SecurityIdentifier]
$acl = Get-Acl -LiteralPath $env:OWL_KEY
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$owner = $acl.GetOwner($sid).Value
$who = @($acl.GetAccessRules($true, $true, $sid) | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object {
  $s = $_.IdentityReference.Value
  $name = $s; try { $name = $_.IdentityReference.Translate([System.Security.Principal.NTAccount]).Value } catch {}
  @{ sid = $s; name = $name }
})
ConvertTo-Json -Compress -Depth 3 @{ me = $me; owner = $owner; who = $who }
`;
// Yours alone: what came from the folder is cut off, and only you are let in.
const FIX = `
$ErrorActionPreference = 'Stop'
$sid = [System.Security.Principal.SecurityIdentifier]
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = New-Object System.Security.AccessControl.FileSecurity
$owner = (Get-Acl -LiteralPath $env:OWL_KEY).GetOwner($sid)
if ($owner.Value -ne $me.Value -and $owner.Value -notin @(${TRUSTED.map(s => `'${s}'`).join(", ")})) { $acl.SetOwner($me) }
$acl.SetAccessRuleProtection($true, $false)
$acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'Allow')))
Set-Acl -LiteralPath $env:OWL_KEY -AclObject $acl
`;

function powershell(script: string, file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
      { env: { ...process.env, OWL_KEY: file }, timeout: 15000, windowsHide: true, encoding: "utf8" },
      (err, out, said) => (err ? reject(new Error(String(said).trim().split(/\r?\n/)[0] || err.message)) : resolve(out)));
  });
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

// What came back from LOOK, looked at.
export function windowsAccess(said: unknown): KeyAccess {
  if (!isObject(said) || typeof said.me !== "string" || typeof said.owner !== "string") return { state: "unknown", why: "Windows did not say who may use the key." };
  const me = said.me, mine = [me, ...TRUSTED];
  const who = (Array.isArray(said.who) ? said.who : [said.who]).filter(isObject);
  const others = who.filter(w => typeof w.sid === "string" && !mine.includes(w.sid))
    .map(w => (typeof w.name === "string" ? w.name : String(w.sid)));
  if (!mine.includes(said.owner)) others.unshift(`its owner, ${said.owner}`);
  return others.length ? { state: "open", who: [...new Set(others)] } : { state: "ok" };
}

// What a mode says: ssh wants nothing for the group or for others. It asks that
// only of a key that is yours: one that root shares with you is taken as it is.
export function modeAccess(mode: number, uid: number, me: number): KeyAccess {
  if (uid !== me) return { state: "ok" };
  const who = [...(mode & 0o070 ? ["its group"] : []), ...(mode & 0o007 ? ["everyone"] : [])];
  return who.length ? { state: "open", who } : { state: "ok" };
}

export async function keyAccess(file: string, platform = process.platform): Promise<KeyAccess> {
  if (!path.isAbsolute(file)) return { state: "unknown", why: "The key's path is not a whole one." };
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return { state: "missing" }; }
  if (!st.isFile()) return { state: "missing" };
  if (platform !== "win32") return modeAccess(st.mode, st.uid, process.getuid?.() ?? st.uid);
  try { return windowsAccess(JSON.parse(await powershell(LOOK, file)) as unknown); }
  catch (e) { return { state: "unknown", why: e instanceof Error ? e.message : String(e) }; }
}

// Made yours alone, and looked at again.
export async function fixKey(file: string, platform = process.platform): Promise<KeyAccess> {
  if (platform === "win32") await powershell(FIX, file);
  else fs.chmodSync(file, 0o600);
  return keyAccess(file, platform);
}
