// The servers that the live tests run against, each to the last digit. A tag can
// be built again under the same name, so its digest is what counts.
//
// `newest` is the newest version that is kept up for years, and `older` is one
// that many still have. To take a newer one: change it here, run both
// (npm run test:db and npm run test:db:older), and commit what had to be fixed
// with it. npm run db:versions says when there is one.
import type { SqlProduct } from "../../app/types/ipc.ts";

export const SETS: Record<"newest" | "older", Record<SqlProduct, string>> = {
  newest: {
    PostgreSQL: "postgres:19.0-alpine@sha256:6b82e2d3451fb17269ec8993e3aaad8e02f8d729c8c207a0a3cb83a3e938b6b8",
    MariaDB: "mariadb:12.3.4@sha256:b34e1f2b9d369e43e98f3345357ad009bbbe05ccba97c83f1ee616b6f614d021",
    MySQL: "mysql:9.7.4@sha256:5f4a2cb7e07ec00c119d129fea05b4f6013017ff1967eec9754c33dbb076be96",
  },
  older: {
    PostgreSQL: "postgres:16.16-alpine@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93",
    MariaDB: "mariadb:11.4.14@sha256:a106fece95d9c406df814614fb6c7922df0687a04b38810c794223e12758eca0",
    MySQL: "mysql:8.4.13@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea",
  },
};
const set = process.env.OWL_DB_SET || "newest";
if (set !== "newest" && set !== "older") throw new Error(`OWL_DB_SET is newest or older, and not ${set}.`);
export const IMAGES = SETS[set];

// MongoDB, which none of the suites for SQL run against. 7.0 is the older one.
export const MONGOS: Record<keyof typeof SETS, string> = {
  newest: "mongo:9.0.9@sha256:798193aa1672bb8afd04afd2d1cca5db88e9f2f4a269215e984fbb9ecebcdee5",
  older: "mongo:7.0.50@sha256:2e7d41a1f44c2298ee549ab9be485f1e09fc80864b39d55b2a738d7bd8651208",
};
export const MONGO = MONGOS[set];
