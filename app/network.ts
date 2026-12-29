// Everything the app needs to reach, or be reached by, another device.
//
// Owns one relay connection and one link per paired device. Each link runs BOTH
// roles over a single TLS stream: a RemoteHost serving this machine's shells,
// and a RemoteClient driving the peer's. There is no server and no client
// device -- see docs/remote-control.md §6.
import { EventEmitter } from "node:events";
import path from "node:path";
import type { Duplex } from "node:stream";
import { codeOf, messageOf } from "./errors.ts";
import { Identity, TrustStore } from "./identity.ts";
import { RelayClient } from "./transport.ts";
import { HostedSessions, RemoteHost, RemoteClient } from "./remote.ts";
import type { Sessions } from "./sessions.ts";
import type { NetworkInfo, SessionState } from "./types/ipc.ts";
import type { HostedSession, Opened, Previewed, PutDone, Statted } from "./types/protocol.ts";
import type { SettingsRead } from "./types/settings.ts";

const RETRY_MS = 5_000;

interface Link { host: RemoteHost; client: RemoteClient; stream: Duplex; sessions: HostedSession[] }
type Pending = { pending: true } & { [K in keyof Link]?: undefined };

interface Heard {
  changed: [];
  data: [pin: string, sid: number, text: string];
  state: [pin: string, sid: number, state: SessionState];
  closed: [pin: string, sid: number];
}
type NetSettings = Pick<SettingsRead, "localOnly" | "allowIncoming" | "relay">;

export class Network extends EventEmitter<Heard> {
  dir: string;
  settings: NetSettings;
  hosted: HostedSessions;
  trust: TrustStore;
  links = new Map<string, Link | Pending>();  // by pin
  online = new Set<string>();
  relay: RelayClient | null = null;
  ident: Identity | null = null;
  identityError: string | undefined;
  lastError: string | null = null;
  timer: NodeJS.Timeout | undefined;

  constructor({ sessions, dir, settings }: { sessions: Sessions; dir: string; settings: NetSettings }) {
    super();
    this.dir = dir;
    this.settings = settings;
    this.hosted = new HostedSessions(sessions);
    this.trust = new TrustStore(path.join(dir, "trusted.json"));
  }

  // Identity is read, never generated: certs come from the user's own tooling.
  identity(): Identity | null {
    if (!this.ident) {
      try { this.ident = new Identity(this.dir).load(); }
      catch (e) { this.identityError = messageOf(e); return null; }
    }
    return this.ident;
  }

  describe(): NetworkInfo {
    const id = this.identity();
    return {
      pin: id?.pin || null,
      identityError: id ? null : this.identityError,
      relayHost: this.settings.relay?.host || "",
      relayPort: this.settings.relay?.port || 8443,
      localOnly: !!this.settings.localOnly,
      allowIncoming: !!this.settings.allowIncoming,
      connected: !!this.relay?.sock && !this.settings.localOnly,
      lastError: this.lastError,
      devices: this.trust.list().map(d => ({
        ...d,
        online: this.online.has(d.pin),
        linked: !!this.links.get(d.pin)?.client,   // pending is not linked
        sessions: this.links.get(d.pin)?.sessions || [],
      })),
      // sessions other devices are running HERE, so the user can see them
      hostedHere: this.hosted.list(),
    };
  }

