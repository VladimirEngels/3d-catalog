import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { unzip, type Unzipped } from "fflate";
import type { ModelView } from "../api";
import { presentationView } from "@shared/model-orientation";

function createDefaultMaterial(geometry: THREE.BufferGeometry): THREE.Material {
  return new THREE.MeshStandardMaterial({
    color: geometry.hasAttribute("color") ? 0xffffff : 0xb8c0cc,
    vertexColors: geometry.hasAttribute("color"),
    roughness: 0.7,
    metalness: 0.05,
  });
}

function hasUsableNormals(geometry: THREE.BufferGeometry): boolean {
  const normals = geometry.getAttribute("normal");
  if (!normals) {
    return false;
  }
  for (let i = 0; i < normals.count; i++) {
    if (normals.getX(i) !== 0 || normals.getY(i) !== 0 || normals.getZ(i) !== 0) {
      return true;
    }
  }
  return false;
}

function meshFromGeometry(geometry: THREE.BufferGeometry): THREE.Mesh {
  if (!hasUsableNormals(geometry)) {
    geometry.computeVertexNormals();
  }
  return new THREE.Mesh(geometry, createDefaultMaterial(geometry));
}

export interface LocalModelOptions {
  signal: AbortSignal;
  warn: (message: string) => void;
}

function createManager(view: ModelView, local?: LocalModelOptions): THREE.LoadingManager {
  const manager = new THREE.LoadingManager();
  const normalize = (name: string) => {
    try { name = decodeURIComponent(name); } catch {}
    return name.replace(/\\/g, "/").toLowerCase();
  };
  const lastPart = (name: string) => normalize(name).split("/").at(-1) ?? "";
  const urlByName = new Map<string, string>();
  const urlByPath = new Map<string, string>();
  const known = new Set([view.mainUrl, ...view.assets.map((asset) => asset.url)]);
  const main = view.assets.find((asset) => asset.url === view.mainUrl);
  const parent = normalize(main?.name ?? "").split("/").slice(0, -1).join("/");
  const relative = (name: string) => new URL(name, "https://preview.invalid/").pathname.slice(1);
  for (const asset of view.assets) {
    urlByName.set(lastPart(asset.name), asset.url);
    if (local) urlByPath.set(relative(normalize(asset.name)), asset.url);
  }
  if (local) manager.onError = () => local.warn("Не удалось отобразить часть ресурсов модели");

  manager.setURLModifier((url) => {
    if (known.has(url) || url.startsWith("data:")) return url;
    if (local) {
      const prefix = `blob:${location.origin}/`;
      if (url.startsWith(prefix)) {
        const name = url.slice(prefix.length);
        if (/^[\da-f-]{36}$/i.test(name)) return url;
        url = name;
      }
      const message = "Ресурс модели недоступен. Материалы и текстуры можно приложить в ZIP";
      const path = normalize(url);
      if (!/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(path)) {
        const asset = (parent && urlByPath.get(relative(parent + "/" + path))) ||
          urlByPath.get(relative(path)) || urlByName.get(lastPart(url));
        if (asset) return asset;
      }
      local.warn(message);
      throw new Error(message);
    }
    if (url.startsWith(`blob:${location.origin}/`) && /^[\da-f-]{36}$/i.test(url.split("/").at(-1) ?? "")) {
      return url;
    }
    const asset = urlByName.get(lastPart(url));
    if (asset) return asset;
    throw new Error("Ресурс модели не входит в пакет файлов");
  });
  return manager;
}

const MAX_TEXTURE_WAIT_MS = 15000;

function waitForAllFiles(manager: THREE.LoadingManager, isFinished: () => boolean, signal?: AbortSignal): Promise<void> {
  if (isFinished()) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, MAX_TEXTURE_WAIT_MS);
    manager.onLoad = finish;
    if (signal?.aborted) finish();
    else signal?.addEventListener("abort", finish, { once: true });
  });
}

async function loadObjMaterials(
  view: ModelView,
  manager: THREE.LoadingManager,
): Promise<OBJLoader> {
  const loader = new OBJLoader(manager);
  const materialFile = view.assets.find((asset) => asset.name.toLowerCase().endsWith(".mtl"));
  if (materialFile) {
    const materials = await new MTLLoader(manager).loadAsync(materialFile.url);
    materials.preload();
    loader.setMaterials(materials);
  }
  return loader;
}

