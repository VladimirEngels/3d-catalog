import { h } from "@shared/ui/dom";
import { icon } from "@shared/ui/icons";
import type { ModelVisibility } from "../api";

export function modelVisibility(initial: ModelVisibility, editable: boolean, onChange: (value: ModelVisibility) => void) {
  let value = initial;
  const controls = h("div", { class: "segmented model-visibility-control", role: "group", "aria-label": "Доступ к модели" });
  const note = h("p", { class: "muted upload-collection-note", role: "status" });
  const options = [["shared", "users", "Общая"], ["private", "lock", "Личная"]] as const;
  const buttons = options.map(([visibility, symbol, label]) => {
    const button = h("button", { type: "button" }, icon(symbol), label) as HTMLButtonElement;
    button.disabled = !editable;
    button.addEventListener("click", () => {
      if (value === visibility) return;
      value = visibility;
      render();
      onChange(value);
    });
    return button;
  });
  function render() {
    buttons.forEach((button, index) => {
      const active = value === options[index][0];
      button.classList.toggle("on", active);
      button.setAttribute("aria-pressed", String(active));
    });
    note.textContent = editable
      ? value === "private" ? "Доступна только вам" : "Доступна участникам команды"
      : "Доступ к модели может изменить её автор.";
  }
  controls.append(...buttons);
  render();
  return {
    get value() { return value; },
    element: h("section", {}, h("p", { class: "upload-field-title" }, "Доступ к модели"), controls, note),
  };
}
