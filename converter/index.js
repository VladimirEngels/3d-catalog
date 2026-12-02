import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { readObj } from "./readers/obj.js";
import { writeModel as writeObj } from "./writers/obj.js";
import { writeGlb } from "./writers/glb.js";
import { createResourceReader } from "./readers/files.js";
import { loadObjMaterials } from "./readers/mtl.js";
import { readGltf } from "./readers/gltf.js";
import { readMesh } from "./readers/mesh.js";
import { bakeSkin } from "./core/matrix.js";
import { summarizeGeometry, compareGeometry, inspectGeometry } from "./core/quality.js";
import { summarizeWrittenMesh, writeMesh } from "./core/mesh-export.js";
import { TEXTURE_FIELDS } from "./core/geometry.js";

export { readObj, writeObj, writeGlb };

export async function readModelSource(inputPath, resourceRoot = dirname(inputPath)) {
  const extension = extname(inputPath).toLowerCase();
  if (![".obj", ".gltf", ".glb", ".stl", ".ply"].includes(extension))
    throw new Error("Формат не поддерживается");
  const maxBytes = 100 * 1024 * 1024;
  if ((await stat(inputPath)).size > maxBytes) throw new Error("Файл больше 100 МБ");
  const data = await readFile(inputPath);
  if (data.length > maxBytes) throw new Error("Файл больше 100 МБ");
  if (extension === ".stl" || extension === ".ply") return readMesh(data, extension);
  let source =
    extension !== ".obj"
      ? await readGltf(
          data,
          await createResourceReader(inputPath, maxBytes - data.length, resourceRoot),
          extension === ".glb",
        )
      : readObj(data);
  if (
    extension === ".obj" &&
    (source.materialLibraries.length || source.geometries.some((geo) => geo.materialName))
  ) {
    source = await loadObjMaterials(
      source,
      await createResourceReader(inputPath, maxBytes - data.length, resourceRoot),
    );
  }
  return source;
}

export async function convertFile(
  inputPath,
  targetFormat,
  outputDirectory,
  resourceRoot = dirname(inputPath),
  processTextures,
) {
  const format = typeof targetFormat === "string" ? targetFormat.toUpperCase() : "";
  const meshOnly = format === "STL" || format === "PLY";
  if (![".obj", ".glb", ".stl", ".ply"].includes(extname(inputPath).toLowerCase()))
    throw new Error("Исходная модель должна быть в формате OBJ, GLB, STL или PLY");
  if (format !== "OBJ" && format !== "GLB" && !meshOnly)
    throw new Error("Выберите целевой формат OBJ, GLB, STL или PLY");
  const source = await readModelSource(inputPath, resourceRoot);
  const { losses } = source;
  const before = summarizeGeometry(source.geometries);
  const checkUv = ![".stl", ".ply"].includes(extname(inputPath).toLowerCase());
  const sourceDefects = [...(source.defects ?? []), ...inspectGeometry(source.geometries, { checkUv })];
  let { geometries } = source;
  if (meshOnly) {
    if (geometries.some((geo) => TEXTURE_FIELDS.some((field) => geo[field])))
      losses.push(`Текстуры не переносятся при экспорте в ${format}`);
    if (geometries.some((geo) => geo.materialName || geo.color || geo.colors || geo.pbr))
      losses.push(`Материалы и цвета не переносятся при экспорте в ${format}`);
    if (geometries.some((geo) => geo.uvs?.length))
      losses.push(`UV-координаты не переносятся при экспорте в ${format}`);
    if (geometries.some((geo) => geo.normals || geo.tangents))
      losses.push(`Исходные нормали и касательные не переносятся при экспорте в ${format}`);
  }
  if (processTextures && !meshOnly) geometries = await processTextures(geometries);
  if (format !== "GLB") {
    if (geometries.some((geo) => geo.pbr?.emissiveStrength !== undefined))
      losses.push(`Интенсивность свечения материалов не переносится при экспорте в ${format}`);
    if (geometries.some((geo) => geo.skin))
      losses.push("Скелет не сохраняется; в результат записана статическая поза");
    if (
      !meshOnly &&
      geometries.some(
        (geo) =>
          geo.pbr ||
          geo.normalMapBuf ||
          geo.metallicRoughnessBuf ||
          geo.emissiveBuf ||
          geo.occlusionBuf,
      )
    )
      losses.push(
        "Расширенные свойства PBR и дополнительные карты не переносятся в целевой формат",
      );
    if (!meshOnly && geometries.some((geo) => geo.colors))
      losses.push("Цвета отдельных вершин не переносятся в целевой формат");
    if (!meshOnly && geometries.some((geo) => geo.tangents))
      losses.push("Касательные не переносятся в целевой формат");
    geometries = geometries.map((geo) => {
      const result = geo.skin ? bakeSkin(geo) : geo;
      return result.pbr?.alphaMode === "OPAQUE" ? { ...result, transparency: 0 } : result;
    });
  }
  await mkdir(dirname(outputDirectory), { recursive: true });
  await mkdir(outputDirectory);
  if (meshOnly) {
    const path = join(outputDirectory, `model.${format.toLowerCase()}`);
    await writeMesh(geometries, format, path);
    const after = summarizeWrittenMesh(await readFile(path), format);
    const quality = compareGeometry(before, after, [...new Set(losses)], sourceDefects);
    return { format, path, losses: quality.losses, quality };
  }
  const result =
    format === "OBJ"
      ? await writeObj(geometries, outputDirectory)
      : await writeGlb(geometries, join(outputDirectory, "model.glb"));
  const path = result.objPath ?? result.path;
  const written = await readFile(path);
  let restored;
  if (format === "GLB") {
    restored = await readGltf(written, await createResourceReader(path, 0, outputDirectory), true);
  } else {
    restored = await loadObjMaterials(
      readObj(written),
      await createResourceReader(path, 500 * 1024 * 1024, outputDirectory),
    );
  }
  const quality = compareGeometry(
    before,
    summarizeGeometry(restored.geometries),
    [...new Set(losses)],
    [...new Set([...sourceDefects, ...(restored.defects ?? [])])],
  );
  return { format, path, losses: quality.losses, quality };
}
