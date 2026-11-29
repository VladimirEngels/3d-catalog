import { prepareGeometries } from "../core/geometry.js";

export async function readMesh(data, extension) {
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  let geometry;
  if (extension === ".stl") {
    const binary = data.length >= 84 && data.length === 84 + data.readUInt32LE(80) * 50;
    if (!binary && !/^\s*solid\b/.test(data.toString("ascii", 0, 256)))
      throw new Error("Неверный заголовок STL");
    const { STLLoader } = await import("../../frontend/node_modules/three/examples/jsm/loaders/STLLoader.js");
    geometry = new STLLoader().parse(buffer);
  } else {
    const end = data.indexOf("end_header");
    const header = end >= 0 && end < 65_536 ? data.toString("ascii", 0, end) : "";
    if (!/^ply\r?\n/.test(header) || !/^element face [1-9]\d*\s*$/m.test(header))
      throw new Error("В файле PLY нет граней или неверный заголовок");
    const { PLYLoader } = await import("../../frontend/node_modules/three/examples/jsm/loaders/PLYLoader.js");
    geometry = new PLYLoader().parse(buffer);
  }
  const { position, uv, color, normal } = geometry.attributes;
  const count = geometry.index?.count ?? position?.count ?? 0;
  if (!position || !count || count % 3 !== 0)
    throw new Error("В файле нет треугольной сетки");
  const vertices = Array.from({ length: position.count }, (_, i) => [
    position.getX(i), position.getY(i), position.getZ(i),
  ]);
  const faces = [];
  for (let i = 0; i < count; i += 3) {
    faces.push([i, i + 1, i + 2].map((j) => geometry.index ? geometry.index.getX(j) + 1 : j + 1));
  }
  const normals = normal && vertices.map((_, i) => [normal.getX(i), normal.getY(i), normal.getZ(i)]);
  const mesh = {
    vertices,
    faces,
    ...(uv && { uvs: vertices.map((_, i) => [uv.getX(i), 1 - uv.getY(i)]) }),
    ...(color && { colors: vertices.map((_, i) => [color.getX(i), color.getY(i), color.getZ(i), 1]) }),
    ...(normals && normals.every((point) => point.some((value) => value !== 0)) && { normals }),
  };
  return { geometries: prepareGeometries([mesh]), losses: [] };
}
