import { getCollections, openCreateCollectionDialog } from "@modules/catalog/index";
import type { Collection } from "@modules/catalog/api";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { icon } from "@shared/ui/icons";

const plural = new Intl.PluralRules("ru");
export function buildUploadCollections(teamId: number, onChange: () => void) {
  let collections: Collection[] = [];
  const ids = new Set<number>();
  const label = h("span", { class: "upload-collection-name" }, "Без коллекции");
  const button = h("button", { class: "upload-collection-button", id: "upload-collections-button",
    type: "button", popovertarget: "upload-collections-menu", "aria-label": "Выбрать коллекции" },
    icon("folders"), label, icon("down"));
  const menu = h("div", { class: "upload-collection-menu", id: "upload-collections-menu", popover: "auto",
    "aria-label": "Доступные коллекции" });
  const privateNote = h("p", { class: "muted upload-collection-note", hidden: "" },
    "Коллекция доступна только вам. Видимость самой модели в каталоге не изменяется.");
  const error = h("p", { role: "status", class: "upload-inline-error" });
  const none = h("button", { class: "upload-collection-option", type: "button" }, "Без коллекции");
  const create = h("button", { class: "upload-collection-option upload-collection-create", type: "button" }, icon("plus"), "Создать коллекцию");
  const checkboxes = new Map<number, HTMLInputElement>();
  function update(): void {
    const names = collections.filter((item) => ids.has(item.id)).map((item) => item.name);
    label.textContent = names.join(", ") || "Без коллекции";
    label.title = label.textContent;
    none.setAttribute("aria-pressed", String(!names.length));
    privateNote.hidden = !collections.some((item) => item.visibility === "private" && ids.has(item.id));
    onChange();
  }
  none.addEventListener("click", () => {
    ids.clear();
    for (const checkbox of checkboxes.values()) checkbox.checked = false;
    update();
    menu.hidePopover();
    button.focus();
  });
  create.addEventListener("click", () => {
    menu.hidePopover();
    openCreateCollectionDialog(teamId, true, "private", (_visibility, id) => void load(id));
  });
  async function load(newId?: number): Promise<void> {
    try {
      collections = (await getCollections(teamId)).filter((collection) => collection.canManage);
      if (newId !== undefined) ids.add(newId);
      for (const id of ids) if (!collections.some((collection) => collection.id === id)) ids.delete(id);
      checkboxes.clear();
      menu.replaceChildren(none);
      for (const [visibility, title, symbol] of [["shared", "Общие", "users"], ["private", "Личные", "lock"]] as const) {
        const items = collections.filter((collection) => collection.visibility === visibility);
        if (!items.length) continue;
        const group = h("fieldset", {}, h("legend", {}, icon(symbol), title));
        for (const item of items) {
          const input = h("input", { type: "checkbox" }) as HTMLInputElement;
          input.checked = ids.has(item.id);
          checkboxes.set(item.id, input);
          input.addEventListener("change", () => { if (input.checked) ids.add(item.id); else ids.delete(item.id); update(); });
          const number = plural.select(item.modelCount);
          const count = `${item.modelCount} ${number === "one" ? "модель" : number === "few" ? "модели" : "моделей"}`;
          group.append(h("label", { class: "upload-collection-option" }, input,
            h("span", { title: item.name }, item.name), h("small", {}, count)));
        }
        menu.append(group);
      }
      menu.append(create);
      error.textContent = "";
      update();
      if (newId !== undefined) button.focus();
    } catch (cause) {
      error.textContent = errorText(cause);
      const retry = h("button", { type: "button", class: "upload-collection-option" }, "Повторить загрузку списка");
      retry.addEventListener("click", () => void load(newId));
      menu.replaceChildren(none, retry, create);
    }
  }
  menu.append(none, create);
  return { ids, load, element: h("section", {},
    h("label", { class: "upload-field-title", for: button.id }, "Коллекции", h("small", {}, "Необязательно")),
    button, menu, privateNote, error) };
}
