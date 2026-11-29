import { writeFile } from "node:fs/promises";
import { faceNormal } from "./quality.js";

const MAX_BYTES = 500 * 1024 * 1024;
const STL_HEADER = 84;
const STL_FACE = 50;
const PLY_FACE = 13;

export async function writeMesh(geometries, format, path) {
  const triangles = geometries.reduce((sum, geo) => sum + geo.faces.length, 0);
  const vertices = geometries.reduce((sum, geo) => sum + geo.vertices.length, 0);
  const header = format === "PLY"
    ? Buffer.from(
        `ply\nformat binary_little_endian 1.0\nelement vertex ${vertices}\n` +
        "property float x\nproperty float y\nproperty float z\n" +
        `element face ${triangles}\nproperty list uchar int vertex_indices\nend_header\n`,
      )
    : null;
  const bytes = header
    ? header.length + vertices * 12 + triangles * PLY_FACE
    : STL_HEADER + triangles * STL_FACE;
  if (bytes > MAX_BYTES) throw new Error("Результат преобразования больше 500 МБ");
  const buffer = Buffer.alloc(bytes);
  const writePoint = (point, offset) => {
    for (const [axis, value] of point.entries()) {
      if (!Number.isFinite(Math.fround(value))) throw new Error("Неверные координаты экспорта");
      buffer.writeFloatLE(value, offset + axis * 4);
    }
  };
  if (header) {
    header.copy(buffer);
    let vertexOffset = header.length;
    let faceOffset = vertexOffset + vertices * 12;
    let base = 0;
    for (const geo of geometries) {
      for (const vertex of geo.vertices) {
        writePoint(vertex, vertexOffset);
        vertexOffset += 12;
      }
      for (const face of geo.faces) {
        buffer[faceOffset] = 3;
        face.forEach((index, i) => buffer.writeInt32LE(base + index - 1, faceOffset + 1 + i * 4));
        faceOffset += PLY_FACE;
      }
      base += geo.vertices.length;
    }
  } else {
    buffer.writeUInt32LE(triangles, 80);
    let offset = STL_HEADER;
    for (const geo of geometries) {
      for (const face of geo.faces) {
        const [a, b, c] = face.map((index) => geo.vertices[index - 1].map(Math.fround));
        const normal = faceNormal(a, b, c);
        const length = Math.hypot(...normal);
        writePoint(length ? normal.map((value) => value / length) : normal, offset);
        writePoint(a, offset + 12);
        writePoint(b, offset + 24);
        writePoint(c, offset + 36);
        offset += STL_FACE;
      }
    }
  }
  await writeFile(path, buffer);
}

// Reads the binary triangle layouts produced above for the structural report.
export function summarizeWrittenMesh(data, format) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const unique = new Set();
  const invalid = () => new Error("Не удалось проверить геометрию записанного файла");
  const readPoint = (offset, deduplicate) => {
    const point = min.map((_, axis) => {
      const value = data.readFloatLE(offset + axis * 4);
      if (!Number.isFinite(value)) throw invalid();
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
      return value;
    });
    if (deduplicate) unique.add(point.join(","));
  };
  let vertices;
  let triangles;
  if (format === "PLY") {
    const header = data.toString("ascii", 0, 256);
    const counts = /\belement vertex (\d+)\n[\s\S]*?\belement face (\d+)\n/.exec(header);
    const end = header.indexOf("end_header\n");
    if (!counts || end < 0) throw invalid();
    vertices = Number(counts[1]);
    triangles = Number(counts[2]);
    const start = end + "end_header\n".length;
    const faces = start + vertices * 12;
    if (data.length !== faces + triangles * PLY_FACE) throw invalid();
    for (let offset = start; offset < faces; offset += 12) readPoint(offset, false);
    for (let offset = faces; offset < data.length; offset += PLY_FACE) {
      if (data[offset] !== 3) throw invalid();
      for (let i = 0; i < 3; i++) {
        const index = data.readInt32LE(offset + 1 + i * 4);
        if (index < 0 || index >= vertices) throw invalid();
      }
    }
  } else {
    if (data.length < STL_HEADER) throw invalid();
    triangles = data.readUInt32LE(80);
    if (data.length !== STL_HEADER + triangles * STL_FACE) throw invalid();
    for (let offset = STL_HEADER; offset < data.length; offset += STL_FACE) {
      for (let i = 1; i <= 3; i++) readPoint(offset + i * 12, true);
    }
    vertices = unique.size;
  }
  if (!vertices || !triangles) throw invalid();
  return {
    vertices, triangles, meshes: 1, min, max,
    size: max.map((value, axis) => value - min[axis]),
    hasUv: false, hasTextures: false, hasSkeleton: false,
  };
}
