import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { imageSimilarity } from "/image-score.js";

async function loadModel(description) {
  let loading = false;
  let complete = () => {};
  let failure;
  const manager = new THREE.LoadingManager(() => {
    loading = false;
    complete();
  });
  manager.onStart = () => {
    loading = true;
  };
  manager.onError = () => {
    failure = new Error("Не загружена текстура или материал модели");
  };
  let model;
  if (description.format === "GLB" || description.format === "GLTF") {
    model = (await new GLTFLoader(manager).loadAsync(description.url)).scene;
  } else if (description.format === "STL" || description.format === "PLY") {
    const loader = description.format === "STL" ? new STLLoader(manager) : new PLYLoader(manager);
    const geometry = await loader.loadAsync(description.url);
    if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
    model = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      vertexColors: geometry.hasAttribute("color"),
    }));
  } else {
    const libraries = [];
    for (const url of description.materials) {
      const materials = await new MTLLoader(manager).loadAsync(url);
      materials.preload();
      libraries.push(materials);
    }
    const loader = new OBJLoader(manager);
    if (libraries.length)
      loader.setMaterials({
        create: (name) => {
          const library = libraries.find((item) => Object.hasOwn(item.materialsInfo, name));
          if (!library) throw new Error("Материал OBJ не найден");
          return library.create(name);
        },
      });
    model = await loader.loadAsync(description.url);
  }
  if (loading)
    await new Promise((resolve) => {
      complete = resolve;
    });
  if (failure) throw failure;
  model.updateMatrixWorld(true);
  model.traverse((object) => {
    if (object.isSkinnedMesh) object.skeleton.update();
  });
  return model;
}

window.renderComparison = async (source, result) => {
  const models = [await loadModel(source), await loadModel(result)];
  const width = 384;
  const screenshotWidth = 768;
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, width);
  renderer.setClearColor(0x202020, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 2));
  const light = new THREE.DirectionalLight(0xffffff, 2.5);
  light.position.set(1, 2, 1.5);
  scene.add(light);
  const bounds = new THREE.Box3().setFromObject(models[0]);
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 0.0001);
  const camera = new THREE.PerspectiveCamera(35, 1);
  const distance = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.05;
  camera.near = distance / 1000;
  camera.far = distance * 20;
  camera.updateProjectionMatrix();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = width;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const views = [];
  const directions = [
    ["front", [0, 0, 1]],
    ["back", [0, 0, -1]],
    ["left", [-1, 0, 0]],
    ["right", [1, 0, 0]],
    ["top", [0, 1, 0]],
    ["bottom", [0, -1, 0]],
  ];
  const capture = (direction, readFrame) => {
    camera.up.set(0, direction[1] ? 0 : 1, direction[1] ? -1 : 0);
    camera.position.copy(center).addScaledVector(new THREE.Vector3(...direction), distance);
    camera.lookAt(center);
    return models.map((model) => {
      scene.add(model);
      renderer.render(scene, camera);
      const frame = readFrame();
      scene.remove(model);
      return frame;
    });
  };
  try {
    for (const [name, direction] of directions) {
      const pictures = capture(direction, () => {
        context.clearRect(0, 0, width, width);
        context.drawImage(renderer.domElement, 0, 0);
        return context.getImageData(0, 0, width, width).data;
      });
      let score = null;
      try {
        score = imageSimilarity(pictures[0], pictures[1], width, width);
      } catch {
        if (
          pictures.some((picture) =>
            picture.some((value, index) => index % 4 === 3 && value > 0),
          )
        )
          throw new Error("Не удалось сравнить ракурс");
      }
      views.push({ name, score });
    }
    const scores = views.filter((view) => view.score !== null).map((view) => view.score);
    if (!scores.length) throw new Error("На изображениях нет видимой поверхности модели");
    renderer.setSize(screenshotWidth, screenshotWidth);
    for (const [index, [, direction]] of directions.entries()) {
      const [before, after] = capture(direction, () => renderer.domElement.toDataURL("image/png"));
      Object.assign(views[index], { before, after });
    }
    return {
      views,
      score:
        Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 100) / 100,
    };
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
};

window.renderThumbnail = async (source, view) => {
  const model = await loadModel(source);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(640, 480);
  try {
    const scene = new THREE.Scene();
    const ambient = new THREE.HemisphereLight(0xffffff, 0x445066, 2);
    ambient.position.fromArray(view.up);
    const light = new THREE.DirectionalLight(0xffffff, 2.5);
    light.position.fromArray(view.light);
    scene.add(model, ambient, light);
    const bounds = new THREE.Box3().setFromObject(model);
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 0.0001);
    const camera = new THREE.PerspectiveCamera(35, 640 / 480);
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.position.fromArray(view.camera).normalize().multiplyScalar(distance).add(center);
    camera.up.fromArray(view.up);
    camera.near = distance / 100;
    camera.far = distance * 10;
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL("image/png");
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
};
