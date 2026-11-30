import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { randomUUID } from "node:crypto";
import { db } from "./db";
import { absolutePath } from "./storage";
import { inferOrientation } from "./modules/upload/orientation";
import { copyVersionPackage, listPackageFiles } from "./modules/upload/version-package";
import { defaultOrientation, presentationView } from "../../frontend/src/shared/model-orientation";
// @ts-expect-error The existing headless renderer is JavaScript.
import { renderModelThumbnail } from "./modules/quality/render.js";

try {
  const refreshExporters = process.argv.includes("--refresh-exporters");
  const { rows } = await db.query<{ id: number; front_z: number; orientation: string | null; preview_path: string | null; format: string; storage_path: string; size: number[] }>(`
    SELECT v.id, v.front_z, v.orientation, v.preview_path, f.format, f.storage_path, ARRAY[v.size_x,v.size_y,v.size_z] AS size
    FROM model_versions v JOIN LATERAL (
      SELECT format, storage_path FROM files WHERE version_id=v.id ORDER BY id LIMIT 1
    ) f ON true WHERE v.orientation IS NULL OR
      ($1 AND v.orientation = $2 AND v.front_z = 1 AND f.format IN ('GLTF','GLB')) ORDER BY v.id`,
    [refreshExporters, defaultOrientation]);
  let regenerated = 0;
  let failed = 0;
  for (const row of rows) {
    let replacement: string | undefined;
    try {
      const orientation = row.front_z === -1 ? defaultOrientation :
        inferOrientation(row.format, await readFile(absolutePath(row.storage_path)), row.size);
      if (orientation === row.orientation) continue;
      if (row.preview_path && orientation !== (row.orientation ?? defaultOrientation)) {
        const work = await mkdtemp(join(tmpdir(), "catalog-orientation-"));
        try {
          const input = join(work, "input");
          const model = await copyVersionPackage(input, row.id, await listPackageFiles(row.id));
          const png = await renderModelThumbnail(model, input, presentationView(orientation, row.front_z));
          replacement = posix.join(posix.dirname(row.storage_path), `preview-oriented-${randomUUID()}.png`);
          await writeFile(absolutePath(replacement), png, { flag: "wx" });
        } finally {
          await rm(work, { recursive: true, force: true });
        }
      }
      const result = await db.query(`UPDATE model_versions SET orientation=$1, preview_path=COALESCE($2,preview_path)
        WHERE id=$3 AND orientation IS NOT DISTINCT FROM $6 AND front_z=$4 AND preview_path IS NOT DISTINCT FROM $5`,
        [orientation, replacement ?? null, row.id, row.front_z, row.preview_path, row.orientation]);
      if (!result.rowCount) {
        if (replacement) await rm(absolutePath(replacement), { force: true });
        failed++;
        continue;
      }
      if (replacement) regenerated++;
    } catch (error) {
      failed++;
      console.error(`Версия ${row.id}: ${String(error)}`);
    }
  }
  console.log(`Версий проверено: ${rows.length}. Превью обновлено: ${regenerated}. Требуют повтора: ${failed}.`);
  if (failed) process.exitCode = 1;
} finally {
  await db.end();
}
