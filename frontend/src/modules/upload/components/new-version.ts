import { createAndSavePreview, renderPreview, showViewer } from "@modules/catalog/index";
import { dialogButton } from "@shared/ui/dialog";
import { h } from "@shared/ui/dom";
import { createInput, errorText, field } from "@shared/ui/form";
import { DuplicateModelError, inspectUpload, uploadModel, uploadVersion, type UploadAnalysis } from "../api";

import { prepareFilePreview } from "./file-preview";
import { formatBytes, formatNumber } from "@shared/ui/format";
import { getModelView, type ModelCard } from "@modules/catalog/api";

async function silhouetteOverlap(left: Blob, right: Blob): Promise<number> {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  async function pixels(image: Blob): Promise<Uint8ClampedArray> {
    const bitmap = await createImageBitmap(image);
    context.clearRect(0, 0, size, size);
    context.drawImage(bitmap, 0, 0, size, size);
    bitmap.close();
    return context.getImageData(0, 0, size, size).data;
  }
  const a = await pixels(left);
  const b = await pixels(right);
  let union = 0;
  let common = 0;
  for (let i = 3; i < a.length; i += 4) {
    const inA = a[i] > 127;
    const inB = b[i] > 127;
    if (inA || inB) union++;
    if (inA && inB) common++;
  }
  return union ? common / union : 1;
}

