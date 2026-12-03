import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/env";
import * as schema from "./schema";

function connect() {
  const url = env().DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, {
    max: 5,
    // Neon's pooled endpoint (PgBouncer, transaction mode) cannot keep
    // prepared statements across transactions.
    prepare: false,
    idle_timeout: 30,
    connect_timeout: 10,
  });
  return drizzle(client, { schema, casing: "snake_case" });
}

type DB = ReturnType<typeof connect>;
const globalForDb = globalThis as unknown as { openharnessDb?: DB };

/** One pool per server process (and one across dev hot reloads). */
export function db(): DB {
  globalForDb.openharnessDb ??= connect();
  return globalForDb.openharnessDb;
}
