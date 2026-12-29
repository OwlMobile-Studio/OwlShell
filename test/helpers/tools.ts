// The programs that come with a database server, out of its own image, so that no
// test depends on what is installed here. Each is a script that runs it in there,
// with the folders it needs at the same place.
import fs from "node:fs";
import path from "node:path";

export function tools(image: string, names: string[], at: string, rooms: string[]): string {
  const dir = path.join(at, `tools-${image.replace(/[^\w.]+/g, "_").slice(0, 30)}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(dir, n), `#!/bin/sh
exec docker run --rm -i --network none --entrypoint ${n} -u ${process.getuid!()}:${process.getgid!()} -e PGPASSFILE -e PGPORT -e MYSQL_TEST_LOGIN_FILE -e LC_ALL ${rooms.map(r => `-v '${r}:${r}'`).join(" ")} ${image} "$@"
`, { mode: 0o755 });
  return dir;
}