export function openNewVersionDialog(teamId: number, card: ModelCard): void {
  const modelId = card.id;
  const fileInput = createInput({ type: "file", accept: ".obj,.stl,.ply,.gltf,.glb,.zip" });
  const commentInput = h("textarea", { class: "history-textarea", rows: "4", maxlength: "500",
    required: "", placeholder: "Например, исправлена геометрия, обновлены материалы…" }) as HTMLTextAreaElement;
  const errorBox = h("div", { class: "err-text", role: "alert" });
  const statusBox = h("div", { class: "hint", role: "status" });

  const picker = h("button", { class: "btn version-drop", type: "button" },
    h("strong", {}, "Перетащите файл сюда"), h("span", { class: "muted" }, "или выберите с компьютера"),
    h("span", { class: "version-drop-label" }, "Выбрать файл"));
  const limits = h("span", { class: "muted" }, "OBJ, STL, PLY, glTF, GLB, ZIP · до 100 МиБ");
  picker.append(limits);
  const syncSubmit = () => sendButton.toggleAttribute("disabled", busy || !analysis || !commentInput.value.trim());
  const stage = h("div", { class: "viewer version-preview", hidden: "" });
  const modes = h("div", { class: "viewer-tools" });
  stage.append(modes);
  const stats = h("p", { class: "muted" });
  const warning = h("p", { class: "note warn", hidden: "", role: "status" });
  let selected: File | undefined;
  let analysis: UploadAnalysis | undefined;
  let controller: AbortController | undefined;
  let release: (() => void) | undefined;
  let scene: Awaited<ReturnType<typeof showViewer>> | undefined;
  let busy = false;

  function clearPreview(): void {
    controller?.abort();
    scene?.close();
    scene = undefined;
    release?.();
    release = undefined;
    stage.hidden = true;
  }

  async function select(file?: File): Promise<void> {
    if (!file || busy) return;
    clearPreview();
    selected = file;
    analysis = undefined;
    warning.hidden = true;
    separate.hidden = true;
    sendButton.setAttribute("disabled", "");
    errorBox.textContent = "";
    picker.replaceChildren(h("strong", {}, file.name), h("span", { class: "version-drop-label" }, "Заменить файл"), limits);
    stats.textContent = formatBytes(file.size);
    const signal = (controller = new AbortController()).signal;
    statusBox.textContent = "Проверяем файл…";
    let changed = false;
    try {
      const result = await inspectUpload(teamId, file, signal);
      signal.throwIfAborted();
      analysis = result;
      stats.textContent = `${result.format} · ${formatBytes(file.size)} · ${formatNumber(result.triangles)} треуг. · ${result.textures} текстур`;
      const dimensions = (values: number[]) => [...values].sort((a, b) => b - a);
      const old = dimensions(card.catalogSize);
      const next = dimensions(result.size);
      changed = old[0] > 0 && next[0] > 0 && (
        Math.max(old[0] / next[0], next[0] / old[0]) > 4 ||
        old.some((value, i) => Math.abs(value / old[0] - next[i] / next[0]) > 0.3)
      );
      const assets = await prepareFilePreview(file, result, signal);
      if (signal.aborted) { assets.release(); return; }
      release = assets.release;
      const view = { ...assets.view, orientation: result.orientation };
      if (!changed) {
        try {
          const current = await getModelView(teamId, modelId, card.currentVersionId);
          signal.throwIfAborted();
          const before = await renderPreview(current, { signal, warn: () => {} });
          const after = await renderPreview(view, { signal, warn: () => {} });
          if (before && after) changed = await silhouetteOverlap(before, after) < 0.45;
        } catch {
          signal.throwIfAborted();
        }
      }
      signal.throwIfAborted();
      warning.hidden = !changed;
      separate.hidden = !changed;
      warning.textContent = "Габариты, пропорции или силуэт заметно отличаются от текущей версии.";
      sendButton.textContent = changed ? "Подтвердить изменение" : "Загрузить версию";
      syncSubmit();
      stage.hidden = false;
      const instance = await showViewer(stage, modes, { ...assets.view, orientation: result.orientation }, "normal", { signal, warn: (message) => { errorBox.textContent = message; } });
      if (signal.aborted) { instance.close(); return; }
      scene = instance;
    } catch (error) {
      if (!signal.aborted) {
        errorBox.textContent = analysis ? "Предпросмотр недоступен" : errorText(error);
        if (analysis) {
          warning.hidden = !changed;
          separate.hidden = !changed;
          warning.textContent = "Габариты или пропорции заметно отличаются от текущей версии.";
          sendButton.textContent = changed ? "Подтвердить изменение" : "Загрузить версию";
          syncSubmit();
        }
      }
    } finally {
      if (!signal.aborted && !busy) statusBox.textContent = "";
    }
  }

  const makeCurrent = h("input", { type: "checkbox", role: "switch", checked: "", "aria-describedby": "version-current-description" }) as HTMLInputElement;
  const explanation = h("p", { id: "version-current-description", class: "muted" });
  const explain = () => {
    explanation.textContent = makeCurrent.checked
      ? "Новая версия станет текущей. Каталог обновит превью, характеристики и автоматические теги."
      : "Новая версия сохранится в истории. В каталоге останется текущая версия.";
  };
  makeCurrent.onchange = explain;
  explain();
  async function send(asSeparate = false): Promise<void> {
    errorBox.textContent = "";
    if (busy) return;
    const file = selected;
    if (!file) {
      errorBox.textContent = "Выберите файл модели";
      return;
    }

    if (!analysis) return;
    if (!asSeparate && !commentInput.value.trim()) {
      errorBox.textContent = "Укажите, что изменилось";
      commentInput.focus();
      return;
    }
    busy = true;
    sendButton.setAttribute("disabled", "");
    separate.setAttribute("disabled", "");
    try {
      const progress = (percent: number) => {
        statusBox.textContent =
          percent < 100 ? `Загрузка файла: ${percent} %` : "Система разбирает модель…";
      };
      if (asSeparate) {
        const name = window.prompt("Название отдельной модели", file.name.replace(/\.[^.]+$/, ""));
        if (!name?.trim()) return;
        const created = await uploadModel(teamId, file, { name, visibility: "private", description: "", tags: "", collectionIds: [] }, progress);
        await createAndSavePreview(teamId, created.modelId, created.versionId);
        location.href = `/pages/model.html?id=${created.modelId}`;
        return;
      }
      const publish = makeCurrent.checked;
      const { versionId } = await uploadVersion(teamId, modelId, file, commentInput.value, publish, progress);
      statusBox.textContent = "Создаём картинку-превью…";
      await createAndSavePreview(teamId, modelId, versionId);
      const url = new URL(location.href);
      if (publish) url.searchParams.delete("version");
      else url.searchParams.set("version", String(versionId));
      url.searchParams.delete("result");
      url.hash = "versions";
      location.href = url.href;
    } catch (error) {
      statusBox.textContent = "";
      syncSubmit();
      if (error instanceof DuplicateModelError) {
        errorBox.textContent = `Точно такой же файл уже есть: модель «${error.duplicate.name}»`;
      } else {
        errorBox.textContent = errorText(error);
      }
    } finally {
      busy = false;
      syncSubmit();
      separate.removeAttribute("disabled");
    }
  }

  const current = card.versions.find(version => version.id === card.currentVersionId);
  const content = h("div", { class: "history-dialog" },
    h("div", { class: "version-upload-model" }, h("strong", {}, card.name),
      h("div", { class: "muted" }, `Текущая версия v${card.currentVersionNumber} · ${current?.format ?? card.current.format}`)),
    h("strong", {}, "Файл новой версии"),
    fileInput, picker, stats, stage, warning,
    field("Что изменилось? *", commentInput, "Комментарий увидят участники команды."),
    h("div", { class: "version-publish" },
      h("label", {}, h("strong", {}, "Сделать версию текущей"), makeCurrent), explanation),
    errorBox, statusBox,
  );

  const sendButton = dialogButton("Загрузить версию", "btn primary", () => void send());
  sendButton.setAttribute("disabled", "");
  commentInput.oninput = syncSubmit;
  const separate = dialogButton("Создать личную модель", "btn", () => void send(true));
  separate.hidden = true;
  fileInput.hidden = true;
  picker.onclick = () => fileInput.click();
  fileInput.onchange = () => void select(fileInput.files?.[0]);
  picker.ondragover = (event) => event.preventDefault();
  picker.ondrop = (event) => {
    event.preventDefault();
    void select(event.dataTransfer?.files[0]);
  };
  const dialog = h("dialog", { class: "dialog native-confirm version-upload", "aria-label": "Новая версия модели" }) as HTMLDialogElement;
  const closeIcon = dialogButton("×", "btn history-action", () => { if (!busy) dialog.close(); });
  closeIcon.setAttribute("aria-label", "Закрыть");
  dialog.append(h("header", { class: "history-head" }, h("div", {},
    h("h2", {}, "Новая версия модели"),
    h("p", { class: "muted" }, `Будет создана версия v${card.nextVersionNumber}`)), closeIcon), content,
    h("div", { class: "form-actions" }, dialogButton("Отмена", "btn", () => { if (!busy) dialog.close(); }), separate, sendButton));
  dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  const opener = document.activeElement;
  dialog.addEventListener("close", () => { clearPreview(); dialog.remove(); if (opener instanceof HTMLElement) opener.focus(); }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
