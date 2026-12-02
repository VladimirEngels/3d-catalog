import { createAndSavePreview, showViewer } from "@modules/catalog/index";
import { modelVisibility } from "@modules/catalog/components/model-visibility";
import { can, getSession } from "@shared/session";
import { dialogButton, openDialog } from "@shared/ui/dialog";
import { h } from "@shared/ui/dom";
import { createInput, errorText, field } from "@shared/ui/form";
import { formatBytes, formatDate, formatNumber } from "@shared/ui/format";
import { icon } from "@shared/ui/icons";
import { mountLayout } from "@shared/ui/layout";
import { DuplicateModelError, getWorkspaceTags, inspectUpload, uploadModel, type DuplicateModel, type UploadAnalysis } from "../api";
import { prepareFilePreview } from "../components/file-preview";
import { recommendTags } from "../components/tag-rules";
import { buildUploadCollections } from "../components/upload-collections";
import { buildUploadTags } from "../components/upload-tags";
import "../upload.css";

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ["obj", "stl", "ply", "gltf", "glb", "zip"];
const main = await mountLayout("catalog");
const session = await getSession();
if (!can(session, "upload")) {
  location.href = "/pages/catalog.html";
  await new Promise(() => {});
}

const team = session.team!;
type Phase = "empty" | "checking" | "preparing" | "ready" | "invalid" | "sending" | "saved";
let phase: Phase = "empty";
let selectedFile: File | null = null;
let analysis: UploadAnalysis | undefined;
let task: AbortController | undefined;
let scene: Awaited<ReturnType<typeof showViewer>> | undefined;
let nameWasEdited = false;
let workspaceTags: string[] = [];
let nameTimer = 0;
const nameInput = createInput({ type: "text", required: "", maxlength: "200", placeholder: "Название модели" });
const initialComment = h("textarea", { maxlength: "500", rows: "2", placeholder: "Что важно знать о первой версии" }) as HTMLTextAreaElement;
const description = h("textarea", { maxlength: "5000", rows: "2", placeholder: "Назначение и особенности модели" }) as HTMLTextAreaElement;
const tags = buildUploadTags(updateMetadata);
const collections = buildUploadCollections(team.teamId, updateMetadata);
const visibility = modelVisibility("shared", true, collections.setVisibility);
const submit = h("button", { class: "btn primary", type: "submit" }, "Добавить в каталог") as HTMLButtonElement;
const saveError = h("p", { class: "upload-inline-error", role: "alert" });
const progress = h("progress", { max: "100", hidden: "", "aria-label": "Отправка файла" }) as HTMLProgressElement;
const input = h("input", { type: "file", hidden: "", accept: ALLOWED_EXTENSIONS.map((suffix) => "." + suffix).join(",") }) as HTMLInputElement;
const choose = h("button", { type: "button", class: "btn" }, "Выбрать файл");
const replace = h("button", { type: "button", class: "btn upload-replace" }, "Заменить файл");
const remove = h("button", { type: "button", class: "btn small", "aria-label": "Убрать файл" }, icon("close"));
const dropTitle = h("strong", {}, "Перетащите 3D-модель сюда");
const dropzone = h("div", { class: "upload-dropzone" }, icon("upload"), dropTitle,
  h("p", {}, "или выберите файл на компьютере"), choose,
  h("div", { class: "upload-formats" }, "OBJ · STL · PLY · glTF · GLB · ZIP", h("span", {}, "До 100 МБ")),
  h("p", { class: "upload-zip" }, "Для отдельных материалов и текстур используйте ZIP."));
const fileName = h("strong");
const fileInfo = h("span", { class: "muted" });
const fileStatus = h("p", { class: "upload-file-status", role: "status" });
const fileCard = h("div", { class: "upload-file", hidden: "" },
  h("div", { class: "upload-file-line" }, icon("log"), h("div", {}, fileName, fileInfo), remove),
  fileStatus, progress, replace);
