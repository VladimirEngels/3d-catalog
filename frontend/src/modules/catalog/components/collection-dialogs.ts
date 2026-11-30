import { dialogButton, openDialog } from "@shared/ui/dialog";
import { h } from "@shared/ui/dom";
import { createInput, errorText, field } from "@shared/ui/form";
import { icon } from "@shared/ui/icons";
import { addModelsToCollection, createCollection, getCollections, type CollectionVisibility } from "../api";
import "./collection-dialogs.css";

function visibilityField(canShare: boolean, initial: CollectionVisibility): HTMLFieldSetElement {
  const group = h("fieldset", { class: "collection-visibility" }, h("legend", {}, "Кто может видеть коллекцию?")) as HTMLFieldSetElement;
  const options = [
    ["private", "Личная", "Только вы можете просматривать и изменять эту коллекцию.", "lock"],
    ["shared", "Общая", canShare ? "Доступна участникам рабочего пространства." : "Создавать общие коллекции могут участники с правом управления.", "users"],
  ] as const;
  for (const [value, label, description, symbol] of options) {
    const input = h("input", { type: "radio", name: "visibility", value }) as HTMLInputElement;
    input.checked = value === initial;
    input.disabled = value === "shared" && !canShare;
    const mark = icon(symbol);
    mark.setAttribute("aria-hidden", "true");
    group.append(h("label", {}, input, mark, h("span", {}, h("strong", {}, label), h("small", {}, description))));
  }
  return group;
}

export function openCreateCollectionDialog(
  teamId: number, canShare: boolean, initial: CollectionVisibility,
  onDone: (visibility: CollectionVisibility, id: number) => void,
): void {
  const name = createInput({ type: "text", required: "", maxlength: "100", placeholder: "Введите название" });
  const visibility = visibilityField(canShare, initial);
  const errorBox = h("div", { class: "err-text", role: "alert" });
  const form = h("form", { class: "collection-form" }, field("Название коллекции", name), visibility, errorBox);
  const save = h("button", { type: "submit", class: "btn primary", form: "new-collection-form" }, "Создать коллекцию") as HTMLButtonElement;
  form.id = "new-collection-form";
  const close = openDialog("Новая коллекция", form, [dialogButton("Отмена", "btn", () => close()), save]);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const value = visibility.querySelector<HTMLInputElement>("input:checked")!.value as CollectionVisibility;
    errorBox.textContent = "";
    save.disabled = true;
    try {
      const created = await createCollection(teamId, name.value, value);
      close();
      onDone(value, created.id);
    } catch (error) {
      errorBox.textContent = errorText(error);
    } finally {
      save.disabled = false;
    }
  });
  name.focus();
}

export function openNameDialog(
  title: string,
  buttonText: string,
  startValue: string,
  save: (name: string) => Promise<void>,
): void {
  const nameInput = createInput({ type: "text", maxlength: "100", value: startValue });
  const errorBox = h("div", { class: "err-text", role: "alert" });

  async function submit(): Promise<void> {
    errorBox.textContent = "";
    try {
      await save(nameInput.value);
      close();
    } catch (error) {
      errorBox.textContent = errorText(error);
    }
  }

  const form = h("form", {}, field("Название", nameInput), errorBox);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });

  const close = openDialog(title, form, [
    dialogButton("Отмена", "btn", () => close()),
    dialogButton(buttonText, "btn primary", submit),
  ]);
  nameInput.focus();
}

export async function openAddToCollectionDialog(
  teamId: number,
  modelIds: number[],
  onDone: () => void,
  canShare: boolean,
  privateModels = false,
): Promise<void> {
  canShare = canShare && !privateModels;
  let collections;
  try {
    collections = (await getCollections(teamId)).filter((collection) => collection.canManage && (!privateModels || collection.visibility === "private"));
  } catch (error) {
    const close = openDialog("Не удалось загрузить коллекции", h("p", {}, errorText(error)),
      [dialogButton("Закрыть", "btn", () => close())]);
    return;
  }

  const NEW_COLLECTION = "new";
  const select = h("select", {}) as HTMLSelectElement;
  for (const collection of collections) {
    select.append(h("option", { value: String(collection.id) },
      `${collection.name} · ${collection.visibility === "private" ? "личная" : "общая"}`));
  }
  select.append(h("option", { value: NEW_COLLECTION }, "+ Новая коллекция"));

  const nameInput = createInput({
    type: "text",
    maxlength: "100",
    placeholder: "Название новой коллекции",
  });
  const visibility = visibilityField(canShare, "private");
  const newFields = h("div", { class: "collection-form" }, field("Название", nameInput), visibility);
  newFields.hidden = collections.length > 0;
  select.addEventListener("change", () => {
    newFields.hidden = select.value !== NEW_COLLECTION;
  });

  const errorBox = h("div", { class: "err-text", role: "alert" });

  let saving = false;
  async function save(): Promise<void> {
    if (saving) return;
    saving = true;
    errorBox.textContent = "";
    try {
      if (select.value === NEW_COLLECTION) {
        const value = visibility.querySelector<HTMLInputElement>("input:checked")!.value as CollectionVisibility;
        const collection = await createCollection(teamId, nameInput.value, value);
        select.prepend(h("option", { value: String(collection.id) }, collection.name));
        select.value = String(collection.id);
        newFields.hidden = true;
      }
      const id = Number(select.value);
      await addModelsToCollection(teamId, id, modelIds);
      close();
      onDone();
    } catch (error) {
      errorBox.textContent = errorText(error);
    } finally {
      saving = false;
    }
  }

  const text =
    modelIds.length === 1
      ? "Одна модель может входить в несколько коллекций."
      : `Выбрано моделей: ${modelIds.length}.`;
  const content = h("div", {}, h("p", {}, text), field("Коллекция", select), newFields, errorBox);
  const close = openDialog("Добавить в коллекцию", content, [
    dialogButton("Отмена", "btn", () => close()),
    dialogButton("Добавить", "btn primary", save),
  ]);
}
