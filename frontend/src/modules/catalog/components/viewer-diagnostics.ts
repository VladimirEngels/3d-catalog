import { getSourceReport } from "@modules/quality/index";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { formatNumber } from "@shared/ui/format";
import { icon } from "@shared/ui/icons";
import type { HighlightPoints } from "./viewer";
import "./viewer-diagnostics.css";

const explanations: Record<string, string> = {
  "Открытые рёбра": "Возможны отверстия или намеренно открытые поверхности.",
  "Треугольники нулевой площади": "Вершины совпадают или лежат на одной линии.",
  "Грани с несогласованным направлением": "Некоторые соседние грани могут быть перевёрнуты.",
  "Рёбра с более чем двумя гранями": "В этих местах к одному ребру примыкают три или больше граней.",
  "Треугольники без UV-координат": "На этих гранях нельзя разместить текстуру по UV-координатам.",
};

export function buildViewerDiagnostics(
  teamId: number, modelId: number, version: number, onWarnings: (warnings: string[]) => void,
  activate: (points: HighlightPoints) => Promise<boolean>, clear: () => void, focusArea: () => boolean,
) {
  const glyph = icon("box");
  glyph.setAttribute("aria-hidden", "true");
  const count = h("span", { class: "diagnostics-count" });
  const trigger = h("button", {
    type: "button", class: "diagnostics-trigger", "aria-expanded": "false", "aria-controls": "viewer-diagnostics",
  }, glyph, "Диагностика", count) as HTMLButtonElement;
  count.hidden = true;
  const close = h("button", { type: "button", class: "diagnostics-close", "aria-label": "Закрыть диагностику" }, icon("close"));
  const results = h("div", { class: "diagnostics-results", "aria-live": "polite" }, "Проверяем исходный файл…");
  const notice = h("p", { class: "diagnostics-notice", role: "status" });
  const toggle = h("button", {
    class: "diagnostics-switch", type: "button", role: "switch", "aria-checked": "false",
  }, "Подсветка в 3D", h("span", { "aria-hidden": "true" })) as HTMLButtonElement;
  const focus = h("button", { class: "btn small", type: "button" }, "Приблизить область") as HTMLButtonElement;
  const tools = h("div", { class: "diagnostics-tools" }, toggle, focus);
  tools.hidden = true;
  const panel = h("section", {
    id: "viewer-diagnostics", class: "diagnostics-panel", "aria-labelledby": "viewer-diagnostics-title", hidden: "",
  },
  h("header", {},
    h("div", {}, h("h2", { id: "viewer-diagnostics-title" }, "Диагностика модели"),
      h("p", { class: "muted" }, "Исходная версия v" + version)), close),
  h("div", { class: "diagnostics-body" }, results, tools, notice));

  let points: HighlightPoints | undefined;
  let active = false;
  let pending = false;
  let animation: Animation | undefined;
  function setActive(value: boolean): void {
    active = value;
    toggle.setAttribute("aria-checked", String(value));
    trigger.toggleAttribute("data-highlighted", value);
    if (!value) focus.textContent = "Приблизить область";
  }
  function reset(): void {
    if (active) clear();
    setActive(false);
    notice.textContent = "";
  }
  async function enable(zoom: boolean): Promise<void> {
    if (!points || pending) return;
    pending = true;
    toggle.setAttribute("aria-disabled", "true");
    focus.setAttribute("aria-disabled", "true");
    notice.textContent = active ? "" : "Подготавливаем подсветку…";
    try {
      if (!active) {
        const switched = await activate(points);
        setActive(true);
        notice.textContent = switched ? "Открыта исходная версия v" + version + "." : "";
      }
      if (zoom) focus.textContent = focusArea() ? "Вернуть прежний вид" : "Приблизить область";
    } catch (error) {
      notice.textContent = errorText(error);
    } finally {
      pending = false;
      toggle.removeAttribute("aria-disabled");
      focus.removeAttribute("aria-disabled");
    }
  }
  toggle.addEventListener("click", () => { if (active) reset(); else void enable(false); });
  focus.addEventListener("click", () => void enable(true));

  function onEscape(event: KeyboardEvent): void {
    if (event.key === "Escape" && !event.defaultPrevented) setOpen(false);
  }
  function setOpen(open: boolean): void {
    animation?.cancel();
    trigger.setAttribute("aria-expanded", String(open));
    panel.inert = !open;
    if (open) {
      panel.hidden = false;
      document.addEventListener("keydown", onEscape);
      close.focus({ preventScroll: true });
    } else {
      document.removeEventListener("keydown", onEscape);
      trigger.focus({ preventScroll: true });
    }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off") {
      panel.hidden = !open;
      return;
    }
    animation = panel.animate(open
      ? [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "translateY(0)" }]
      : [{ opacity: 1 }, { opacity: 0 }],
    { duration: open ? 200 : 150, easing: "ease-out" });
    if (!open) animation.onfinish = () => { panel.hidden = true; };
  }
  trigger.addEventListener("click", () => setOpen(trigger.getAttribute("aria-expanded") !== "true"));
  close.addEventListener("click", () => setOpen(false));

  async function load(): Promise<void> {
    results.textContent = "Проверяем исходный файл…";
    try {
      const report = await getSourceReport(teamId, modelId, version);
      if ("message" in report) {
        results.textContent = report.message;
        return;
      }
      onWarnings(report.warnings);
      if (!report.warnings.length) {
        results.textContent = "По выполненным проверкам проблем не найдено.";
        return;
      }
      trigger.dataset.warning = "";
      const warningIcon = icon("warning");
      warningIcon.setAttribute("aria-hidden", "true");
      trigger.firstElementChild?.replaceWith(warningIcon);
      const entries = report.warnings.map((warning) => {
        const match = /^(.+?): (\d+)(?:\. (.*))?$/.exec(warning);
        return match
          ? { title: match[1], count: Number(match[2]), detail: explanations[match[1]] ?? match[3] }
          : { title: warning, count: null, detail: undefined };
      });
      if (entries.every((entry) => entry.count !== null)) {
        count.textContent = "· " + formatNumber(entries.reduce((sum, entry) => sum + (entry.count ?? 0), 0));
        count.hidden = false;
      }
      results.replaceChildren(h("ul", {}, ...entries.map((entry) => h("li", {},
        h("div", { class: "diagnostics-issue" }, h("strong", {}, entry.title),
          entry.count === null ? null : h("span", {}, formatNumber(entry.count))),
        entry.detail ? h("p", { class: "muted" }, entry.detail) : null,
      ))));
      points = report.highlights;
      tools.hidden = !points?.boundary.length && !points?.zeroArea.length;
    } catch (error) {
      const retry = h("button", { class: "btn small", type: "button" }, "Повторить");
      retry.addEventListener("click", () => void load());
      results.replaceChildren(h("p", {}, errorText(error)), retry);
    }
  }
  void load();
  return { trigger, panel, reset, get pending() { return pending; } };
}