const modes = h("div", { class: "viewer-tools", role: "group", "aria-label": "Режим предпросмотра" });
const reset = h("button", { type: "button", class: "btn small upload-scene-action", title: "Сбросить вид", "aria-label": "Сбросить вид" }, icon("jobs"));
const full = h("button", { type: "button", class: "btn small upload-scene-action", title: "На весь экран", "aria-label": "На весь экран" }, icon("expand"));
const sceneActions = h("div", { class: "upload-scene-actions", hidden: "" }, reset, full);
const stage = h("div", { class: "viewer upload-stage" }, modes, sceneActions);
stage.hidden = true;
full.hidden = !document.fullscreenEnabled || !stage.requestFullscreen;
reset.addEventListener("click", () => scene?.reset?.());
full.addEventListener("click", async () => {
  try {
    if (document.fullscreenElement === stage) await document.exitFullscreen();
    else await stage.requestFullscreen();
  } catch {
    setStatus("Полноэкранный режим недоступен", "warn");
  }
});
stage.addEventListener("fullscreenchange", () => {
  const label = document.fullscreenElement === stage ? "Выйти из полноэкранного режима" : "На весь экран";
  full.title = label;
  full.setAttribute("aria-label", label);
});

const stats = h("section", { class: "upload-panel upload-stats", hidden: "" });
const preview = h("section", { class: "upload-panel upload-preview" },
  h("h2", {}, "Предпросмотр"),
  h("div", { class: "upload-viewport" }, dropzone, stage), input, fileCard);
const cancel = h("a", { class: "btn upload-cancel", href: "/pages/catalog.html" }, "Отмена");
const details = h("section", { class: "upload-panel upload-details" },
  h("h2", {}, "Информация о модели"),
  field("Название", nameInput), field("Описание", description, undefined, "необязательно"),
  field("Комментарий к первой версии", initialComment, undefined, "необязательно"),
  tags.element, visibility.element, collections.element, saveError, h("div", { class: "upload-actions" }, submit, cancel));
const form = h("form", { class: "upload-form" }, h("div", { class: "upload-left" }, preview, stats), details);
main.append(h("div", { class: "upload-workspace" },
  h("div", { class: "crumbs" }, h("a", { href: "/pages/catalog.html" }, "Каталог"), " / Добавить модель"),
  h("header", { class: "upload-heading" }, h("h1", {}, "Добавить модель"), h("p", { class: "muted" }, team.teamName)), form));

function setStatus(text: string, tone = "neutral"): void {
  fileStatus.textContent = text;
  fileStatus.dataset.tone = tone;
}
function setPhase(value: Phase): void {
  phase = value;
  fileCard.dataset.phase = value;
  const busy = value === "sending" || value === "saved";
  [replace, remove, choose].forEach((control) => (control as HTMLButtonElement).disabled = busy);
  updateMetadata();
}
function warnUnload(event: BeforeUnloadEvent): void {
  event.preventDefault();
  event.returnValue = "";
}
function updateMetadata(): void {
  submit.disabled = phase !== "ready" || !nameInput.value.trim();
  clearTimeout(nameTimer);
  nameTimer = window.setTimeout(() => {
    tags.recommend(recommendTags(analysis, nameInput.value, selectedFile?.name ?? "", workspaceTags, tags.tags));
  }, 140);
  const dirty = phase !== "saved" && Boolean(selectedFile || nameInput.value || description.value || initialComment.value || tags.tags.size ||
    tags.input.value || collections.ids.size || visibility.value !== "shared");
  if (dirty) window.addEventListener("beforeunload", warnUnload);
  else window.removeEventListener("beforeunload", warnUnload);
}
nameInput.addEventListener("input", () => { nameWasEdited = true; updateMetadata(); });
description.addEventListener("input", updateMetadata);
initialComment.addEventListener("input", updateMetadata);

