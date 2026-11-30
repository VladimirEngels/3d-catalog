import { h } from "./dom";
import "./compact-controls.css";

export function segments<T extends string>(
  label: string, options: { value: T; label: string; icon?: () => Element }[],
  initial: T | null, onChange: (value: T | null) => void, optional = false,
) {
  const control = h("div", { class: "compact-segments", role: "group", "aria-label": label });
  const buttons = options.map(({ value, label, icon }) => {
    const button = h("button", { type: "button", "aria-pressed": "false" }, icon?.() ?? null, label);
    button.addEventListener("click", () => {
      const next = optional && button.getAttribute("aria-pressed") === "true" ? null : value;
      select(next);
      onChange(next);
    });
    return button;
  });
  function select(value: T | null): void {
    buttons.forEach((button, index) => button.setAttribute("aria-pressed", String(options[index].value === value)));
  }
  control.append(...buttons);
  select(initial);
  return { control, select };
}

export function rangeFields(
  labels: [string, string], values: [string, string], validate: (from: string, to: string) => string,
  update: (from: string, to: string) => void, mode: "numeric" | "decimal", unit?: "%",
) {
  const fields = labels.map((label, index) => h("input", {
    "aria-label": label, inputmode: mode, value: values[index],
    placeholder: index === 0 ? "Минимум" : "Максимум",
  }) as HTMLInputElement);
  const error = h("p", { class: "compact-range-error", role: "status" });
  const bounds = fields.map((input) => h("div", { class: "filter-range-bound" }, input,
    unit ? h("span", { class: "filter-range-unit", "aria-hidden": "true" }, unit) : null));
  const group = h("div", { class: "filter-range" },
    bounds[0], h("span", { "aria-hidden": "true" }, "–"), bounds[1]);
  const element = h("div", {}, group, error);
  function set(from: string, to: string): void {
    fields[0].value = from;
    fields[1].value = to;
    error.textContent = "";
    fields.forEach((field) => field.removeAttribute("aria-invalid"));
  }
  group.addEventListener("input", () => {
    const [from, to] = fields.map(({ value }) => value.trim());
    const message = validate(from, to);
    error.textContent = message;
    fields.forEach((field) => field.setAttribute("aria-invalid", String(Boolean(message))));
    if (!message) update(from, to);
  });
  return { element, set };
}
