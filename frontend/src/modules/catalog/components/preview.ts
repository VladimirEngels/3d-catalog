import { getModelView, savePreview, type ModelView } from "../api";
import type { LocalModelOptions } from "./load-model";

const WIDTH = 640;
const HEIGHT = 480;

export async function renderPreview(view: ModelView, options?: LocalModelOptions): Promise<Blob | null> {
  const orientation = view;
  const THREE = await import("three");
  const { addLights, disposeModel, frameCamera, loadModel } = await import("./load-model");

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  renderer.setSize(WIDTH, HEIGHT);
  try {
    const scene = new THREE.Scene();
    addLights(scene, orientation);

    const model = await loadModel(view, options);
    scene.add(model);

    const camera = new THREE.PerspectiveCamera(35, WIDTH / HEIGHT);
    frameCamera(camera, model, orientation);
    try {
      renderer.render(scene, camera);
    } finally {
      disposeModel(model);
    }

    return await new Promise<Blob | null>((resolve) =>
      renderer.domElement.toBlob(resolve, "image/png"),
    );
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

export async function createAndSavePreview(teamId: number, modelId: number, versionId?: number, front?: { from: number; to: number }): Promise<boolean> {
  try {
    const view = await getModelView(teamId, modelId, versionId);
    const frontZ = front?.to ?? view.frontZ;
    const image = await renderPreview({ ...view, frontZ });
    if (image === null) return false;
    await savePreview(teamId, modelId, image, view.versionId, front?.from ?? view.frontZ, frontZ);
    return true;
  } catch (error) {
    console.warn("Не удалось создать превью:", error);
    return false;
  }
}