function extension(file: File): string { return file.name.match(/\.([^.]+)$/)?.[1].toLowerCase() ?? ""; }
function resetScene(): void {
  task?.abort();
  scene?.close();
  scene = undefined;
  modes.replaceChildren();
  stage.hidden = true;
  sceneActions.hidden = true;
  dropzone.hidden = false;
  stats.hidden = true;
  analysis = undefined;
}
function clearFile(): void {
  resetScene();
  selectedFile = null;
  if (!nameWasEdited) nameInput.value = "";
  input.value = "";
  fileCard.hidden = true;
  saveError.textContent = "";
  setPhase("empty");
  choose.focus();
}
function displayStats(data: UploadAnalysis, file: File): void {
  const lines = [
    ["Формат", data.format], ["Размер файла", formatBytes(file.size)],
    ["Треугольники", formatNumber(data.triangles)], ["Вершины", formatNumber(data.vertices)],
    ["Материалы", formatNumber(data.materials)], ["Текстуры", formatNumber(data.textures)],
    ["Скелет", data.hasSkeleton ? "Есть" : "Нет"], ["Габариты", data.size.map((n) => formatNumber(Number(n.toPrecision(5)))).join(" × ")],
  ];
  if (data.hasAnimations !== undefined) lines.splice(7, 0, ["Анимации", data.hasAnimations ? "Есть" : "Нет"]);
  stats.replaceChildren(h("h2", {}, "Характеристики модели"),
    h("dl", {}, ...lines.flatMap(([label, value]) => [h("dt", {}, label), h("dd", {}, value)])));
  stats.hidden = false;
}

async function selectFile(file: File): Promise<void> {
  if (phase === "sending" || phase === "saved") return;
  resetScene();
  const controller = new AbortController();
  task = controller;
  const { signal } = controller;
  selectedFile = file;
  fileCard.hidden = false;
  fileName.textContent = file.name;
  fileName.title = file.name;
  fileInfo.textContent = [extension(file).toUpperCase(), formatBytes(file.size)].filter(Boolean).join(" · ");
  saveError.textContent = "";
  progress.hidden = true;
  const problem = !ALLOWED_EXTENSIONS.includes(extension(file)) ? "Этот формат не поддерживается"
    : file.size > MAX_FILE_BYTES ? "Файл больше 100 МБ" : !file.size ? "Файл пустой" : "";
  if (problem) {
    if (!nameWasEdited) nameInput.value = "";
    setStatus(problem + ". Выберите другой файл.", "error");
    setPhase("invalid");
    return;
  }
  if (!nameWasEdited) nameInput.value = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 200);
  setPhase("checking");
  setStatus("Проверяем файл…");
  try {
    const result = await inspectUpload(team.teamId, file, signal);
    if (signal.aborted) return;
    analysis = result;
  } catch (error) {
    if (signal.aborted) return;
    setStatus(errorText(error), "error");
    setPhase("invalid");
    return;
  }
  displayStats(analysis, file);
  setPhase("preparing");
  setStatus("Подготавливаем 3D-предпросмотр…");
  try {
    const assets = await prepareFilePreview(file, analysis, signal);
    try {
      if (signal.aborted) return;
      stage.hidden = false;
      dropzone.hidden = true;
      let warning = "";
      const instance = await showViewer(stage, modes, { ...assets.view, orientation: analysis.orientation }, "normal", { signal, warn: (text) => { warning ||= text; } });
      if (signal.aborted) { instance.close(); return; }
      scene = instance;
      sceneActions.hidden = false;
      setStatus(warning ? `${warning}. Файл можно добавить в каталог.` : "Файл готов к добавлению", warning ? "warn" : "ok");
    } finally {
      assets.release();
    }
  } catch (error) {
    if (signal.aborted) return;
    stage.hidden = true;
    dropzone.hidden = false;
    const text = error instanceof Error && /^(Ресурс модели|Архив слишком|Не удалось распаковать|В архиве)/.test(error.message)
      ? error.message : "Не удалось показать модель в браузере";
    setStatus(text + ". Файл можно добавить в каталог.", "warn");
  }
  setPhase("ready");
}
for (const control of [choose, replace]) control.addEventListener("click", () => input.click());
remove.addEventListener("click", clearFile);
input.addEventListener("change", () => {
  const file = input.files?.[0];
  input.value = "";
  if (file) void selectFile(file);
});

