# Third-party notices

OwlShell itself is MIT, see [LICENSE](LICENSE). What it is built on is not all
MIT, and a release carries other people's code. This file says whose, and under
what.

Nothing here restricts what you may do with OwlShell's own source. It matters
when you **distribute a build** — the `.deb` or the Windows zip.

## In a release

A release copies these as whole packages, so each one's own licence file travels
with it in `node_modules/<name>/`.

| | Licence |
|---|---|
| Electron, and the Chromium and Node.js in it | MIT, with Chromium's own notices in `LICENSES.chromium.html` |
| node-pty | MIT |
| ssh2, asn1, bcrypt-pbkdf, tweetnacl | MIT, MIT, BSD-3-Clause, Unlicense |
| pg and its packages (pg-pool, pg-protocol, pg-types, pgpass, postgres-*, pg-int8, split2, xtend) | MIT, ISC |
| pg-cursor | MIT |
| **mariadb** | **LGPL-2.1-or-later** — see below |
| mongodb, bson, mongodb-connection-string-url, denque, @mongodb-js/saslprep, sparse-bitfield, memory-pager, whatwg-url, tr46, webidl-conversions, punycode | Apache-2.0, MIT, BSD-2-Clause |
| node-sql-parser, big-integer | Apache-2.0, Unlicense |
| iconv-lite, safer-buffer, node-addon-api | MIT |
| lru-cache | BlueOak-1.0.0 |

### mariadb, and what LGPL asks

`mariadb`, the Node.js connector, is LGPL-2.1-or-later. OwlShell uses it as a
library and does not change it, which the LGPL allows from code under any
licence, OwlShell's MIT included. Two things follow for anyone shipping a build:

1. **Say that it is there and that it is LGPL**, and carry its licence text.
   A release already does: `node_modules/mariadb/LICENSE`.
2. **Leave it replaceable.** It ships as plain JavaScript files, so anyone can
   put another version of the connector in its place. Do not bundle, minify or
   pack it into an archive that takes that away.

Remove MariaDB and MySQL support and this section goes away with it.

## In the built page

Vite builds these into `app/renderer/dist/`, which keeps the code and not the
licence text — so the notice is here instead.

| | Licence |
|---|---|
| xterm.js, with its fit, search and webgl addons | MIT, © 2017-2019 The xterm.js authors; © 2014-2016 SourceLair Private Company; © 2012-2013 Christopher Jeffrey |
| Vue 3 | MIT, © 2018-present Yuxi (Evan) You |
| marked | MIT, © 2018+ MarkedJS; © 2011-2018 Christopher Jeffrey |
| highlight.js | BSD-3-Clause, © 2006 Ivan Sagalaev |

## Pictures and data in the source

| | Where | Licence |
|---|---|---|
| The PostgreSQL, MariaDB, MySQL and MongoDB logos | `app/renderer/src/shared/brands.ts` | Shapes from Simple Icons 16.41.0, CC0-1.0. The names and marks belong to their owners, and are used to point at the product, not to claim it |
| The emoji and the words that find them | `app/renderer/src/features/groups/emoji-data.js` | From unicode-emoji-json and emojilib, both MIT, © Mu-An Chiou |

The icons OwlShell draws itself, and the application icon in `packaging/icons/`,
are part of OwlShell and MIT with it.

## Not shipped

`tabsh/` is an earlier GTK4 terminal of the author's, kept as a reference, and
`spike/` is the first Electron spike. Both are MIT with the rest. Nothing in
either goes into a release.

Test certificates in `test/helpers/certs.ts` signed themselves, are trusted by
nothing, and exist so the tests can check that a bad certificate is refused.
Never use them for anything.
