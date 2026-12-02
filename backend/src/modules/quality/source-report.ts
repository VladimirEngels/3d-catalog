import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { Worker } from "node:worker_threads";
import { db } from "../../db";
import { AppError } from "../../errors";
import { absolutePath } from "../../storage";
import { uploadTempFolder } from "../upload/temporary-files";
import { copyVersionPackage, listPackageFiles } from "../upload/version-package";

type SourceCheck = { warnings: string[]; highlights: { boundary: number[]; zeroArea: number[] } };
type Check = SourceCheck | { message: string };
const maxTriangles = 400_000;
const limitMessage = `Проверка доступна для моделей до ${maxTriangles.toLocaleString("ru-RU")} треугольников`;
const pending = new Map<number, Promise<Check>>();
let lastCheck: Promise<unknown> = Promise.resolve();

function inspect(inputPath: string, root: string, triangles: number): Promise<Check> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./inspect-source.js", import.meta.url), {
      workerData: { inputPath, root, triangles, maxTriangles, limitMessage },
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const timeout = setTimeout(() => {
      reject(new AppError(503, "Превышено время проверки исходного файла"));
      void worker.terminate();
    }, 30_000);
    worker.once("message", resolve);
    worker.once("error", () => reject(new AppError(503, "Не удалось выполнить проверку")));
    worker.once("exit", () => {
      clearTimeout(timeout);
      reject(new AppError(503, "Проверка прервалась"));
    });
  });
}

async function checkVersion(versionId: number, triangles: number): Promise<Check> {
  if (triangles > maxTriangles) return { message: limitMessage };
  const files = await listPackageFiles(versionId);
  if (!files.length) throw new AppError(404, "Исходный файл не найден");
  const cache = absolutePath(posix.join(posix.dirname(files[0].storage_path), "source-quality-v2.json"));
  const points = (value: unknown) =>
    Array.isArray(value) && value.length <= 3000 && value.length % 6 === 0 && value.every(Number.isFinite);
  try {
    const saved = JSON.parse(await readFile(cache, "utf8")) as SourceCheck | null;
    if (Array.isArray(saved?.warnings) && saved.warnings.every((warning) => typeof warning === "string")
      && points(saved.highlights?.boundary) && points(saved.highlights?.zeroArea))
      return saved;
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const existing = pending.get(versionId);
  if (existing) return existing;
  if (pending.size >= 4) throw new AppError(503, "Проверка занята. Попробуйте ещё раз");
  const task = lastCheck.then(async () => {
    const temporary = await mkdtemp(join(uploadTempFolder, "source-check-"));
    try {
      const root = join(temporary, "input");
      const result = await inspect(await copyVersionPackage(root, versionId, files), root, triangles);
      if ("warnings" in result) {
        const draft = cache + "." + randomUUID();
        try {
          await writeFile(draft, JSON.stringify(result));
          await rename(draft, cache);
        } finally {
          await rm(draft, { force: true });
        }
      }
      return result;
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }).finally(() => pending.delete(versionId));
  pending.set(versionId, task);
  lastCheck = task.catch(() => {});
  return task;
}

export async function getSourceReport(teamId: number, modelId: number, versionNumber: number) {
  const { rows: [version] } = await db.query<{ id: number; triangles_count: number }>(
    `SELECT v.id, v.triangles_count FROM model_versions v JOIN models m ON m.id = v.model_id
     WHERE m.team_id = $1 AND m.id = $2 AND v.version_number = $3`,
    [teamId, modelId, versionNumber],
  );
  if (!version) throw new AppError(404, "Версия модели не найдена");
  return checkVersion(version.id, version.triangles_count);
}
