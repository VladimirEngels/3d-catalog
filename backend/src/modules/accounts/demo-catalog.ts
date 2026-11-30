import { fileURLToPath } from "node:url";
import { transaction } from "../../db";
import { log } from "../../logger";
import { addModel } from "../upload/service";
import type { UserRow } from "./repository";
import { createTeam, deleteTeam } from "./team-service";

const examples = [
  { file: "octahedron.obj", name: "Октаэдр", description: "Пример модели в формате OBJ." },
  { file: "pyramid.stl", name: "Пирамида", description: "Пример модели в формате STL." },
];

export async function provisionDemoCatalog(user: UserRow): Promise<void> {
  if (process.env.DEMO_CATALOG !== "1" || user.id !== 1) return;
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(300305, 3)");
    const { rows } = await client.query("SELECT 1 FROM teams LIMIT 1");
    if (rows.length) return;
    const teamId = await createTeam(user, "Демонстрационный каталог");
    try {
      for (const example of examples) {
        await addModel(user, teamId, {
          name: example.name, description: example.description, tags: "", collectionId: null,
          file: { originalName: example.file, path: fileURLToPath(new URL(`../../../demo-models/${example.file}`, import.meta.url)) },
        });
      }
    } catch (error) {
      await deleteTeam(user, teamId);
      throw error;
    }
  }).catch((error: unknown) => log("ERROR", "Не удалось заполнить демонстрационный каталог: " + String(error)));
}
