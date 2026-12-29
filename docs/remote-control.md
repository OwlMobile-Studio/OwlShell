# Remote control

**Goal.** From the desktop, attach to a shell running on the laptop and type
into it. Both machines are behind NAT. Neither can accept inbound connections.
A VPS you own sits in the middle.

**Not the goal.** Screen sharing, file sync, or a replacement for SSH into
servers. This is for *your own* machines, which are peers, not servers.

---

## 1. Two layers, kept apart

The single most important structural decision here:

```
  session protocol      open / data / resize / close / reattach
  ──────────────────    knows nothing about NAT, relays or sockets
  transport             gets an authenticated, encrypted, ordered
                        byte stream to a named device, somehow
```

The session protocol is the product. The transport is plumbing, and there are
three credible ways to build it. Keeping them separate means the transport can
change without touching tab, group, or scrollback logic — and it means you can
ship with the easy transport and upgrade later.

### Transport options

| | NAT traversal | Work | Dependency |
|---|---|---|---|
| **A. WebSocket relay on your VPS** ✅ | Always works (outbound only) | Medium — you write it | Your VPS only |
| **B. Mesh VPN (Tailscale / Headscale)** ❌ | Best — WireGuard P2P | Low — mostly config | A vendor's client on every machine |
| **C. SSH reverse tunnels via the VPS** | Works | Low | sshd everywhere; weak on Windows |