  // ---------------------------------------------------------------- lifecycle
  async start(): Promise<void> {
    if (this.settings.localOnly) return;      // the master switch: never dial
    if (this.relay) return;
    const id = this.identity();
    if (!id) return;
    const { host, port } = this.settings.relay || {};
    if (!host) { this.lastError = "No relay configured"; this.emit("changed"); return; }

    const relay = this.relay = new RelayClient({
      host, port: port || 8443,
      identity: { cert: id.cert, key: id.key },
      trust: this.trust,
      localOnly: () => !!this.settings.localOnly,
    });
    relay.on("ready", pins => { this.online = new Set(pins); this.#reconcile(); this.emit("changed"); });
    relay.on("peer", (pin, up) => {
      if (up) this.online.add(pin); else { this.online.delete(pin); this.#drop(pin); }
      this.#reconcile(); this.emit("changed");
    });
    relay.on("unsolicited", pin => this.#accept(pin));
    relay.on("disconnected", () => { this.relay = null; this.online.clear(); this.emit("changed"); this.#retry(); });
    relay.on("error", e => { this.lastError = e.message; this.emit("changed"); });

    try { await relay.connect(); this.lastError = null; }
    catch (e) {
      this.relay = null;
      if (codeOf(e) !== "ELOCALONLY") { this.lastError = messageOf(e); this.#retry(); }
    }
    this.emit("changed");
  }

  #retry(): void {
    clearTimeout(this.timer);
    if (this.settings.localOnly) return;
    this.timer = setTimeout(() => this.start(), RETRY_MS);
    this.timer.unref?.();
  }

  stop(): void {
    clearTimeout(this.timer);
    for (const pin of [...this.links.keys()]) this.#drop(pin);
    try { this.relay?.close(); } catch {}
    this.relay = null;
    this.online.clear();
    this.emit("changed");
  }

  // The master switch. Turning it on tears the connection down rather than
  // merely refusing new ones: see docs/remote-control.md §6a.
  setLocalOnly(v: boolean): void {
    this.settings.localOnly = !!v;
    if (v) this.stop(); else this.start();
    this.emit("changed");
  }

  // Changing where the relay is means dropping the old connection: staying
  // attached to the previous one would be the opposite of what was asked.
  setRelay(host: string, port: number): void {
    this.settings.relay = { host: String(host || "").trim(), port: +port || 8443 };
    this.stop();
    if (this.settings.relay.host) this.start();
    this.emit("changed");
  }

  setAllowIncoming(v: boolean): void {
    this.settings.allowIncoming = !!v;
    for (const l of this.links.values()) if (l.host) l.host.allow = this.#mayHost();
    this.emit("changed");
  }

  #mayHost(): boolean { return !this.settings.localOnly && !!this.settings.allowIncoming; }

  // ------------------------------------------------------------------- links
  #reconcile(): void {
    for (const d of this.trust.list()) {
      if (!this.online.has(d.pin) || this.links.has(d.pin)) continue;
      // Both sides are online and trust each other, so both would dial at once.
      // The lower pin takes the TLS client role: deterministic, no negotiation.
      const me = this.identity()?.pin;
      if (me && me < d.pin) this.#link(d.pin, true);
    }
  }

  #accept(pin: string): void {
    if (!this.trust.trusts(pin) || this.links.has(pin)) return;
    this.#link(pin, false);
  }

  async #link(pin: string, initiator: boolean): Promise<void> {
    if (this.links.has(pin) || !this.relay) return;
    this.links.set(pin, { pending: true });
    let stream: Duplex;
    try { stream = await this.relay.secureTo(pin, { initiator }); }
    catch (e) {
      if (process.env.OWL_DEBUG) console.error(`[net] secureTo ${pin.slice(0,6)} failed: ${messageOf(e)}`);
      this.links.delete(pin); this.lastError = `${pin}: ${messageOf(e)}`; this.emit("changed"); return;
    }

    const host = new RemoteHost(stream, {
      hosted: this.hosted, peer: pin, allow: this.#mayHost(),
    });
    const client = new RemoteClient(stream);
    const link: Link = { host, client, stream, sessions: [] };
    this.links.set(pin, link);

    // A device that opens a shell here should show up in the UI immediately.
    host.on("opened", () => this.emit("changed"));
    client.on("data", (sid, bytes) => this.emit("data", pin, sid, bytes.toString()));
    client.on("state", (sid, state) => this.emit("state", pin, sid, state));
    client.on("closed", sid => {
      link.sessions = link.sessions.filter(s => s.sid !== sid);
      this.emit("closed", pin, sid); this.emit("changed");
    });
    client.on("remote-error", why => { this.lastError = `${pin}: ${why}`; this.emit("changed"); });
    stream.on("close", () => this.#drop(pin));

    // Reattach to whatever is still running over there.
    try {
      link.sessions = await client.list();
      for (const s of link.sessions) await client.attach(s.sid).catch(() => {});
    } catch {}
    this.emit("changed");
  }

  #drop(pin: string): void {
    const l = this.links.get(pin);
    if (!l) return;
    if (process.env.OWL_DEBUG) console.error(`[net] drop ${pin.slice(0,6)}`, new Error().stack?.split("\n")[2]?.trim());
    this.links.delete(pin);
    try { l.host?.shutdown(); } catch {}
    try { l.stream?.destroy(); } catch {}
    this.emit("changed");
  }

  // ------------------------------------------------------------- pairing
  pair(pin: string, name?: string): void {
    pin = String(pin || "").trim();
    if (!/^[A-Za-z0-9_-]{20,}$/.test(pin)) throw new Error("That does not look like a device pin");
    if (pin === this.identity()?.pin) throw new Error("That is this device's own pin");
    this.trust.add(pin, name || pin.slice(0, 8));
    this.#reconcile(); this.emit("changed");
  }

  unpair(pin: string): void { this.#drop(pin); this.trust.remove(pin); this.emit("changed"); }

  // ------------------------------------------------- driving a remote shell
  #client(pin: string): Link {
    const l = this.links.get(pin);
    if (!l?.client) throw new Error("That device is not connected");
    return l;
  }
  async openRemote(pin: string, opts?: { cwd?: string; cols?: number; rows?: number }): Promise<Opened> {
    const l = this.#client(pin);
    const r = await l.client.open(opts || {});
    l.sessions.push({ sid: r.sid, cwd: r.cwd, state: r.state });
    this.emit("changed");
    return r;
  }
  writeRemote(pin: string, sid: number, d: string): void { this.#client(pin).client.write(sid, Buffer.from(d, "utf8")); }
  resizeRemote(pin: string, sid: number, c: number, r: number): void { this.#client(pin).client.resize(sid, c, r); }
  interruptRemote(pin: string, sid: number): void { this.#client(pin).client.interrupt(sid); }
  closeRemote(pin: string, sid: number): void { this.#client(pin).client.close(sid); }
  statRemote(pin: string, sid: number, p: string): Promise<Statted> { return this.#client(pin).client.stat(sid, p); }
  previewRemote(pin: string, sid: number, p: string, w?: number): Promise<Previewed> { return this.#client(pin).client.preview(sid, p, w); }
  putRemote(pin: string, sid: number, buf: Buffer, ext: string): Promise<PutDone> { return this.#client(pin).client.put(sid, buf, ext); }
}
