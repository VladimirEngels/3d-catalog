import { readdir, readFile } from "node:fs/promises";
import { transaction } from "./db";

const directory = new URL("../migrations/", import.meta.url);
const sqlFiles = async (path: URL) => (await readdir(path))
  .filter((name) => /^\d{3,}-[a-z0-9-]+\.sql$/.test(name)).sort();

export async function migrate(): Promise<void> {
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(300305, 2)");
    const initial = "001-initial.sql";
    const baseline = await readFile(new URL(initial, directory), "utf8");
    const { rows } = await client.query<{ name: string }>(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema()",
    );
    const tables = new Set(rows.map(({ name }) => name));
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const applied = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    const names = new Set(applied.rows.map(({ name }) => name));
    if (!names.has(initial) && tables.size) {
      const optional = new Set(["schema_migrations", "user_avatars", "system_audit"]);
      const required = [...baseline.matchAll(/^CREATE TABLE(?: IF NOT EXISTS)? (\w+) \(/gm)].map((match) => match[1]);
      if (required.some((name) => !optional.has(name) && !tables.has(name))) {
        throw new Error("Существующая база не соответствует исходной схеме каталога");
      }
      const legacy = new URL("legacy/", directory);
      for (const name of await sqlFiles(legacy)) {
        const sql = await readFile(new URL(name, legacy), "utf8");
        await client.query(sql);
      }
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [initial]);
      names.add(initial);
    }
    for (const name of await sqlFiles(directory)) {
      if (names.has(name)) continue;
      await client.query(await readFile(new URL(name, directory), "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
    }
  });
}
