# App lock (master PIN)

Ask for a PIN before OwlShell can be used. Can be turned on or off.

**Status: built.** Off by default. The code is `app/lock.ts`.

In code and settings this is `lock`, never `pin`: there, a pin is already the
fingerprint of a paired device. See [remote-control.md](remote-control.md).

---

## 1. What it does

- **Settings → Security → Master PIN**, on or off.
- **Turning it on** asks for a new PIN twice, of either kind: **digits only**, 6 to
  12 of them, or **any characters**, 6 to 128, spaces and accents included. The
  second kind is far harder to guess.
- **Turning it off, or changing it,** asks for the current one first.
- **When it asks:** every time OwlShell starts, on **Lock now** (a button by
  Settings, and Ctrl+Shift+L), and after a time without use if chosen: never, 5, 15 or 60 minutes.
  Never is the default. Use is any key, click or movement in OwlShell's windows;
  time spent suspended counts as without.
- **While locked, programs keep running.** Only the window is covered. A build
  must not die because its owner went for coffee.
- **Each device has its own.** The PIN is never synced, nor is whether it is on.

## 2. What it protects, and what it does not

| Situation | Protected? |
|---|---|
| Someone sits down at your unlocked PC and opens OwlShell | Yes |
| Someone uses a saved SSH or database password from OwlShell | Yes |
| Someone copies OwlShell's files to another machine | Yes, mainly by the system's keyring |
| Someone opens another terminal on your unlocked PC | **No.** They are you, as far as the system knows |
| A malicious program running under your account | **No** |

It is a second door inside the house, not the front one. Locking the desktop is
still what protects the computer, and Settings should say so in one line.

## 3. How it works

- **The PIN is never stored.** Node's own `scrypt` turns it, with a random salt,
  into a key. No crypto dependency.
- **That key only wraps another, random one,** in `lock.json`, mode `0600`.
  Changing the PIN rewrites that file and no password.
- **With the lock on, the random key also encrypts the
  [saved SSH passwords](ssh.md#3-passwords-and-keys-stay-on-this-device)**
  (AES-256-GCM), inside the keyring's encryption and not in place of it. A PIN is
  short enough to guess by trying them all, so alone it would protect little.
  Without a keyring passwords are still not saved, PIN or not.
- **Turning it on or off re-encrypts them.** The new file is written in full
  before it replaces the old one. The lock is written before the passwords go
  behind it and removed after they are out, so a crash in between loses nothing:
  any left outside are taken in on the next unlock.
- **If the keyring will not open, the lock cannot be turned off,** since the
  passwords could not be saved without it.
- **The key is dropped from memory on locking**, and nothing is decrypted before
  the PIN is entered.
- **The main process does the locking.** While locked it refuses everything the
  renderer asks for except unlocking. A cover drawn over the window would only
  look like a lock. One guard stands in front of every request, so one added
  later is refused without anyone remembering to. What a terminal answers to its
  program is refused as well, so a program that asks its terminal something waits.
- **The menu goes too,** since it has the developer tools in it, and diff windows
  are hidden until it is unlocked.
- **On start, no shell is opened until it is unlocked.**
- **Wrong PINs cost time:** after 5, a wait of 30 seconds that doubles up to 15
  minutes. The count survives a restart, and is written before the PIN is
  checked. Nothing is ever erased for guessing.
- **A damaged `lock.json` stays locked.** Only Reset is left.

### Around the lock

- Closing the app while locked is allowed and still asks first, but does not
  name what is running.
- Notifications say only "Task complete!" while locked. The window title never
  has a tab's name in it.
- A paired device already allowed to control this one still can. That is a
  separate permission with its own switch, and locking the screen in front of
  you should not cut off the one you walked to.

## 4. Forgetting the PIN

There is no recovery and no back door. **Reset** on the lock screen turns the
lock off and **deletes the saved SSH and database passwords, and the SQL of query tabs**, after saying so and asking.

It also **ends every program running here**. Otherwise anyone could press Reset
and be looking at whatever was open behind the lock, a server included. Sessions
on a paired device are not ended and come back as tabs.

Groups, settings, the server list and private keys are kept, since none of them
is a secret the PIN was guarding. The passwords are typed once more.

## 5. Build order

1. The setting, the lock screen, Lock now, wrong-PIN waits and Reset.
2. Locking after a time without use.
3. Encrypting saved SSH passwords with it, together with that feature.

All three are built, and all of this was checked in the real app on Linux or in
`test/lock.test.ts`. Still to check: Windows, and a real keyring.

**Done when:**

- It can be turned on, changed and turned off, each needing the current PIN.
- While locked, a request sent straight to the main process is refused.
- A program started before locking is still running after unlocking.
- Restarting does not clear the wait after wrong PINs.
- Reset deletes saved passwords, the SQL of query tabs, and no other file but the lock's own.
- The PIN appears in no file, log, argument or environment.

## 6. Still open

- Should a paired device be blocked while locked, as an option?
- Is unlocking with a fingerprint reader worth adding later?
