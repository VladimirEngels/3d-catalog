import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { readModelSource } from "../../../../converter/index.js";
import { inspectGeometry } from "../../../../converter/core/quality.js";

const MAX_TRIANGLES = 250_000;

async function readMesh(path, extension) {
  const data = await readFile(path);
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  let geometry;
  if (extension === ".stl") {
    const binary = data.length >= 84 && data.length === 84 + data.readUInt32LE(80) * 50;
    if (!binary && !/^solid\b/.test(data.toString("ascii", 0, 6))) {
      throw new Error("Неверный заголовок STL");
    }
    const { STLLoader } = await import("../../../../frontend/node_modules/three/examples/jsm/loaders/STLLoader.js");
    geometry = new STLLoader().parse(buffer);
  } else {
    const { PLYLoader } = await import("../../../../frontend/node_modules/three/examples/jsm/loaders/PLYLoader.js");
    geometry = new PLYLoader().parse(buffer);
  }
  const { position, uv } = geometry.attributes;
  const count = geometry.index?.count ?? position?.count ?? 0;
  if (!count || count % 3 !== 0 || !position) throw new Error("В файле нет треугольной сетки");
  if (count / 3 > MAX_TRIANGLES || position.count > MAX_TRIANGLES * 3)
    throw new Error("Проверка доступна для моделей до 250 000 треугольников");
  const vertices = [];
  const faces = [];
  for (let i = 0; i < position.count; i++) {
    const point = [position.getX(i), position.getY(i), position.getZ(i)];
    if (!point.every(Number.isFinite)) throw new Error("Некорректные координаты вершин");
    vertices.push(point);
  }
  for (let i = 0; i < count; i += 3) {
    const face = [i, i + 1, i + 2].map((j) => geometry.index ? geometry.index.getX(j) + 1 : j + 1);
    if (face.some((index) => index < 1 || index > vertices.length))
      throw new Error("Грань ссылается на отсутствующую вершину");
    faces.push(face);
  }
  return { geometries: [{ vertices, faces, uvs: uv?.array }] };
}

try {
  const { inputPath, root } = workerData;
  const extension = extname(inputPath).toLowerCase();
  const source = [".stl", ".ply"].includes(extension)
    ? await readMesh(inputPath, extension)
    : await readModelSource(inputPath, root);
  if (source.geometries.reduce((sum, geo) => sum + geo.faces.length, 0) > MAX_TRIANGLES)
    throw new Error("Проверка доступна для моделей до 250 000 треугольников");
  const geometryWarnings = inspectGeometry(source.geometries, { checkUv: false });
  const missingUv = (source.losses ?? []).filter((warning) => warning.includes("UV"));
  parentPort.postMessage({ warnings: [...new Set([
    ...(source.defects ?? []), ...geometryWarnings, ...missingUv,
  ])] });
} catch (error) {
  const message = error.code ? "Не удалось прочитать исходный файл или его ресурсы" : error.message;
  parentPort.postMessage({ message: String(message).slice(0, 500) });
}
