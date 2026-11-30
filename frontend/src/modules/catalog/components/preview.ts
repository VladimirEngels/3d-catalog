import { getModelView, savePreview } from "../api";

const WIDTH = 640;
const HEIGHT = 480;

export async function createAndSavePreview(teamId: number, modelId: number, versionId?: number, front?: { from: number; to: number }): Promise<boolean> {
  try {
    const view = await getModelView(teamId, modelId, versionId);
    const frontZ = front?.to ?? view.frontZ;
    const orientation = { orientation: view.orientation, frontZ };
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

      const model = await loadModel(view);
      scene.add(model);

      const camera = new THREE.PerspectiveCamera(35, WIDTH / HEIGHT);
      frameCamera(camera, model, orientation);
      try {
        renderer.render(scene, camera);
      } finally {
        disposeModel(model);
      }

      const image = await new Promise<Blob | null>((resolve) =>
        renderer.domElement.toBlob(resolve, "image/png"),
      );
      if (image === null) {
        return false;
      }
      await savePreview(teamId, modelId, image, view.versionId, front?.from ?? view.frontZ, frontZ);
      return true;
    } finally {
      renderer.dispose();
      renderer.forceContextLoss();
    }
  } catch (error) {
    console.warn("Не удалось создать превью:", error);
    return false;
  }
}