**Decision: A, build the relay.** Chosen for dependency reasons, not technical
ones — see [dependency policy](#dependency-policy) below.

**B is rejected.** Even self-hosting the control server with Headscale, every
machine still runs a large vendor client holding privileged network access, and
2026 showed what that surface costs: privileged command execution in
`tssentineld` (TS-2026-001), a local web UI access-control bypass (TS-2026-002),
SSH socket and ACL bypasses (TS-2026-004/005/006), and the "tailworm" Tailscale
SSH flaws, disclosed before patches landed. Note where those bugs live — the
client's *extra* surface: SSH, Serve, Funnel, the web UI, subnet routers. Not
WireGuard's cryptography, which held. That distinction drives the policy below.

The tailworm failure mode is also the exact one this design must avoid: one
compromised device pivoting to everything it can reach. See
[blast radius](#blast-radius).

Because of the layer split this is not a one-way door: the session protocol in
§6 is identical under all three.

The rest of this document assumes **A**.

---

## 2. Trust boundary

**The relay is untrusted.** Treat the VPS as a hostile network, not as part of
the app. It is a dumb pipe that routes opaque frames between devices.

A relay that can inject keystrokes into your shell is a remote code execution
service. The whole design follows from refusing to build that.

| Compromised relay can | Compromised relay cannot |
|---|---|
| Drop or delay frames (denial of service) | Read terminal output or input |
| See which devices are online, and when | Inject keystrokes or commands |
| See frame sizes and timing | Open a session |
| Refuse to route | Impersonate a device |

Consequences, which must hold even if root on the VPS is lost:

- Session content is **end-to-end encrypted** between devices.
- Authorization is **cryptographic, not relay-side**. The relay's routing table
  is abuse control, never the security boundary. If it misroutes a frame, the
  handshake fails because the static key is not in the receiver's trust store.
- Pairing happens **between devices**, confirmed by a human. The relay is not
  consulted about who may talk to whom.

### Blast radius

Compromising one device must not yield the others. Mesh VPNs tend to fail here:
membership implies reachability, so one foothold reaches everything. The tailworm
advisory is precisely that — pivot from a single compromised device to any host
it can reach.

Rules that keep the radius small:

- **Trust is pairwise, not mesh-wide.** Pairing A↔B grants nothing about C.
  There is no "network" to join and no group membership to inherit.
- **Reachability is not authorization.** Being routable by the relay means
  nothing; a session needs a static key already in the trust store *and* remote
  control enabled on the target.
- **No ambient privilege.** A remote session gets a shell as the user who opted
  in, nothing more. No daemon running as root, no privileged helper, no agent
  forwarding, no socket forwarding. Each of those is a tailworm-class pivot and
  we ship none of them.
- **Revocation is unilateral and local.** Any device can cut any peer without
  the relay's cooperation or the peer's consent.

### What is still exposed

Be honest about this; E2E encryption does not hide metadata:

- Which device IDs connect, from which IP, at what times.
- How much traffic flows and when — enough to infer activity, typing bursts,
  and roughly when a build finished.

Routing everything through one relay is the cost of refusing a vendor client. A
later P2P upgrade (§9.2) would close most of this gap on our own terms. Since the
VPS is yours and the allowlist holds only your keys, the metadata is at least
only exposed to a machine you control.

### Dependency policy

"No third parties" is the right instinct applied to *services and clients*. It
is the wrong instinct applied to *cryptographic primitives*, and conflating the
two would make OwlShell less safe, not more.

The 2026 Tailscale bugs were not broken crypto. WireGuard's Noise construction
held. The failures were in feature surface wrapped around it. The lesson is
**take less code and less surface — not write your own crypto.**

| | Rule |
|---|---|
| Network services | **Self-hosted only.** No vendor infrastructure in the critical path. |
| Privileged clients | **None.** No third-party daemon with network or root privilege. |
| Crypto primitives | **The standard library.** TLS 1.3 via Node's OpenSSL. No third-party crypto at all, and nothing hand-rolled. |
| Protocol design | **Standard constructions.** TLS 1.3 with pinned certificates. No bespoke handshakes. |
| Everything else | Minimise count, prefer small and auditable, pin and review. |

Writing our own X25519, our own AEAD, or our own handshake would be strictly
more dangerous than anything rejected above. Hand-rolled crypto fails silently
and the bugs are not found by use. If this rule is ever in tension with the
others, this rule wins.

---

## 3. Device identity

Each device holds a **TLS certificate and private key**, in PEM, at a known path
in its config directory. OwlShell *reads* that identity; it never creates one.

```
~/.config/OwlShell/identity/device.crt
~/.config/OwlShell/identity/device.key   (0600)
```

- **Device pin** = `SHA-256(SubjectPublicKeyInfo)`, first 16 bytes, shown as
  base32. This is what the UI, the trust store and the relay allowlist address.
- The key never leaves the device. No escrow, no server-side recovery: losing a
  device means revoking it elsewhere, not recovering it.

### Why the app does not generate it

Node cannot create X.509 certificates, so generating one would mean taking a
dependency purely to mint a key. Reading an identity instead means **zero crypto
dependencies** — TLS comes from Node's standard library — and keeps key
generation out of OwlShell's threat surface entirely.

Generate it with whatever tool you trust:

```bash
# Linux
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
  -days 3650 -nodes \
  -keyout device.key -out device.crt -subj "/CN=$(hostname)"
```

On Windows, use the same `openssl` (Git for Windows ships one) or PowerShell's
built-in `New-SelfSignedCertificate` exported to PEM. ECDSA P-256 is fine if
**Use ECDSA P-256, not Ed25519.** Electron's TLS is BoringSSL, which rejects
Ed25519 *certificates*: the relay handshake dies with
`SSLV3_ALERT_HANDSHAKE_FAILURE` (alert 40). Node's OpenSSL accepts them happily,
so every test outside the app passed and only running the real Electron build
caught it. The pin is a hash of the SubjectPublicKeyInfo either way, so the
scheme is unchanged — only the curve.

**Set a long validity.** A self-signed certificate quietly expiring would break
remote control with a confusing error, and nothing here benefits from short
lifetimes.

If the identity is missing or unreadable, OwlShell says so and names the path.
It never falls back to an unauthenticated connection.

---

## 4. Enrolment

With no accounts and machines you own, there is nothing to automate. Trust is
established **by hand, out of band**, which is both less code and stronger than
any pairing protocol.

1. On each device: **Devices → This device** shows its pin.
2. Add each device's pin to the other's trust store, under a friendly name.
   Twice, ever.
3. Add both pins to the relay's allowlist on the VPS.

**What this deletes:** pairing phrases, one-time tokens, a mutual handshake for
strangers, and a short-authentication-string comparison UI. All of that exists
to establish trust between devices that have never met. Yours have met.

**It is also safer.** There is no handshake for the relay to sit in the middle
of, because neither device will complete a connection with a key it was not
given directly. A MITM has nothing to attack: it cannot present a pin already in
the trust store.

### Revocation

Delete the pin from the other devices' trust stores and from the relay's
allowlist. The revoked device can then neither be routed to nor authenticated.
With no account there is no central revocation to propagate — the trust stores
*are* the state.

---

## 5. Transport: two layers of TLS

Both layers are ordinary TLS 1.3 from Node's standard library. There is no
bespoke handshake anywhere, and no third-party crypto.

```
  inner: device <-> device     mTLS, pinned.  The relay cannot read this.
  outer: device <-> relay      mTLS, pinned.  The network cannot read this.
         WebSocket over TLS
```

The outer layer stops the network seeing who talks to the relay. The inner layer
stops **the relay** seeing anything but ciphertext. They are independent: the
relay terminates the outer one and never the inner.

### Why mTLS rather than Noise

Noise is a good fit on paper — raw keys, no PKI, no expiry. It was rejected
because every JavaScript implementation pulls a **native** crypto module, which
would be a second native dependency alongside `node-pty`, on Windows, the
platform already carrying the most build risk. TLS 1.3 adds none, comes from the
standard library, and OpenSSL is more scrutinised than any JS Noise library.

Verified working over a relayed `Duplex` rather than a socket: TLS 1.3
negotiated, mutual authentication, pinning on raw SPKI, and an unknown key
refused.

### Pinning is the whole security boundary

TLS is used **without a CA**. Both ends set `rejectUnauthorized: false` and then
verify the peer's SPKI hash against the trust store by hand.

> Skipping that manual check leaves no authentication at all. It must live in
> one function, used everywhere, with a test asserting an unknown key is
> **refused** — not merely that a known key is accepted.

### Connect and route

A device dials the relay **outbound**, which is what makes NAT irrelevant,
presenting its client certificate. The relay checks the pin against its
allowlist file and needs no challenge/response of its own.

```
C -> S   HELLO  { pin, protocol: 1 }        (after the outer mTLS handshake)
S -> C   READY  { peers_online: [pin, ...] }
C -> S   FRAME  { to: pin, payload: <opaque bytes> }
S -> C   FRAME  { from: pin, payload: <opaque bytes> }
S -> C   PEER   { pin, online: bool }
```

`payload` carries the inner TLS records. **The relay never parses it.** If it
ever needs to, the design has gone wrong.

### Relay responsibilities

It does so little that this is the full list:

- Route frames between connected devices.
- Report presence.
- Enforce limits: max frame size (64 KiB), per-device rate limit, one
  connection per pin, idle timeout.
- Log connection metadata, never payloads.

It must **not**: persist payloads, decide who may talk to whom, hold any private
key, or terminate the inner TLS session.

### Deployment

~300 lines of Node, no database, state is one map of `pin -> socket`. TLS via a
reverse proxy or directly; systemd unit; restart-safe because devices reconnect
with backoff. A few KB of memory per connected device.

---

## 6. Session protocol

Everything below runs **inside** the inner TLS session, so the relay sees none of
it. The framing is binary, not CBOR or JSON:

```
[type:1][session:2][length:4][payload...]
```

Control messages are JSON in the payload, because they are rare. Terminal data
is raw bytes, because base64-ing every keystroke and every chunk of scrollback
would add a third again to the traffic. No dependency either way.

### Control

```
open    { session_id, shell?, cwd?, cols, rows, env? }  → opened { session_id }
attach  { session_id, since_seq }                       → attached { seq, scrollback }
data    { session_id, seq, bytes }                      ← both directions
resize  { session_id, cols, rows }
signal  { session_id, sig }                             SIGINT, SIGTERM
close   { session_id }
list    { }                                             → sessions [ Session, ... ]
ping    { } / pong { }                                  liveness, 15 s
```

### Sessions cross operating systems

A Linux box driving a Windows shell is the normal case here, not an edge case.
Two rules keep that from leaking everywhere:

- **The host decides.** Default shell, path format and line endings are the
  *host's*, never the client's. A Linux client asking to `open` a session must
  not send a POSIX shell path or a `~` prefix.
- **`cwd` is an opaque display string.** The client renders it and never parses,
  joins or splits it. `C:\Users\quantm\Projects` means nothing to a Linux
  client beyond text to show in a tab.

`signal` is the leaky one. On Linux it maps to a real signal; on Windows the
host must translate an interrupt into writing `0x03` into the PTY instead. Keep
that translation on the host side so the protocol stays uniform.

### Roles are symmetric

Every device is both **host** (owns PTYs) and **client** (drives someone else's).
There is no server install. Two PCs can control each other at the same time.

### Sessions outlive connections

A remote session is owned by its host. If the controlling device disconnects —
lid closed, network dropped — the PTY **keeps running**. This is the tmux
property, and it is the main reason to build this rather than use SSH directly.

This dictates the code's shape. `HostedSessions` lives for the life of the app
and owns the sessions and their scrollbacks; `RemoteHost` is a disposable view
bound to one connection. The PTY listeners belong to the former, so output keeps
landing in the scrollback **with nobody connected**.

Putting those listeners on the connection instead is the obvious mistake, and it
fails quietly: everything works until you actually disconnect, and then reattach
replays only what arrived before the drop. It was caught by testing a real
disconnect rather than a simulated one.

The host keeps a per-session ring buffer (10k lines, matching `tabsh`'s
scrollback) and a monotonic `seq` per emitted chunk. On reattach the client
sends the last `seq` it saw and the host replays from there, or sends the whole
buffer if that point has rolled off.

### Flow control

A runaway process (`yes`, a chatty build) will outrun the link and can swamp the
relay or stall the UI. The host maintains a send window and stops reading from
the PTY when unacked bytes exceed it, which applies natural back-pressure to the
writing process. Output continues into the ring buffer regardless, so nothing is
silently lost from the user's view of scrollback.

---

## 6a. Local only

A master switch that cuts **both** directions, because "nobody can reach me" and
"I cannot reach anyone" are different fears and one control should settle both.

It works by not connecting to the relay at all. That is the point: there is no
inbound path to refuse, because there is no socket. It is not a UI state with
the network still live underneath, and there is a test that holds it to that —
with the switch on, `RelayClient.connect()` rejects with `ELOCALONLY` and no
socket is opened; with it off, the same client connects.

It is distinct from **Allow remote sessions**, which governs only whether a
trusted device may open a shell here. Two levels, because they are genuinely
different positions:

| | reach others | others reach me |
|---|---|---|
| Local only | no | no |
| Allow remote sessions **off** | yes | no |
| Allow remote sessions **on** | yes | yes |

While Local only is on it **overrides** the other switch, which is shown
disabled rather than silently ignored.

**Both default to the closed position.** A fresh install talks to nothing.

The switch is in **Settings → Remote control**, with the relay's address and the
way to the Devices panel, which has it too. A globe beside
the name at the top left says which mode this is: crossed out for local only,
green when connected to the relay, an amber warning when online but not
connected. Clicking it opens Devices and switches nothing. The bottom
of the sidebar says nothing about devices, except for the notice while another
one is using this computer.

Shells another device started here keep running when the switch goes on. They
are this machine's processes and they appear in this machine's own sidebar;
only the other device's access is cut. Killing them would destroy work to
achieve nothing, since the attacker-facing property is the severed link.

Sessions on *other* machines are unaffected: they keep running there, which is
the whole design. The tabs become unreachable, not lost.

## 6b. Looking at a file

Filenames in terminal output open with Ctrl+click, in the panel on the right,
beside the shell they came from. The shell is already the file browser for a
session on another machine — you ran `ls`, the names are on screen — and there
is no explorer for a remote folder to open them in.

Which names light up cannot be decided by pattern alone, so each candidate is
confirmed with the machine that owns the session (`stat`) before it becomes a
link. A name that is not a file simply never lights up.

**A file view is a look, not a copy.** The host downscales to 1200px and sends
that: a 1.5 MB photo becomes a 276 KiB preview, delivered in 89 ms through the
relay, where the original would have taken seconds and eaten the rate limit.
The footer always says `Preview 1200px of 3000×2000 · 1.5 MB original`, because
judging a photo by a downscale without being told would be a small lie.

Encoding tries JPEG and PNG and keeps whichever is smaller — photographs win on
one, screenshots and line art on the other — then shrinks further until it fits
one protocol frame. Chromium decodes the formats, so nothing is installed for
any of this.

### What it can show

| | how |
|---|---|
| images | downscaled by the host to 1200px |
| SVG | through `<img>`, which renders it without running scripts or fetching anything |
| text | **decided by content, not extension** — `Makefile`, `.bashrc` and a log called `.out` are all text and none of them say so in their name |
| anything else | a hex dump of the first 2 KB, because showing the bytes beats refusing to look |
| folders | a listing you can click through, so you do not have to go back and `cd` |

Not supported, and honestly: **PDF** would need a renderer (Chromium has one,
but reaching it means loading an untrusted document in a window), and **video**
would need streaming rather than one framed reply. Both are real work, not a
line of code.

### It grants no new privilege

A device that may open a session here can already `cat` anything this account
can read. File preview is therefore behind the same `allowIncoming` switch and
widens nothing. Saying so matters, because a "file access" feature *sounds*
like it moves the boundary when it does not.

### The sandbox is the real boundary

A sandboxed session sees the group's folder as `/work` and nothing outside it.
That is enforced in `files.ts` rather than trusted to callers, because a
sandboxed session able to read the host filesystem would make the sandbox a lie.

Collapsing `..` is not sufficient. A **symlink inside the folder pointing out of
it** passed the lexical check and read an ssh key from outside the sandbox; the
boundary is now checked against fully resolved real paths, on both the path and
the sandbox root. Eleven escape attempts are tested, including that one.

## 6c. Pasting an image

A terminal can only receive bytes, so pasting an image means putting it where
the shell can open it and typing that path — which is what a CLI wants anyway.

Where it lands depends on the tab, and getting this wrong would hand you a path
your shell cannot open:

| tab | the image goes | the shell is told |
|---|---|---|
| local | `$TMPDIR/owlshell/` | that path |
| sandboxed | inside the group's folder, `.owlshell/` | `/work/.owlshell/...` |
| remote | uploaded to **that** machine | its path over there |

The remote case is the one worth stating: the clipboard is always on *this*
computer, so the bytes have to travel before a path on the other machine means
anything. The upload is chunked and paced — one 512 KiB chunk per 900 ms —
because the relay destroys a connection that exceeds its frame rate, and a
large paste sent flat out would drop the link mid-upload. 1.5 MB takes 2.7 s.

The path is shell-quoted, so a folder with a space or an apostrophe in it does
not produce a broken command.

### The clipboard is read in the renderer

Not in the main process. Electron 45 exposes the **async web Clipboard API**
there, with `write` expecting `ClipboardItem[]` and no image accessor at all —
`clipboard.readImage` is simply not a function. The renderer is ordinary
Chromium, where `navigator.clipboard.read()` is well defined and behaves the
same on Linux and Windows. Main never touches the clipboard; it receives bytes.

`clipboard-read` is granted only to OwlShell's own page, and every other
permission a page might request is refused.

## 7. Consent and visibility on the controlled machine

The controlled machine is the one at risk, so the controls live there.

- **Off by default.** Remote control is opt-in per device, not global.
- **Visible while active.** A persistent indicator in the sidebar whenever a
  remote session is attached, naming the controlling device. Never a silent
  session.
- **Instant revoke.** One click detaches all remote sessions and drops the
  transport.
- **Optional prompt.** "Ask before allowing" per paired device, for machines
  that should never be driven unattended.
- **Audit log.** Append-only, local: attach, detach, session open/close, with
  device and timestamp. Metadata only, never terminal content.

These are not ceremony. A terminal you can drive from elsewhere is a serious
capability on the machine that hosts it, and the person at that keyboard should
always be able to see and stop it.

---

## 8. Failure modes

| Situation | Behaviour |
|---|---|
| Relay down | Local tabs unaffected. Remote tabs show "reconnecting", exponential backoff with jitter. |
| Host offline | Remote tabs go dim, keep their scrollback, reattach by `seq` when it returns. |
| Client offline | Host keeps PTYs running. No change on the host's screen. |
| Unknown static key offered | Refused. No prompt, no "trust once" — an unenrolled key is a misconfiguration or an attack, and both end the same way. |
| Revoked device dials in | Relay routes it; handshake fails; nothing else happens. |
| Clock skew | Nothing depends on wall-clock time. Nonces are random, not timestamps. |

---

## 9. Open questions

*Accounts are settled: there are none. See
[README assumptions](README.md#assumptions).*

1. **Is settings sync wanted at all?** With no accounts it is device-to-device,
   not upload-to-cloud. For two machines, a push over the existing tunnel when
   both are online may be enough, and "sync" may not need to exist as a feature.
   See [roadmap](roadmap.md), Phase 4.
2. **Should a remote session be promotable to direct P2P** once both peers know
   each other's addresses? A real latency win for typing, and the only way to
   stop the VPS seeing connection metadata. The layer split makes it additive.
   Not v1.
3. **Mobile?** Attaching from a phone is a natural extension and is also where a
   relay-only transport is most valuable. Out of scope, but do not design it out.