let dragDepth = 0;
function paintDrag(active: boolean): void {
  preview.toggleAttribute("data-dragging", active);
  dropTitle.textContent = active ? "Отпустите файл" : "Перетащите 3D-модель сюда";
}
preview.addEventListener("dragenter", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  dragDepth++;
  paintDrag(true);
});
preview.addEventListener("dragover", (event) => {
  if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
});
preview.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) paintDrag(false);
});
preview.addEventListener("drop", (event) => {
  event.preventDefault();
  dragDepth = 0;
  paintDrag(false);
  const file = event.dataTransfer?.files[0];
  if (file) void selectFile(file);
});

function showDuplicateDialog(duplicate: DuplicateModel): void {
  const preview = duplicate.hasPreview
    ? h("img", { src: `/api/teams/${team.teamId}/models/${duplicate.id}/preview`, alt: "" })
    : icon("box");

  const content = h(
    "div",
    {},
    h(
      "p",
      {},
      `Точно такой же файл уже добавлен в команду «${team.teamName}», поэтому второй раз он не сохраняется.`,
    ),
    h(
      "div",
      { class: "dup" },
      h("div", { class: "preview" }, preview),
      h(
        "div",
        { class: "dup-info" },
        h("div", { class: "tile-title" }, duplicate.name),
        h(
          "div",
          { class: "tile-meta" },
          h("span", { class: "badge" }, duplicate.format),
          `${formatNumber(duplicate.triangles)} треуг.`,
        ),
        h(
          "div",
          { class: "tag" },
          `Добавил(а) ${duplicate.authorName} · ${formatDate(duplicate.createdAt)}`,
        ),
      ),
    ),
  );

  const close = openDialog("Эта модель уже есть в каталоге", content, [
    dialogButton("Выбрать другой файл", "btn", () => {
      close();
      clearFile();
    }),
    dialogButton("Открыть карточку", "btn primary", () => {
      location.href = `/pages/model.html?id=${duplicate.id}`;
    }),
  ]);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedFile || phase !== "ready" || !nameInput.value.trim() || !tags.flush()) return;
  setPhase("sending");
  saveError.textContent = "";
  progress.hidden = false;
  progress.removeAttribute("value");
  setStatus("Отправляем файл…");
  try {
    const result = await uploadModel(team.teamId, selectedFile, {
      name: nameInput.value.trim(), description: description.value, comment: initialComment.value.trim(), tags: [...tags.tags].join(","),
      collectionIds: [...collections.ids], visibility: visibility.value,
    }, (percent) => {
      if (percent < 100) {
        progress.value = percent;
        setStatus(`Отправка файла · ${percent} %`);
      } else {
        progress.removeAttribute("value");
        setStatus("Файл передан. Сохраняем модель…");
      }
    });
    progress.hidden = true;
    setPhase("saved");
    setStatus("Модель добавлена в каталог", "ok");
    await createAndSavePreview(team.teamId, result.modelId, result.versionId);
    location.href = `/pages/model.html?id=${result.modelId}`;
  } catch (error) {
    progress.hidden = true;
    setStatus("Файл готов к повторной отправке", "warn");
    setPhase("ready");
    if (error instanceof DuplicateModelError) showDuplicateDialog(error.duplicate);
    else saveError.textContent = errorText(error);
  }
});

window.addEventListener("pagehide", (event) => { if (!event.persisted) resetScene(); });
setPhase("empty");
void collections.load();
void getWorkspaceTags(team.teamId).then((all) => { workspaceTags = all; updateMetadata(); }).catch(() => {});
