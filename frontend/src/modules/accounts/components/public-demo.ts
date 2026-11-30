import { Color, Group, EdgesGeometry, GridHelper, TorusKnotGeometry, WireframeGeometry, LineBasicMaterial, LineSegments,
  Mesh, MeshStandardMaterial, HemisphereLight, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const ROTATION_SPEED = 2 * Math.PI / 55;
const RESUME_DELAY_MS = 4000;
const RAMP_DURATION_SECONDS = .9;

export function mountDemo(host: HTMLElement, toggle: HTMLButtonElement): void {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.setAttribute("aria-label", "Демонстрационная 3D-модель");
  renderer.domElement.setAttribute("role", "img");
  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 1, .1, 40);
  camera.position.set(3.4, 2.2, 5.7);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.y = .05;
  controls.enablePan = false;
  controls.minDistance = 3.3;
  controls.maxDistance = 10;
  controls.zoomSpeed = .6;
  controls.update();

  const geometry = new TorusKnotGeometry(.9, .27, 120, 10, 2, 3);
  const material = new MeshStandardMaterial({ flatShading: true, roughness: .58, metalness: .16 });
  const fill = new Mesh(geometry, material);
  const edges = new LineSegments(new EdgesGeometry(geometry, 27), new LineBasicMaterial({ transparent: true, opacity: .20 }));
  const wire = new LineSegments(new WireframeGeometry(geometry), new LineBasicMaterial({ transparent: true, opacity: .78 }));
  wire.visible = false;
  const object = new Group();
  object.add(fill, edges, wire);
  object.rotation.set(.17, -.24, -.16);
  const turntable = new Group();
  turntable.position.y = .18;
  turntable.add(object);
  edges.scale.setScalar(1.003);
  scene.add(turntable, new HemisphereLight(0xffffff, 0x999999, 1.65));
  const light = new DirectionalLight(0xffffff, 2);
  light.position.set(1, 3, 2);
  scene.add(light);
  const grid = new GridHelper(7, 16);
  grid.position.y = -1.30;
  grid.material.transparent = true;
  grid.material.opacity = .23;
  scene.add(grid);

  const root = document.documentElement;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let interacting = false;
  let resumeAt = 0;
  let resumeTimer = 0;
  let frame = 0;
  let previousTime = 0;
  let rampTime = 0;

  function draw(): void {
    if (!document.hidden) renderer.render(scene, camera);
  }

  function stopRotation(): void {
    window.clearTimeout(resumeTimer);
    cancelAnimationFrame(frame);
    frame = 0;
    previousTime = 0;
    rampTime = 0;
  }

  function rotate(now: number): void {
    const elapsed = previousTime ? Math.min((now - previousTime) / 1000, .05) : 0;
    const speed = Math.min((rampTime + elapsed / 2) / RAMP_DURATION_SECONDS, 1);
    turntable.rotation.y = (turntable.rotation.y + ROTATION_SPEED * speed * elapsed) % (2 * Math.PI);
    previousTime = now;
    rampTime = Math.min(rampTime + elapsed, RAMP_DURATION_SECONDS);
    draw();
    frame = requestAnimationFrame(rotate);
  }

  function syncRotation(): void {
    if (document.hidden || interacting || root.dataset.motion === "off" || reducedMotion.matches) {
      stopRotation();
      return;
    }
    const wait = resumeAt - performance.now();
    if (wait > 0) {
      stopRotation();
      resumeTimer = window.setTimeout(syncRotation, wait);
    } else if (!frame) {
      frame = requestAnimationFrame(rotate);
    }
  }

  function updateVisibility(): void {
    syncRotation();
    draw();
  }
  function paintPalette(): void {
    const style = getComputedStyle(host);
    const read = (name: string) => new Color(style.getPropertyValue(name).trim());
    material.color.copy(read("--accent-fill"));
    edges.material.color.copy(read("--text"));
    wire.material.color.copy(read("--accent"));
    grid.material.color.copy(read("--border"));
    draw();
  }
  function resize(): void {
    const { clientWidth, clientHeight } = host;
    camera.aspect = clientWidth / Math.max(1, clientHeight);
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight);
    draw();
  }
  host.replaceChildren(renderer.domElement);
  const sizeObserver = new ResizeObserver(resize);
  sizeObserver.observe(host);
  const settingsObserver = new MutationObserver((changes) => {
    if (changes.some(({ attributeName }) => attributeName === "data-motion")) syncRotation();
    if (changes.some(({ attributeName }) => attributeName !== "data-motion")) paintPalette();
  });
  settingsObserver.observe(root, { attributes: true, attributeFilter: ["style", "data-theme", "data-motion"] });
  reducedMotion.addEventListener("change", syncRotation);
  document.addEventListener("visibilitychange", updateVisibility);
  window.addEventListener("pageshow", updateVisibility);
  controls.addEventListener("start", () => {
    interacting = true;
    stopRotation();
  });
  controls.addEventListener("end", () => {
    interacting = false;
    resumeAt = performance.now() + RESUME_DELAY_MS;
    syncRotation();
  });
  controls.addEventListener("change", draw);
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    fill.visible = !fill.visible;
    edges.visible = fill.visible;
    wire.visible = !fill.visible;
    toggle.setAttribute("aria-pressed", String(!fill.visible));
    draw();
  });
  resize();
  paintPalette();
  syncRotation();
  function dispose(event: PageTransitionEvent) {
    stopRotation();
    if (event.persisted) return;
    sizeObserver.disconnect();
    settingsObserver.disconnect();
    reducedMotion.removeEventListener("change", syncRotation);
    document.removeEventListener("visibilitychange", updateVisibility);
    window.removeEventListener("pageshow", updateVisibility);
    controls.dispose();
    grid.dispose();
    geometry.dispose();
    material.dispose();
    edges.geometry.dispose();
    edges.material.dispose();
    wire.geometry.dispose();
    wire.material.dispose();
    renderer.dispose();
    window.removeEventListener("pagehide", dispose);
  }
  window.addEventListener("pagehide", dispose);
}
