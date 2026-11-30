import { axis, defaultOrientation, type Axis } from "../../../../frontend/src/shared/model-orientation";
// @ts-expect-error The render loaders come from the shared frontend Three.js installation.
import { OBJLoader } from "../../../../frontend/node_modules/three/examples/jsm/loaders/OBJLoader.js";
// @ts-expect-error The render loaders come from the shared frontend Three.js installation.
import { PLYLoader } from "../../../../frontend/node_modules/three/examples/jsm/loaders/PLYLoader.js";
// @ts-expect-error The render loaders come from the shared frontend Three.js installation.
import { STLLoader } from "../../../../frontend/node_modules/three/examples/jsm/loaders/STLLoader.js";

type Attribute = { count: number; getComponent(index: number, component: number): number; getX(index: number): number };
type MeshGeometry = { index: Attribute | null; attributes: { position: Attribute } };

export function inferOrientation(format: string, data: Buffer, size: number[], json?: any): string {
  const gltf = format === "GLTF" || format === "GLB";
  if (gltf && !json) {
    json = JSON.parse(format === "GLB" ? data.toString("utf8", 20, 20 + data.readUInt32LE(12)) : data.toString("utf8"));
  }
  const scene = json?.scenes?.[json.scene ?? 0];
  const metadata = scene?.extras?.orientation ?? json?.asset?.extras?.orientation;
  const header = gltf ? "" : data.toString("utf8", 0, Math.min(data.length, 65536));
  const comments = format === "PLY" ? header.split(/^end_header\s*$/m)[0] :
    format === "STL" ? header.slice(0, 80).split(/[\r\n\0]/, 1)[0] : header;
  const declared = (key: string): Axis | undefined => {
    const values = new Set([...comments.matchAll(new RegExp(`^(?:\\s*#\\s*|comment\\s+|solid\\s+)?(?:[^\\r\\n]*\\b)?${key}\\s*[:=]\\s*([+-]?[XYZ])(?=\\s|$)`, "gim"))].map(match => axis(match[1])));
    return values.size === 1 ? values.values().next().value : undefined;
  };
  const up = axis(metadata?.up) ?? declared("up_axis") ?? "+Y";
  const explicit = axis(metadata?.front) ?? declared("front_axis") ?? declared("forward_axis");
  if (explicit) return up[1] !== explicit[1] ? `${up}:${explicit}` : defaultOrientation;
  if (gltf) {
    if (up[1] === "Z") return `${up}:-Y`;
    return json?.asset?.generator === "Roblox Mesh Converter" ? `${up}:-Z` : `${up}:+Z`;
  }

  const flat = size.findIndex((value, i) => value <= Math.max(...size) * 1e-5 && size.every((extent, j) => i === j || extent > Math.max(...size) * 1e-3));
  if (flat >= 0 && "XYZ"[flat] !== up[1]) {
    const front = flatFront(format, data, flat);
    if (front) return `${up}:${front}`;
  }
  return up[1] === "Z" ? `${up}:-Y` : `${up}:+Z`;
}

function flatFront(format: string, data: Buffer, flat: number): Axis | undefined {
  const geometries: MeshGeometry[] = [];
  try {
    if (format === "OBJ") {
      new OBJLoader().parse(data.toString()).traverse((object: { isMesh?: boolean; geometry: MeshGeometry }) => {
        if (object.isMesh) geometries.push(object.geometry);
      });
    } else {
      const loader = format === "STL" ? new STLLoader() : new PLYLoader();
      const geometry: MeshGeometry = loader.parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      if (format === "PLY" && !geometry.index) return;
      geometries.push(geometry);
    }
  } catch {
    return;
  }
  let sign = 0;
  const a = (flat + 1) % 3;
  const b = (flat + 2) % 3;
  for (const { index, attributes: { position } } of geometries) {
    for (let i = 0; i + 2 < (index?.count ?? position.count); i += 3) {
      const p = index?.getX(i) ?? i;
      const q = index?.getX(i + 1) ?? i + 1;
      const r = index?.getX(i + 2) ?? i + 2;
      const delta = (point: number, component: number) => position.getComponent(point, component) - position.getComponent(p, component);
      const normal = Math.sign(delta(q, a) * delta(r, b) - delta(q, b) * delta(r, a));
      if (!normal) continue;
      if (sign && sign !== normal) return;
      sign = normal;
    }
  }
  if (sign) return axis((sign < 0 ? "-" : "+") + "XYZ"[flat]);
}
