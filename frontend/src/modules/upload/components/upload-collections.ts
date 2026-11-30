import { getCollections, openCreateCollectionDialog } from "@modules/catalog/index";
import type { Collection, ModelVisibility } from "@modules/catalog/api";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { icon } from "@shared/ui/icons";

const plural = new Intl.PluralRules("ru");
export function buildUploadCollections(teamId: number, onChange: () => void, initial?: Pick<Collection, "id" | "name" | "visibility">[], visibility: ModelVisibility = "shared") {
  let collections: Pick<Collection, "id" | "name" | "visibility">[] = initial ?? [];
  let available: Collection[] = [];
  let loaded = false;
  const ids = new Set(initial?.map(({ id }) => id));
  const chips = h("div", { class: "upload-chips edit-collection-chips" });
  const label = h("span", { class: "upload-collection-name" }, "Без коллекции");
  const button = h("button", { class: "upload-collection-button", id: "upload-collections-button",
    type: "button", popovertarget: "upload-collections-menu", "aria-label": "Выбрать коллекции" },
    icon("folders"), label, icon("down"));
  const menu = h("div", { class: "upload-collection-menu", id: "upload-collections-menu", popover: "auto",
    "aria-label": "Доступные коллекции" });
  const privateNote = h("p", { class: "muted upload-collection-note", hidden: "" },
    "Коллекция доступна только вам. Видимость самой модели в каталоге не изменяется.");
  const notice = h("p", { role: "status", class: "muted upload-collection-note" });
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
    if (initial) chips.replaceChildren(...collections.filter((item) => ids.has(item.id)).map((item) => {
      const remove = h("button", { type: "button", "aria-label": `Убрать коллекцию «${item.name}»` }, icon("close"));
      remove.addEventListener("click", () => {
        ids.delete(item.id);
        const checkbox = checkboxes.get(item.id);
        if (checkbox) checkbox.checked = false;
        update();
        button.focus();
      });
      return h("span", { class: "upload-chip" }, icon(item.visibility === "private" ? "lock" : "users"), h("span", {}, item.name), remove);
    }));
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
    openCreateCollectionDialog(teamId, visibility !== "private", "private", (_visibility, id) => void load(id));
  });
  function renderOptions(): void {
    const filtered = available.filter((collection) => visibility === "shared" || collection.visibility === "private");
    if (loaded) collections = filtered;
    checkboxes.clear();
    menu.replaceChildren(none);
    for (const [visibility, title, symbol] of [["shared", "Общие", "users"], ["private", "Личные", "lock"]] as const) {
      const items = filtered.filter((collection) => collection.visibility === visibility);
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
    if (!initial) menu.append(create);
    update();
  }
  function setVisibility(next: ModelVisibility): void {
    visibility = next;
    let removed = false;
    if (next === "private") {
      for (const collection of collections) {
        if (collection.visibility === "shared") removed = ids.delete(collection.id) || removed;
      }
    }
    notice.textContent = removed ? "Общие коллекции исключены из выбора." : "";
    renderOptions();
  }
  async function load(newId?: number): Promise<void> {
    try {
      available = (await getCollections(teamId)).filter((collection) => collection.canManage);
      loaded = true;
      if (newId !== undefined) ids.add(newId);
      if (initial && [...ids].some((id) => !available.some((collection) => collection.id === id))) {
        error.textContent = "Список коллекций изменился. Откройте окно редактирования заново.";
        return;
      }
      for (const id of ids) if (!available.some((collection) => collection.id === id)) ids.delete(id);
      error.textContent = "";
      renderOptions();
      if (newId !== undefined) button.focus();
    } catch (cause) {
      error.textContent = errorText(cause);
      const retry = h("button", { type: "button", class: "upload-collection-option" }, "Повторить загрузку списка");
      retry.addEventListener("click", () => void load(newId));
      menu.replaceChildren(...(initial ? [retry] : [none, retry, create]));
    }
  }
  menu.append(...(initial ? [h("p", { class: "muted" }, "Загружаем коллекции…")] : [none, create]));
  return { ids, load, update, setVisibility, element: h("section", {},
    h("label", { class: "upload-field-title", for: button.id }, "Коллекции", h("small", {}, "Необязательно")),
    initial ? chips : null, button, menu, privateNote, notice, error) };
}
