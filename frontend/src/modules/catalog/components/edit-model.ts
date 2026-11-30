import { getWorkspaceTags } from "@modules/upload/api";
import { recommendTags } from "@modules/upload/components/tag-rules";
import { buildUploadCollections } from "@modules/upload/components/upload-collections";
import { buildUploadTags } from "@modules/upload/components/upload-tags";
import "@modules/upload/upload.css";
import { confirmAction } from "@shared/ui/dialog";
import { modelVisibility } from "./model-visibility";
import { h } from "@shared/ui/dom";
import { createInput, errorText, field } from "@shared/ui/form";
import { icon } from "@shared/ui/icons";
import { updateModel, type ModelCard } from "../api";
import "./edit-model.css";

type Metadata = Pick<ModelCard, "name" | "description" | "tags" | "collections" | "visibility">;

export function openEditDialog(teamId: number, model: ModelCard, onSaved: (metadata: Metadata) => void): void {
  const opener = document.activeElement as HTMLElement | null;
  const name = createInput({ type: "text", required: "", maxlength: "200", value: model.name });
  const description = h("textarea", { maxlength: "5000", rows: "3", placeholder: "Добавьте описание модели..." }) as HTMLTextAreaElement;
  description.value = model.description ?? "";
  const closeButton = h("button", { class: "edit-close", type: "button", "aria-label": "Закрыть" }, icon("close"));
  const cancel = h("button", { class: "btn", type: "button" }, "Отмена");
  const save = h("button", { class: "btn primary edit-save", type: "submit" }, "Сохранить изменения") as HTMLButtonElement;
  const error = h("p", { class: "edit-error", role: "alert" });
  const tags = buildUploadTags(sync, model.tags);
  tags.input.placeholder = "Добавить тег...";
  const collections = buildUploadCollections(teamId, sync, model.collections, model.visibility);
  const visibility = modelVisibility(model.visibility, model.canChangeVisibility, collections.setVisibility);
  const nameError = h("p", { class: "edit-error", id: "edit-name-error" });
  name.setAttribute("aria-describedby", nameError.id);
  const content = h("div", { class: "edit-content" },
    h("div", {}, field("Название", name), nameError),
    h("label", { class: "field" }, h("span", {}, "Описание", h("small", {}, "Необязательно")), description),
    tags.element, visibility.element, collections.element, error);
  const footer = h("footer", { class: "edit-footer" }, cancel, save);
  const form = h("form", { class: "edit-form" }, content, footer) as HTMLFormElement;
  const keep = h("button", { class: "btn primary", type: "button" }, "Продолжить редактирование");
  const discard = h("button", { class: "btn", type: "button" }, "Не сохранять");
  const confirmation = h("section", { class: "edit-confirmation", hidden: "" },
    h("h3", {}, "Закрыть без сохранения?"),
    h("p", { class: "muted" }, "Изменения будут потеряны."),
    h("div", { class: "edit-footer" }, discard, keep));
  const dialog = h("dialog", { class: "edit-model-dialog", "aria-labelledby": "edit-model-title" },
    h("header", { class: "edit-header" }, h("span", { class: "edit-model-icon", "aria-hidden": "true" }, icon("box")),
      h("h2", { id: "edit-model-title" }, "Изменить модель"), closeButton),
    form, confirmation) as HTMLDialogElement;

  const initialTags = model.tags.filter((tag) => !tag.isAuto).map((tag) => tag.name).sort().join("\n");
  const initialCollections = model.collections.map(({ id }) => id).sort((a, b) => a - b).join(",");
  const automatic = new Set(model.tags.filter(({ isAuto }) => isAuto).map(({ name }) => name));
  const collectionChanged = () => [...collections.ids].sort((a, b) => a - b).join(",") !== initialCollections;
  let saving = false;
  let closing = false;
  let nameEdited = false;
  let workspace: string[] = [];
  let recommendations = "";

  function dirty(): boolean {
    return name.value.trim() !== model.name || description.value.trim() !== (model.description ?? "") ||
      [...tags.tags].sort().join("\n") !== initialTags || Boolean(tags.input.value.trim()) || collectionChanged() || visibility.value !== model.visibility;
  }
  function sync(): void {
    const validName = Boolean(name.value.trim());
    const pending = new Set(tags.input.value.split(/[,\n]+/).map((tag) => tag.trim().toLowerCase())
      .filter((tag) => tag && !automatic.has(tag) && !tags.tags.has(tag)));
    nameError.textContent = nameEdited && !validName ? "Укажите название модели." : "";
    name.setAttribute("aria-invalid", String(nameEdited && !validName));
    save.disabled = saving || !validName || !dirty() || tags.tags.size + pending.size > 20 ||
      [...pending].some((tag) => tag.length > 50);
    const fileName = model.files.find((file) => !file.converted)?.name ?? "";
    const next = recommendTags({ hasSkeleton: model.current.hasSkeleton, textures: model.textures.length },
      name.value, fileName, workspace, [...automatic, ...tags.tags]);
    if (next.join("\n") !== recommendations) {
      recommendations = next.join("\n");
      tags.recommend(next);
    }
  }

  async function close(metadata?: Metadata): Promise<void> {
    if (closing) return;
    closing = true;
    dialog.dataset.closing = "";
    if (document.documentElement.dataset.motion !== "off" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
    }
    dialog.close();
    dialog.remove();
    if (metadata) onSaved(metadata);
    else opener?.focus({ preventScroll: true });
  }
  function requestClose(): void {
    if (saving || closing) return;
    if (dirty()) {
      form.hidden = true;
      confirmation.hidden = false;
      keep.focus();
    } else void close();
  }
  function resume(): void {
    confirmation.hidden = true;
    form.hidden = false;
    name.focus();
  }
  closeButton.addEventListener("click", requestClose);
  cancel.addEventListener("click", requestClose);
  keep.addEventListener("click", resume);
  discard.addEventListener("click", () => void close());
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (!confirmation.hidden) resume();
    else requestClose();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const controls = [...dialog.querySelectorAll<HTMLElement>("button:enabled, input:enabled, textarea:enabled")]
      .filter((control) => control.tabIndex >= 0 && control.getClientRects().length && !control.closest("[inert]"));
    const first = controls[0];
    const last = controls.at(-1);
    if (!first || !last) return;
    const focused = document.activeElement;
    if ((event.shiftKey ? focused === first : focused === last) || !dialog.contains(focused)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });
  let backdropPress = false;
  const onBackdrop = (event: MouseEvent) => {
    const rect = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom);
  };
  dialog.addEventListener("pointerdown", (event) => { backdropPress = onBackdrop(event); });
  dialog.addEventListener("click", (event) => { if (backdropPress && onBackdrop(event)) requestClose(); });
  name.addEventListener("input", () => { nameEdited = true; sync(); });
  description.addEventListener("input", sync);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || closing || !name.value.trim() || !tags.flush() || !dirty()) return;
    const changed = visibility.value !== model.visibility;
    if (changed) {
      const personal = visibility.value === "private";
      const confirmed = await confirmAction(personal ? "Сделать модель личной?" : "Сделать модель общей?",
        personal ? "Другие участники потеряют доступ к модели, её версиям и результатам. Модель будет исключена из несовместимых коллекций."
          : "Участники команды получат доступ к модели, её версиям и результатам.",
        personal ? "Сделать личной" : "Сделать общей");
      if (!confirmed) return;
    }
    const changes = { name: name.value.trim(), description: description.value, tags: [...tags.tags],
      collectionIds: collectionChanged() ? [...collections.ids] : undefined,
      visibility: changed ? visibility.value : undefined,
      previousVisibility: changed ? model.visibility : undefined,
      confirmVisibility: changed };
    saving = true;
    content.inert = true;
    save.textContent = "Сохраняем…";
    save.setAttribute("aria-busy", "true");
    error.textContent = "";
    sync();
    try {
      await close(await updateModel(teamId, model.id, changes));
    } catch (cause) {
      saving = false;
      content.inert = false;
      save.textContent = "Сохранить изменения";
      save.removeAttribute("aria-busy");
      error.textContent = errorText(cause);
      sync();
      save.focus();
    }
  });
  tags.seed();
  collections.update();
  document.body.append(dialog);
  dialog.showModal();
  name.focus();
  void collections.load();
  void getWorkspaceTags(teamId).then((values) => { if (dialog.open) { workspace = values; sync(); } }).catch(() => {});
}
