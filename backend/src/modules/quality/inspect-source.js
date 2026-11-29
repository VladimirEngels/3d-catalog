import { extname } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { readModelSource } from "../../../../converter/index.js";
import { inspectGeometry } from "../../../../converter/core/quality.js";

const MAX_TRIANGLES = 250_000;

try {
  const { inputPath, root, triangles } = workerData;
  const extension = extname(inputPath).toLowerCase();
  const source = await readModelSource(inputPath, root);
  const faceCount = source.geometries.reduce((sum, geo) => sum + geo.faces.length, 0);
  if (faceCount > MAX_TRIANGLES)
    throw new Error("Проверка доступна для моделей до 250 000 треугольников");
  if (extension === ".ply" && faceCount !== triangles)
    throw new Error("Для проверки PLY разбейте грани на треугольники или четырёхугольники");
  const highlights = { boundary: [], zeroArea: [] };
  const geometryWarnings = inspectGeometry(source.geometries, { checkUv: false, highlights });
  const missingUv = (source.losses ?? []).filter((warning) => warning.includes("UV"));
  parentPort.postMessage({ warnings: [...new Set([
    ...(source.defects ?? []), ...geometryWarnings, ...missingUv,
  ])], highlights });
} catch (error) {
  const message = error.code ? "Не удалось прочитать исходный файл или его ресурсы" : error.message;
  parentPort.postMessage({ message: String(message).slice(0, 500) });
}
