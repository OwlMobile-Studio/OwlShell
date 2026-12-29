# OwlShell relay (server)

Runs on your VPS. Moves opaque frames between your devices so two machines
behind NAT can reach each other, since both dial **outbound**.

It is **untrusted by design**. It terminates the outer TLS and never the inner
one, so it sees ciphertext and routing metadata, never terminal content. See
[../docs/remote-control.md](../docs/remote-control.md) §2.

## Install

From your laptop:

```bash
scp -r server/ your-vps:/tmp/owlshell-server
ssh your-vps "sudo bash /tmp/owlshell-server/install.sh"
```

`install.sh` creates `/opt/owlshell-relay`, generates a self-signed P-256
certificate if there is not one, writes an empty allowlist, installs the
systemd unit and starts the service. It then prints the relay's pin.

It is **idempotent**: re-run it to update `relay.js`. It never overwrites your
certificate, your key or your allowlist — both are verified by test.

Then, on the VPS:

```bash
ufw allow 8443/tcp
$EDITOR /opt/owlshell-relay/allowlist.txt     # one device pin per line
systemctl reload owlshell-relay               # no connections dropped
```

To use a different port: `OWL_RELAY_PORT=9000 sudo -E bash install.sh`.

`SIGHUP` reloads the allowlist without dropping connections.

No database, no dependencies, no state but one map of `pin -> socket`.

## The allowlist is not the security boundary

A device on the allowlist can reach the relay and nothing more. Whether two
devices will actually talk is decided by **their own trust stores**, enforced by
the inner TLS session the relay cannot read.

This is tested: a device on the allowlist but absent from the peer's trust store
connects to the relay successfully and is then refused end to end.

## systemd

Installed by `install.sh` from [owlshell-relay.service](owlshell-relay.service),
with the node path and port substituted. The unit is confined: `DynamicUser`,
`ProtectSystem=strict`, a read-only install directory, no capabilities, a
syscall filter, and `MemoryMax=256M` so a hammered relay is throttled rather
than taking the box down. A compromise of the relay must not become a
compromise of the machine.

Devices reconnect with backoff, so restarting is safe.

## Limits

Max frame 64 KiB · 200 frames / 10 s per device · one connection per pin ·
90 s idle timeout. Connection metadata is logged; payloads never are.