export async function loadModel(view: ModelView, local?: LocalModelOptions): Promise<THREE.Object3D> {
  if (view.archive) {
    const response = await fetch(view.mainUrl);
    if (!response.ok) throw new Error("Не удалось получить архив модели");
    const archive = new Uint8Array(await response.arrayBuffer());
    const files = await new Promise<Unzipped>((resolve, reject) =>
      unzip(archive, (error, result) =>
        error ? reject(error) : resolve(result),
      ),
    );
    const urls = Object.entries(files)
      .filter(([name]) => !name.endsWith("/"))
      .map(([name, bytes]) => ({ name, url: URL.createObjectURL(new Blob([bytes])) }));
    try {
      const obj = urls.find((file) => file.name.toLowerCase().endsWith(".obj"));
      if (!obj) throw new Error("В архиве нет OBJ-модели");
      return await loadModel({ format: "OBJ", mainUrl: obj.url, assets: urls });
    } finally {
      for (const file of urls) URL.revokeObjectURL(file.url);
    }
  }
  local?.signal.throwIfAborted();
  const manager = createManager(view, local);
  const abort = () => { manager.abort(); };
  local?.signal.addEventListener("abort", abort, { once: true });
  try {
    return await loadWithManager(view, manager, local?.signal);
  } finally {
    local?.signal.removeEventListener("abort", abort);
  }
}

async function loadWithManager(view: ModelView, manager: THREE.LoadingManager, signal?: AbortSignal): Promise<THREE.Object3D> {
  switch (view.format) {
    case "STL":
      return meshFromGeometry(await new STLLoader(manager).loadAsync(view.mainUrl));
    case "PLY": {
      const geometry = await new PLYLoader(manager).loadAsync(view.mainUrl);
      if (geometry.index === null && geometry.getAttribute("position").count % 3 !== 0) {
        return new THREE.Points(
          geometry,
          new THREE.PointsMaterial({ color: 0xb8c0cc, size: 0.01 }),
        );
      }
      return meshFromGeometry(geometry);
    }
    case "OBJ": {
      let loaded = 0;
      let total = 0;
      manager.onProgress = (_url, itemsLoaded, itemsTotal) => {
        loaded = itemsLoaded;
        total = itemsTotal;
      };
      const loader = await loadObjMaterials(view, manager);
      const model = await loader.loadAsync(view.mainUrl);
      await waitForAllFiles(manager, () => loaded >= total, signal);
      return model;
    }
    case "GLTF":
    case "GLB":
      return (await new GLTFLoader(manager).loadAsync(view.mainUrl)).scene;
  }
}

export function disposeModel(model: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line)) return;
    geometries.add(object.geometry);
    if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
  });
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
  for (const skeleton of skeletons) skeleton.dispose();
}

export function frameCamera(camera: THREE.PerspectiveCamera, object: THREE.Object3D, view: Pick<ModelView, "frontZ" | "orientation">, fitWidth = false): void {
  const box = new THREE.Box3().setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 0.0001);

  const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
  const halfFov = fitWidth ? Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect)) : vertical;
  const distance = radius / Math.sin(halfFov);
  const axes = presentationView(view.orientation ?? undefined, view.frontZ);
  const direction = new THREE.Vector3().fromArray(axes.camera).normalize();

  camera.position.copy(center).addScaledVector(direction, distance);
  camera.near = distance / 100;
  camera.far = distance * 10;
  camera.up.fromArray(axes.up);
  camera.lookAt(center);
  camera.updateProjectionMatrix();
}

export function addLights(scene: THREE.Scene, view: Pick<ModelView, "frontZ" | "orientation">): void {
  const axes = presentationView(view.orientation ?? undefined, view.frontZ);
  const ambient = new THREE.HemisphereLight(0xffffff, 0x445066, 2);
  ambient.position.fromArray(axes.up);
  scene.add(ambient);
  const light = new THREE.DirectionalLight(0xffffff, 2.5);
  light.position.fromArray(axes.light);
  scene.add(light);
}
