import { h } from "@shared/ui/dom";
import type { BufferGeometry, LineBasicMaterial, LineSegments, Material, Mesh, Object3D, Points, PointsMaterial, Texture, Vector3 } from "three";
import type { ModelView } from "../api";

type ViewMode = "normal" | "wireframe" | "plain";
export type HighlightPoints = { boundary: number[]; zeroArea: number[] };

export async function showViewer(container: HTMLElement, toolbar: HTMLElement, view: ModelView, mode: ViewMode = "normal") {
  const message = h("div", { class: "viewer-message" }, "Загрузка модели…");
  container.append(message);

  const THREE = await import("three");
  const { OrbitControls } = await import("three/addons/controls/OrbitControls.js");
  const { addLights, frameCamera, loadModel } = await import("./load-model");

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  const scene = new THREE.Scene();
  addLights(scene);
  const camera = new THREE.PerspectiveCamera(35, 1);

  let model;
  try {
    model = await loadModel(view);
  } catch (error) {
    console.warn("Не удалось загрузить модель:", error);
    message.textContent =
      "Не удалось показать модель. Файл можно скачать и открыть в другой программе.";
    renderer.dispose();
    return { close: () => message.remove(), diagnostics: null, mode };
  }
  scene.add(model);
  frameCamera(camera, model);
  message.remove();
  container.prepend(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  const box = new THREE.Box3().setFromObject(model);
  controls.target.copy(box.getCenter(new THREE.Vector3()));
  controls.saveState();

  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.dataset.motion === "off";

  const originals = new Map<Object3D, Material | Material[]>();
  model.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      originals.set(object, object.material);
    }
  });
  const plainMaterial = new THREE.MeshStandardMaterial({ color: 0xb8c0cc, roughness: 0.7 });
  const wireMaterial = new THREE.MeshBasicMaterial({ color: 0xc3cad6, wireframe: true });

  function setMode(mode: ViewMode): void {
    for (const [object, original] of originals) {
      if (mode === "wireframe") {
        (object as Mesh).material = wireMaterial;
      } else if (mode === "plain") {
        (object as Mesh).material = plainMaterial;
      } else {
        (object as Mesh).material = original;
      }
    }
  }

  const modes: [ViewMode, string][] = [
    ["normal", "Обычный"],
    ["wireframe", "Каркас"],
    ["plain", "Без текстур"],
  ];
  const overlay = new THREE.Group();
  overlay.visible = false;
  scene.add(overlay);
  const overlays: (LineSegments<BufferGeometry, LineBasicMaterial> | Points<BufferGeometry, PointsMaterial>)[] = [];
  let opacity = 0;
  let fade: { start: number; from: number; to: number } | undefined;
  type CameraView = { position: Vector3; target: Vector3 };
  let previousView: CameraView | undefined;
  let flight: { start: number; from: CameraView; to: CameraView } | undefined;
  const readView = (): CameraView => ({ position: camera.position.clone(), target: controls.target.clone() });
  const cancelFlight = () => { flight = undefined; };
  controls.addEventListener("start", cancelFlight);
  function zoomDuringDrag(event: WheelEvent): void {
    // OrbitControls skips wheel input during a drag and leaves the event uncanceled.
    if (event.defaultPrevented || !controls.enabled || !controls.enableZoom) return;
    event.preventDefault();
    const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1;
    const delta = event.deltaY * units;
    if (!delta) return;
    cancelFlight();
    const scale = Math.pow(0.95, controls.zoomSpeed * Math.abs(delta) / 100);
    if (delta < 0) controls.dollyIn(scale);
    else controls.dollyOut(scale);
  }
  renderer.domElement.addEventListener("wheel", zoomDuringDrag, { passive: false });
  renderer.domElement.addEventListener("dblclick", () => {
    cancelFlight();
    controls.reset();
  });
  function moveCamera(to: CameraView): void {
    if (reduceMotion()) {
      camera.position.copy(to.position);
      controls.target.copy(to.target);
      controls.update();
    } else {
      flight = { start: performance.now(), from: readView(), to };
    }
  }
  function applyOpacity(value: number): void {
    opacity = value;
    overlay.visible = value > 0;
    for (const object of overlays) object.material.opacity = value;
  }
  function setHighlight(points: HighlightPoints | null): void {
    if (points && overlays.length === 0) {
      for (const kind of ["boundary", "zeroArea"] as const) {
        if (!points[kind].length) continue;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(points[kind], 3));
        const material = { depthTest: false, depthWrite: false, transparent: true, opacity };
        const object = kind === "boundary"
          ? new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ ...material, color: 0xffaa33 }))
          : new THREE.Points(geometry, new THREE.PointsMaterial({
            ...material, color: 0xff547b, size: 9, sizeAttenuation: false,
          }));
        object.renderOrder = 1;
        overlays.push(object);
        overlay.add(object);
      }
    }
    const target = points ? 1 : 0;
    fade = reduceMotion() ? undefined : { start: performance.now(), from: opacity, to: target };
    if (!fade) applyOpacity(target);
    if (points) container.dataset.highlight = (["boundary", "zeroArea"] as const).filter((kind) => points[kind].length).join(" ");
    else {
      delete container.dataset.highlight;
      if (previousView) focusHighlight();
    }
  }
  function focusHighlight(): boolean {
    if (previousView) {
      moveCamera(previousView);
      previousView = undefined;
      return false;
    }
    const size = new THREE.Box3().setFromObject(overlay).getBoundingSphere(new THREE.Sphere());
    if (size.radius < 0) return false;
    previousView = readView();
    const direction = camera.position.clone().sub(controls.target).normalize();
    const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const distance = Math.max(
      size.radius / (Math.tan(halfFov) * Math.min(1, camera.aspect)) * 1.25,
      box.getSize(new THREE.Vector3()).length() * 0.08,
      camera.near * 2,
    );
    moveCamera({ target: size.center, position: size.center.clone().addScaledVector(direction, distance) });
    return true;
  }
  const buttons = modes.map(([value, label]) => {
    const button = h("button", { type: "button", "aria-pressed": String(value === mode) }, label);
    button.classList.toggle("on", value === mode);
    button.addEventListener("click", () => {
      mode = value;
      setMode(mode);
      for (const other of buttons) {
        other.classList.toggle("on", other === button);
        other.setAttribute("aria-pressed", String(other === button));
      }
    });
    return button;
  });
  setMode(mode);
  toolbar.replaceChildren(...buttons);
  const hint = h(
    "div",
    { class: "viewer-hint" },
    "Вращать — левая кнопка мыши · Приблизить — колёсико · Сбросить вид — двойной щелчок",
  );
  container.append(hint);

  function resize(): void {
    const width = container.clientWidth;
    const height = container.clientHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  renderer.setAnimationLoop((now) => {
    if (fade) {
      const progress = Math.min(1, Math.max(0, (now - fade.start) / 220));
      applyOpacity(THREE.MathUtils.lerp(fade.from, fade.to, progress));
      if (progress === 1) fade = undefined;
    }
    if (flight) {
      const progress = Math.min(1, Math.max(0, (now - flight.start) / 450));
      const eased = THREE.MathUtils.smoothstep(progress, 0, 1);
      camera.position.lerpVectors(flight.from.position, flight.to.position, eased);
      controls.target.lerpVectors(flight.from.target, flight.to.target, eased);
      if (progress === 1) flight = undefined;
    }
    controls.update();
    renderer.render(scene, camera);
  });

  function close(): void {
    for (const object of overlays) {
      object.geometry.dispose();
      object.material.dispose();
    }
    renderer.setAnimationLoop(null);
    resizeObserver.disconnect();
    renderer.domElement.removeEventListener("wheel", zoomDuringDrag);
    controls.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    plainMaterial.dispose();
    wireMaterial.dispose();
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    const textures = new Set<Texture>();
    for (const [object, original] of originals) {
      geometries.add((object as Mesh).geometry);
      for (const material of Array.isArray(original) ? original : [original]) {
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value instanceof THREE.Texture) textures.add(value);
        }
      }
    }
    for (const texture of textures) texture.dispose();
    for (const material of materials) material.dispose();
    for (const geometry of geometries) geometry.dispose();
    hint.remove();
  }
  return { close, diagnostics: { setHighlight, focusHighlight }, get mode() { return mode; } };
}
