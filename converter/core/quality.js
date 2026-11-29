import { bakeSkin } from "./matrix.js";

export function summarizeGeometry(geometries) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let vertices = 0;
  let triangles = 0;
  for (const original of geometries) {
    const geometry = original.skin ? bakeSkin(original) : original;
    vertices += geometry.vertices.length;
    triangles += geometry.faces.length;
    for (const vertex of geometry.vertices) {
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis], vertex[axis]);
        max[axis] = Math.max(max[axis], vertex[axis]);
      }
    }
  }
  return {
    vertices,
    triangles,
    meshes: geometries.length,
    size: max.map((value, axis) => value - min[axis]),
    min,
    max,
    hasUv: geometries.some((geometry) => geometry.uvs?.length > 0),
    hasTextures: geometries.some((geometry) => Boolean(geometry.textureBuf)),
    hasSkeleton: geometries.some((geometry) => Boolean(geometry.skin)),
  };
}

export function faceNormal(a, b, c) {
  const [x, y, z] = b.map((value, i) => value - a[i]);
  const [u, v, w] = c.map((value, i) => value - a[i]);
  return [y * w - z * v, z * u - x * w, x * v - y * u];
}

export function inspectGeometry(geometries, { checkUv = true, highlights } = {}) {
  const vertices = new Map();
  const edges = new Map();
  let zeroArea = 0;
  let withoutUv = 0;
  let faceIndex = 0;
  // shortcut: cap the preview payload; display the total separately for large meshes.
  const locations = highlights ? [] : null;

  for (const original of geometries) {
    const geo = original.skin ? bakeSkin(original) : original;
    if (checkUv && !geo.uvs?.length) withoutUv += geo.faces.length;
    // Equal positions can have different indices at a seam between materials or UV islands.
    const welded = geo.vertices.map((vertex) => {
      const key = vertex.join(",");
      if (!vertices.has(key)) {
        vertices.set(key, vertices.size);
        locations?.push(vertex);
      }
      return vertices.get(key);
    });
    for (const face of geo.faces) {
      faceIndex++;
      const [a, b, c] = face.map((index) => geo.vertices[index - 1]);
      if (faceNormal(a, b, c).every((value) => value === 0)) {
        zeroArea++;
        if (highlights && highlights.zeroArea.length + 18 <= 3000)
          highlights.zeroArea.push(...a, ...b, ...b, ...c, ...c, ...a);
        continue;
      }
      const corners = face.map((index) => welded[index - 1]);
      for (let i = 0; i < 3; i++) {
        const from = corners[i];
        const to = corners[(i + 1) % 3];
        const forward = from < to;
        const key = forward ? `${from}:${to}` : `${to}:${from}`;
        const edge = edges.get(key);
        if (edge) {
          edge.count++;
          edge.direction += forward ? 1 : -1;
          edge.lastFace = faceIndex;
        } else {
          edges.set(key, {
            count: 1, direction: forward ? 1 : -1, firstFace: faceIndex, lastFace: faceIndex,
          });
        }
      }
    }
  }
  let boundary = 0;
  let nonManifold = 0;
  const inconsistent = new Set();
  for (const [key, edge] of edges) {
    if (edge.count === 1) {
      boundary++;
      if (highlights && locations && highlights.boundary.length < 3000) {
        const [a, b] = key.split(":").map(Number);
        highlights.boundary.push(...locations[a], ...locations[b]);
      }
    }
    if (edge.count > 2) nonManifold++;
    if (edge.count === 2 && edge.direction !== 0) {
      inconsistent.add(edge.firstFace);
      inconsistent.add(edge.lastFace);
    }
  }
  const defects = [];
  if (zeroArea) defects.push(`Треугольники нулевой площади: ${zeroArea}`);
  if (boundary) defects.push(`Открытые рёбра: ${boundary}. Возможны дыры или намеренно открытая поверхность`);
  if (inconsistent.size) defects.push(`Грани с несогласованным направлением: ${inconsistent.size}. Возможны перевёрнутые грани`);
  if (nonManifold) defects.push(`Рёбра с более чем двумя гранями: ${nonManifold}`);
  if (withoutUv) defects.push(`Треугольники без UV-координат: ${withoutUv}`);
  return defects;
}

export function compareGeometry(before, after, losses, sourceDefects = []) {
  const defects = [...sourceDefects];
  if (before.triangles !== after.triangles) defects.push("Изменилось количество треугольников");
  const tolerance = Math.max(1, ...before.size) * 0.00001;
  if (
    before.min.some((value, axis) => Math.abs(value - after.min[axis]) > tolerance) ||
    before.max.some((value, axis) => Math.abs(value - after.max[axis]) > tolerance)
  ) {
    defects.push("Изменились границы геометрии в системе координат модели");
  }
  for (const [key, message] of [
    ["hasUv", "В результате отсутствуют UV-координаты"],
    ["hasTextures", "В результате отсутствует базовая текстура"],
    ["hasSkeleton", "В результате отсутствует скелет"],
  ]) {
    if (before[key] && !after[key] && !losses.includes(message)) losses = [...losses, message];
  }
  return { before, after, losses, defects, needsReview: losses.length > 0 || defects.length > 0 };
}
