import { h } from "@shared/ui/dom";
import { anchorPopover } from "@shared/ui/popover";

const valid = /^#[\da-f]{6}$/i;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

function toHsv(hex: string, oldHue: number): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const high = Math.max(r, g, b);
  const diff = high - Math.min(r, g, b);
  if (!diff) return [oldHue, 0, high];
  const hue = high === r ? (g - b) / diff : high === g ? (b - r) / diff + 2 : (r - g) / diff + 4;
  return [(hue * 60 + 360) % 360, diff / high, high];
}

function toHex(hue: number, saturation: number, brightness: number): string {
  function channel(offset: number): string {
    const position = (offset + hue / 60) % 6;
    const value = brightness - brightness * saturation * Math.max(0, Math.min(position, 4 - position, 1));
    return Math.round(255 * value).toString(16).padStart(2, "0");
  }
  return "#" + channel(5) + channel(3) + channel(1);
}

export function settingsColor(label: string, initial: string, change: (value: string) => void) {
  let actual = initial;
  let [hue, saturation, brightness] = toHsv(initial, 0);
  const sample = h("button", { class: "settings-sample", type: "button", "aria-label": `Выбрать цвет «${label}»` });
  const hexInput = (name: string) => h("input", {
    type: "text", maxlength: "7", spellcheck: "false", autocomplete: "off", "aria-label": name,
  }) as HTMLInputElement;
  const field = hexInput(label + " HEX");
  const inside = hexInput("HEX в палитре " + label);
  const fieldError = h("p", { class: "settings-color-error", role: "status" });
  const pickerError = h("p", { class: "settings-color-error", role: "status" });
  const marker = h("span", { "aria-hidden": "true" });
  const area = h("button", { class: "settings-color-area", type: "button",
    "aria-label": "Насыщенность и яркость. Стрелки влево и вправо меняют насыщенность, вверх и вниз — яркость." }, marker);
  const angle = h("input", { type: "range", min: "0", max: "359", "aria-label": "Оттенок" }) as HTMLInputElement;
  const pickerSample = h("span", { class: "settings-sample", "aria-hidden": "true" });
  const panel = h("div", { class: "settings-color-picker", "aria-label": label },
    h("strong", {}, label), area, angle, h("div", { class: "settings-color-values" }, pickerSample, inside), pickerError);
  anchorPopover(sample, panel);

  function paint(): void {
    sample.style.backgroundColor = actual;
    pickerSample.style.backgroundColor = actual;
    area.style.setProperty("--hue", `hsl(${hue} 100% 50%)`);
    marker.style.left = `${saturation * 100}%`;
    marker.style.top = `${(1 - brightness) * 100}%`;
    angle.value = String(Math.round(hue) % 360);
    area.setAttribute("aria-description", `Насыщенность ${Math.round(saturation * 100)}%, яркость ${Math.round(brightness * 100)}%`);
  }
  function set(value: string): void {
    actual = value.toLowerCase();
    [hue, saturation, brightness] = toHsv(actual, hue);
    syncFields();
    paint();
  }
  function syncFields(): void {
    field.value = inside.value = actual.toUpperCase();
    fieldError.textContent = pickerError.textContent = "";
    field.removeAttribute("aria-invalid");
    inside.removeAttribute("aria-invalid");
  }
  function applyPicker(): void {
    actual = toHex(hue, saturation, brightness);
    syncFields();
    paint();
    change(actual);
  }
  for (const [input, error] of [[field, fieldError], [inside, pickerError]] as const) {
    input.addEventListener("input", () => {
      if (valid.test(input.value)) { set(input.value); change(actual); }
      else {
        input.setAttribute("aria-invalid", "true");
        error.textContent = "Введите HEX в формате #123ABC.";
      }
    });
  }
  function point(event: PointerEvent): void {
    const rect = area.getBoundingClientRect();
    saturation = clamp((event.clientX - rect.left) / rect.width);
    brightness = clamp(1 - (event.clientY - rect.top) / rect.height);
    applyPicker();
  }
  area.addEventListener("pointerdown", (event) => { area.setPointerCapture(event.pointerId); point(event); });
  area.addEventListener("pointermove", (event) => { if (area.hasPointerCapture(event.pointerId)) point(event); });
  area.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? .1 : .01;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") saturation = clamp(saturation + (event.key === "ArrowLeft" ? -step : step));
    else brightness = clamp(brightness + (event.key === "ArrowDown" ? -step : step));
    applyPicker();
  });
  angle.addEventListener("input", () => { hue = Number(angle.value); applyPicker(); });
  panel.addEventListener("beforetoggle", (event) => { if (event.newState === "open") inside.value = actual.toUpperCase(); });
  set(initial);
  return { element: h("div", { class: "settings-color-row" }, h("span", {}, label),
    h("div", { class: "settings-color-values" }, sample, field), fieldError), set };
}
