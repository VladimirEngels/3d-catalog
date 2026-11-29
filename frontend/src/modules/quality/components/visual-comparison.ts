import { h } from "@shared/ui/dom";
import type { QualityReport } from "../api";

type Visual = Extract<NonNullable<QualityReport["visual"]>, { status: "done" }>;
type Mode = "split" | "side" | "overlay";

const names: Record<string, string> = {
  front: "Спереди", back: "Сзади", left: "Слева", right: "Справа", top: "Сверху", bottom: "Снизу",
};

function cropThumbnail(img: HTMLImageElement): void {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(img, 0, 0, 128, 128);
  const { data } = ctx.getImageData(0, 0, 128, 128);
  let left = 128, top = 128, right = 0, bottom = 0;
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      if (data[(y * 128 + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (left > right || (left === 0 && top === 0 && right === 127 && bottom === 127)) return;
  left = Math.max(0, left - 1);
  top = Math.max(0, top - 1);
  right = Math.min(127, right + 1);
  bottom = Math.min(127, bottom + 1);
  const width = right - left + 1;
  const height = bottom - top + 1;
  const scale = Math.min(136 / width, 88 / height);
  canvas.width = 144;
  canvas.height = 96;
  ctx.drawImage(img, left * img.naturalWidth / 128, top * img.naturalHeight / 128,
    width * img.naturalWidth / 128, height * img.naturalHeight / 128,
    (144 - width * scale) / 2, (96 - height * scale) / 2, width * scale, height * scale);
  canvas.setAttribute("aria-hidden", "true");
  img.replaceWith(canvas);
}

export function buildVisualComparison(visual: Visual, imageBase: string): HTMLElement {
  const { score, threshold, views } = visual;
  const good = score >= threshold;
  const marker = h("span", { class: "visual-threshold", title: "Порог: " + threshold + " %" });
  const fill = h("span", { class: "visual-meter-fill" });
  const meter = h("div", {
    class: "visual-meter", role: "meter", "aria-label": "Визуальная похожесть",
    "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(score),
    "aria-valuetext": score.toFixed(2) + " %. Порог проверки " + threshold + " %",
  }, fill, marker);
  meter.style.setProperty("--score", String(score / 100));
  const panel = h("section", { class: "visual-report" },
    h("div", { class: "panel visual-assessment", "data-good": String(good) },
      h("div", { class: "visual-score-row" },
        h("h3", {}, "Визуальная похожесть"),
        h("strong", { class: "visual-score" }, score.toFixed(2) + " %"),
        h("span", { class: "visual-verdict" }, good ? "Выше или на пороге" : "Нужна ручная проверка"),
      ),
      meter,
      h("div", { class: "visual-scale", "aria-hidden": "true" },
        h("span", {}, "0 %"), h("span", { class: "visual-scale-label" }, threshold + " %"), h("span", {}, "100 %"),
      ),
      h("details", { class: "visual-method" },
        h("summary", {}, "Методика оценки"),
        h("p", { class: "muted" },
          visual.method + ". Снимки сделаны с одинаковой камерой, масштабом и освещением в неподвижной позе. Полностью пустые окна фона исключены. Оценка изображений не гарантирует сохранность всех данных модели.",
        ),
      ),
    ),
  );
  panel.style.setProperty("--threshold", threshold + "%");
  if (!views.length) return panel;

  const button = (text: string, label = text) =>
    h("button", { type: "button", class: "btn", "aria-label": label, title: label }, text) as HTMLButtonElement;
  const iconButton = (label: string, path: string) => {
    const control = button("", label);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(svg.namespaceURI, "path");
    shape.setAttribute("d", path);
    svg.append(shape);
    control.classList.add("visual-icon");
    control.append(svg);
    return control;
  };
  const previous = button("←", "Предыдущий ракурс");
  const next = button("→", "Следующий ракурс");
  const fullscreen = iconButton("На весь экран", "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5");
  const resetZoom = iconButton("Сбросить масштаб и положение", "M4 11a8 8 0 1 1 2 6M4 5v6h6");
  const zoomOut = iconButton("Уменьшить масштаб", "M5 12h14");
  const zoomIn = iconButton("Увеличить масштаб", "M5 12h14m-7-7v14");
  const zoomValue = h("output", { "aria-label": "Масштаб снимков" }, "100 %");
  const backdrop = iconButton("Светлый фон", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0v18m0-5 6.5-6.5M12 11l4-4");
  backdrop.setAttribute("aria-pressed", "false");
  const slider = h("input", {
    class: "visual-slider", type: "range", min: "0", max: "100", value: "50",
    "aria-label": "Доля исходника", "aria-valuetext": "50 % исходника",
  }) as HTMLInputElement;
  const opacity = h("input", {
    type: "range", min: "0", max: "100", value: "50",
    "aria-label": "Непрозрачность исходника",
  }) as HTMLInputElement;
  const opacityControl = h("label", { class: "visual-range" }, "Исходник", opacity);
  opacityControl.hidden = true;
  const frame = h("div", { class: "visual-frame", "data-mode": "split", role: "group", "aria-label": "Снимки моделей" });
  const stack = h("div", { class: "visual-stack", "aria-busy": "true" });
  const status = h("span", { role: "status" }, "Загрузка снимков…");
  const retry = button("Повторить");
  retry.hidden = true;
  const message = h("div", { class: "visual-frame-message" }, status, retry);
  const handle = h("span", { class: "visual-handle", "aria-hidden": "true" }, "‹ ›");
  const controls = h("div", { class: "visual-divider", hidden: "" }, handle, slider);
  const captions = h("div", { class: "visual-captions", "aria-hidden": "true" },
    h("span", {}, "Исходник"), h("span", {}, "Результат"));
  frame.append(stack, captions, controls, message);
  const hint = h("p", { class: "visual-hint muted" });
  const title = h("strong");
  const viewScore = h("span", { class: "muted" });
  const fullscreenStatus = h("span", { class: "muted", role: "status" });
  const modeBar = h("div", { class: "visual-modes", role: "group", "aria-label": "Режим сравнения" });
  const thumbnails = h("div", { class: "visual-thumbnails", role: "group", "aria-label": "Ракурсы модели" });
  const workspace = h("div", { class: "panel visual-workspace" },
    h("div", { class: "visual-tools" }, modeBar, opacityControl,
      h("div", { class: "visual-actions" },
        h("div", { class: "visual-zoom", role: "group", "aria-label": "Масштаб снимков" },
          zoomOut, zoomValue, zoomIn, resetZoom),
        backdrop, fullscreen)),
    fullscreenStatus,
    h("div", { class: "visual-body" },
      h("div", { class: "visual-stage" },
        h("div", { class: "visual-navigation" }, previous,
          h("div", { class: "visual-position", "aria-live": "polite" }, title, viewScore), next),
        frame, hint),
      thumbnails),
  );
  panel.append(workspace);

  let mode: Mode = "split";
  let wanted = 0;
  let generation = 0;
  let displayed: HTMLElement | undefined;
  let outgoing: HTMLElement | undefined;
  let animation: Animation | undefined;
  const loaded = new Map<number, Promise<HTMLImageElement[]>>();
  const nameOf = (i: number) => names[views[i].name] ?? views[i].name;
  const url = (i: number, side: string) => imageBase + "/" + side + "/" + views[i].index;

  function loadPair(i: number): Promise<HTMLImageElement[]> {
    const existing = loaded.get(i);
    if (existing) return existing;
    const pair = Promise.all(["before", "after"].map(async (side) => {
      const img = new Image();
      img.alt = (side === "before" ? "Исходник: " : "Результат: ") + nameOf(i);
      img.src = url(i, side);
      await img.decode();
      return img;
    }));
    loaded.set(i, pair);
    void pair.catch(() => { if (loaded.get(i) === pair) loaded.delete(i); });
    return pair;
  }

  function showPair(pair: HTMLElement): void {
    animation?.cancel();
    outgoing?.remove();
    outgoing = displayed;
    displayed = pair;
    // Keep the old frame visible under the decoded pair during the crossfade.
    if (outgoing) {
      outgoing.setAttribute("aria-hidden", "true");
      outgoing.classList.add("visual-outgoing");
    }
    stack.append(pair);
    const old = outgoing;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off") {
      old?.remove();
      return;
    }
    animation = pair.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    animation.onfinish = () => { old?.remove(); outgoing = undefined; };
  }

  const thumbButtons = views.map((view, i) => {
    const thumb = button(nameOf(i));
    const img = h("img", { alt: "", loading: "lazy", decoding: "async" }) as HTMLImageElement;
    img.addEventListener("load", () => cropThumbnail(img), { once: true });
    img.src = url(i, "before");
    const scoreText = view.score === null ? "—" : view.score.toFixed(2) + " %";
    thumb.setAttribute("aria-label", nameOf(i) + ", " + (view.score === null ? "нет видимой поверхности" : scoreText));
    thumb.setAttribute("aria-current", "false");
    thumb.dataset.rating = view.score === null ? "none" : view.score >= threshold ? "good" : "warn";
    thumb.replaceChildren(img, h("strong", {}, nameOf(i)), h("span", {}, scoreText));
    thumb.addEventListener("click", () => void selectView(i));
    return thumb;
  });
  thumbnails.append(...thumbButtons);

  async function selectView(index: number): Promise<void> {
    wanted = (index + views.length) % views.length;
    const i = wanted;
    const request = ++generation;
    stack.setAttribute("aria-busy", "true");
    frame.dataset.state = "loading";
    status.textContent = "Загрузка: " + nameOf(i) + "…";
    retry.hidden = true;
    message.hidden = false;
    try {
      const [before, after] = await loadPair(i);
      if (request !== generation) return;
      title.textContent = nameOf(i) + " · " + (i + 1) + " из " + views.length;
      const score = views[i].score;
      viewScore.textContent = score === null ? "Нет видимой поверхности" : score.toFixed(2) + " %";
      thumbButtons.forEach((thumb, j) => thumb.setAttribute("aria-current", String(i === j)));
      showPair(h("div", { class: "visual-images", "data-mode": mode },
        h("div", { class: "visual-shot visual-before" }, before.parentElement ? before.cloneNode() : before),
        h("div", { class: "visual-shot visual-after" }, after.parentElement ? after.cloneNode() : after),
      ));
      frame.dataset.state = "ready";
      message.hidden = true;
      controls.hidden = mode !== "split";
      const keep = new Set([i, (i + 1) % views.length, (i + views.length - 1) % views.length]);
      for (const key of loaded.keys()) if (!keep.has(key)) loaded.delete(key);
      for (const key of keep) void loadPair(key);
    } catch {
      if (request !== generation) return;
      frame.dataset.state = "error";
      status.textContent = "Не удалось загрузить снимки: " + nameOf(i).toLowerCase() + ".";
      retry.hidden = false;
    } finally {
      if (request === generation) stack.setAttribute("aria-busy", "false");
    }
  }

  const modes: [Mode, string][] = [["split", "Разделитель"], ["side", "Рядом"], ["overlay", "Наложение"]];
  const modeButtons = modes.map(([value, text]) => {
    const control = button(text);
    control.setAttribute("aria-pressed", String(value === mode));
    control.addEventListener("click", () => {
      if (mode === value) return;
      mode = value;
      frame.dataset.mode = mode;
      controls.hidden = mode !== "split" || !displayed;
      opacityControl.hidden = mode !== "overlay";
      updateHint();
      setPan(panX, panY);
      modeButtons.forEach((item, i) => item.setAttribute("aria-pressed", String(modes[i][0] === mode)));
      if (displayed) {
        const pair = displayed.cloneNode(true) as HTMLElement;
        pair.dataset.mode = mode;
        showPair(pair);
      }
    });
    return control;
  });
  modeBar.append(...modeButtons);

  function setSplit(value: number): void {
    slider.value = String(value);
    frame.style.setProperty("--split", slider.value + "%");
    slider.setAttribute("aria-valuetext", slider.value + " % исходника");
  }
  let dragFrame = 0;
  let pending = 50;
  let dragPointer: number | undefined;
  function moveDivider(event: PointerEvent): void {
    const rect = frame.getBoundingClientRect();
    pending = Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * 100);
    if (!dragFrame) dragFrame = requestAnimationFrame(() => { dragFrame = 0; setSplit(pending); });
  }
  slider.addEventListener("input", () => setSplit(Number(slider.value)));
  slider.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || dragPointer !== undefined) return;
    event.preventDefault();
    slider.focus({ preventScroll: true });
    dragPointer = event.pointerId;
    slider.setPointerCapture(event.pointerId);
    controls.dataset.dragging = "";
    moveDivider(event);
  });
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || dragPointer !== undefined) return;
    event.preventDefault();
    slider.focus({ preventScroll: true });
    dragPointer = event.pointerId;
    slider.setPointerCapture(event.pointerId);
    controls.dataset.dragging = "";
  });
  slider.addEventListener("pointermove", (event) => {
    if (event.pointerId === dragPointer) moveDivider(event);
  });
  slider.addEventListener("pointerup", (event) => {
    if (event.pointerId === dragPointer) moveDivider(event);
  });
  slider.addEventListener("lostpointercapture", () => {
    dragPointer = undefined;
    delete controls.dataset.dragging;
  });
  controls.addEventListener("dblclick", () => {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
    setSplit(50);
  });
  opacity.addEventListener("input", () => frame.style.setProperty("--opacity", String(Number(opacity.value) / 100)));
  let zoom = 100;
  let panX = 0;
  let panY = 0;
  let panDrag: { id: number; x: number; y: number; startX: number; startY: number } | undefined;
  function updateHint(): void {
    hint.textContent = zoom > 100
      ? "Перетащите снимок или используйте стрелки, когда снимок в фокусе."
      : mode === "split" ? "Перетащите разделитель. Двойное нажатие вернёт его в центр." : "";
  }
  function setPan(x: number, y: number): void {
    const size = Math.min(frame.clientHeight, frame.clientWidth / (mode === "side" ? 2 : 1));
    const limit = size * (zoom / 100 - 1) / 2;
    panX = Math.max(-limit, Math.min(limit, x));
    panY = Math.max(-limit, Math.min(limit, y));
    frame.style.setProperty("--pan-x", panX + "px");
    frame.style.setProperty("--pan-y", panY + "px");
  }
  function setZoom(value: number): void {
    zoom = value;
    zoomValue.textContent = zoom + " %";
    zoomOut.disabled = resetZoom.disabled = zoom === 100;
    zoomIn.disabled = zoom === 300;
    frame.toggleAttribute("data-zoomed", zoom > 100);
    if (zoom > 100) frame.tabIndex = 0;
    else frame.removeAttribute("tabindex");
    frame.style.setProperty("--zoom", String(zoom / 100));
    setPan(panX, panY);
    updateHint();
  }
  zoomIn.addEventListener("click", () => setZoom(zoom + 25));
  zoomOut.addEventListener("click", () => setZoom(zoom - 25));
  resetZoom.addEventListener("click", () => setZoom(100));
  frame.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || zoom === 100 || frame.dataset.state !== "ready" ||
      event.target === handle || event.target === slider || panDrag) return;
    frame.focus({ preventScroll: true });
    frame.setPointerCapture(event.pointerId);
    panDrag = { id: event.pointerId, x: panX, y: panY, startX: event.clientX, startY: event.clientY };
    frame.dataset.panning = "";
  });
  frame.addEventListener("pointermove", (event) => {
    if (!panDrag || event.pointerId !== panDrag.id) return;
    const rect = frame.getBoundingClientRect();
    setPan(panDrag.x + (event.clientX - panDrag.startX) * frame.clientWidth / rect.width,
      panDrag.y + (event.clientY - panDrag.startY) * frame.clientHeight / rect.height);
  });
  frame.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId !== panDrag?.id) return;
    panDrag = undefined;
    delete frame.dataset.panning;
  });
  frame.addEventListener("keydown", (event) => {
    if (event.target !== frame || zoom === 100 || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    setPan(panX + (event.key === "ArrowLeft" ? -20 : event.key === "ArrowRight" ? 20 : 0),
      panY + (event.key === "ArrowUp" ? -20 : event.key === "ArrowDown" ? 20 : 0));
  });
  backdrop.addEventListener("click", () => {
    backdrop.setAttribute("aria-pressed", String(frame.toggleAttribute("data-light")));
  });

  fullscreen.hidden = !workspace.requestFullscreen || !document.fullscreenEnabled;
  fullscreen.addEventListener("click", async () => {
    fullscreenStatus.textContent = "";
    try {
      if (document.fullscreenElement === workspace) await document.exitFullscreen();
      else await workspace.requestFullscreen();
    } catch {
      fullscreenStatus.textContent = "Полноэкранный режим недоступен.";
    }
  });
  workspace.addEventListener("fullscreenchange", () => {
    const label = document.fullscreenElement === workspace ? "Выйти из полноэкранного режима" : "На весь экран";
    fullscreen.setAttribute("aria-label", label);
    fullscreen.title = label;
    setPan(panX, panY);
  });

  previous.addEventListener("click", () => void selectView(wanted - 1));
  next.addEventListener("click", () => void selectView(wanted + 1));
  retry.addEventListener("click", () => void selectView(wanted));
  thumbnails.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const i = (wanted + step + views.length) % views.length;
    event.preventDefault();
    thumbButtons[i].focus();
    void selectView(i);
  });
  setZoom(100);
  void selectView(0);
  return panel;
}
