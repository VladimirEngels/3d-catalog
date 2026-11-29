import { h } from "@shared/ui/dom";
import { icon } from "@shared/ui/icons";

export function buildUploadTags(onChange: () => void, initial: { name: string; isAuto: boolean }[] = []) {
  const automatic = new Set(initial.filter((tag) => tag.isAuto).map((tag) => tag.name));
  const tags = new Set<string>();
  const input = h("input", { id: "upload-tag", type: "text", placeholder: "Введите тег…", autocomplete: "off" }) as HTMLInputElement;
  const list = h("div", { class: "upload-chips" });
  const error = h("p", { class: "upload-inline-error", role: "status" });
  const suggestions = h("section", { class: "upload-suggestions", hidden: "" });
  const addButton = h("button", { type: "button", class: "btn small" }, icon("plus"), "Добавить");

  function remove(tag: string, chip?: HTMLElement): void {
    tags.delete(tag);
    error.textContent = "";
    if (chip && !matchMedia("(prefers-reduced-motion: reduce)").matches && document.documentElement.dataset.motion !== "off") {
      const animation = chip.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: "forwards" });
      animation.onfinish = () => chip.remove();
      chip.inert = true;
    } else chip?.remove();
    onChange();
  }
  function add(values: string[]): string[] {
    const rejected: string[] = [];
    const long = "Тег должен быть не длиннее 50 символов";
    const limit = "Можно добавить до 20 тегов";
    let message = "";
    for (const value of values) {
      const tag = value.trim().toLowerCase();
      if (!tag || tags.has(tag) || automatic.has(tag)) continue;
      if (tag.length > 50 || tags.size === 20) {
        rejected.push(value);
        message = tag.length > 50 ? long : limit;
        continue;
      }
      tags.add(tag);
      const button = h("button", { type: "button", "aria-label": `Удалить тег «${tag}»` }, icon("close"));
      const chip = h("span", { class: "upload-chip", "data-tag": tag }, h("span", {}, tag), button);
      button.addEventListener("click", () => { input.focus(); remove(tag, chip); });
      list.append(chip);
    }
    error.textContent = message;
    onChange();
    return rejected;
  }
  function flush(): boolean {
    input.value = add(input.value.split(/[,\n]+/)).join(", ");
    onChange();
    return input.value.trim() === "";
  }
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      flush();
    } else if (event.key === "Backspace" && !input.value) {
      const last = Array.from(tags).at(-1);
      if (last) {
        event.preventDefault();
        const chip = Array.from(list.children).find((node) => node.getAttribute("data-tag") === last) as HTMLElement;
        remove(last, chip);
      }
    }
  });
  input.addEventListener("input", () => {
    if (input.value.includes(",")) flush();
    else onChange();
  });
  input.addEventListener("paste", (event) => {
    const value = event.clipboardData?.getData("text") ?? "";
    if (!/[,\n\r;]/.test(value)) return;
    event.preventDefault();
    input.value = add([input.value, ...value.split(/[,\n\r;]+/)]).join(", ");
    onChange();
  });
  addButton.addEventListener("click", () => { flush(); input.focus(); });
  function recommend(values: string[]): void {
    values = values.filter((tag) => !automatic.has(tag));
    suggestions.hidden = !values.length;
    const all = h("button", { type: "button", class: "btn link" }, "Добавить все");
    all.addEventListener("click", () => { add(values); input.focus(); });
    const controls = h("div", { class: "upload-suggestion-list" });
    for (const tag of values) {
      const button = h("button", { type: "button", class: "btn small" }, icon("plus"), tag);
      button.addEventListener("click", () => { add([tag]); input.focus(); });
      controls.append(button);
    }
    suggestions.replaceChildren(h("header", {}, h("strong", {}, "Рекомендуемые теги"), all), controls);
  }
  for (const tag of automatic) list.append(h("span", { class: "upload-chip upload-auto-tag", title: "Автоматический тег" },
    h("span", {}, tag), h("span", { class: "edit-sr-only" }, " (автоматический тег)")));
  function seed(): void { add(initial.filter((tag) => !tag.isAuto).map((tag) => tag.name)); }
  return {
    input, tags, flush, recommend, seed,
    element: h("section", { class: "upload-tags" },
      h("label", { class: "upload-field-title", for: "upload-tag" }, "Теги", h("small", {}, "Необязательно")),
      h("div", { class: "upload-tag-box" }, list, h("div", { class: "upload-tag-entry" }, input, addButton)),
      error, suggestions),
  };
}
