// Stand-ins for the parts of Electron that more than one test needs.
import type { Notifier } from "../../app/notify.ts";
import type { Secrets } from "../../app/secrets.ts";

// All of Electron's Notification that is used.
export type Notification = NonNullable<ConstructorParameters<typeof Notifier>[0]["Notification"]>;

// A keyring that only spells out in hex what it is given, so that a test can see
// it was used. `broken` is one that stays shut.
type Keyring = Secrets["safe"];
type Backend = ReturnType<Keyring["getSelectedStorageBackend"]>;
export const keyring = (backend: Backend = "gnome_libsecret", mark = "v11"): Keyring & { broken: boolean } => ({
  broken: false,
  getSelectedStorageBackend: () => backend,
  async encryptStringAsync(s) {
    if (this.broken) throw new Error("no");
    return Buffer.from(mark + Buffer.from(s).toString("hex"));
  },
  async decryptStringAsync(b) {
    if (this.broken) throw new Error("no");
    return { result: Buffer.from(b.toString().slice(3), "hex").toString(), shouldReEncrypt: false };
  },
});
