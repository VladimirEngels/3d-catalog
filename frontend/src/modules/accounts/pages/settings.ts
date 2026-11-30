import { confirmAction } from "@shared/ui/dialog";
import { getSession } from "@shared/session";
import { readSettings, type Colors, type SiteSettings } from "@shared/settings";
import { segments } from "@shared/ui/compact-controls";
import { h } from "@shared/ui/dom";
import { icon, type IconName } from "@shared/ui/icons";
import { mountLayout } from "@shared/ui/layout";
import { settingsColor } from "../components/settings-color";
import "../settings.css";

const session = await getSession();
const main = await mountLayout("", session.user.isAdmin ? "admin" : "team");
const status = h("p", { class: "settings-status", role: "status" });
let current = readSettings();
const refresh: (() => void)[] = [];
let saveRevision = 0;
const failure = "Не удалось сохранить настройки аккаунта. Изменения применены в этой вкладке.";

function reportSave(save: Promise<boolean>, message = ""): void {
  const revision = ++saveRevision;
  status.textContent = "";
  void save.then((saved) => {
    if (revision === saveRevision) status.textContent = saved ? message : failure;
  });
}

function persist<K extends keyof SiteSettings>(key: K, value: SiteSettings[K]): void {
  current = { ...current, [key]: value };
  reportSave(window.siteSettings.save(current));
  importOld.hidden = true;
  refresh.forEach((sync) => sync());
}

function section(title: string, glyph: IconName, ...content: HTMLElement[]): HTMLElement {
  return h("section", { class: "settings-card" }, h("h2", {}, icon(glyph), title), ...content);
}
function row(label: string, control: HTMLElement): HTMLElement {
  return h("div", { class: "settings-row" }, h("span", {}, label), control);
}
function select<K extends "scale" | "motion">(key: K, label: string, choices: [SiteSettings[K], string][]) {
  const input = h("select", { "aria-label": label }, ...choices.map(([value, text]) =>
    h("option", { value: String(value) }, text))) as HTMLSelectElement;
  input.addEventListener("change", () => {
    const choice = choices.find(([value]) => String(value) === input.value);
    if (choice) persist(key, choice[0]);
  });
  refresh.push(() => { input.value = String(current[key]); });
  return h("div", { class: "settings-select" }, input, icon("down"));
}

function picks<K extends "theme" | "palette" | "tiles">(
  key: K, label: string, entries: {value: SiteSettings[K]; label: string; art: HTMLElement | SVGSVGElement}[],
) {
  const buttons = entries.map((item) => {
    const button = h("button", { type: "button", "aria-pressed": "false" }, item.art,
      h("span", {}, item.label), h("span", { class: "settings-tick", "aria-hidden": "true" }, "✓"));
    button.addEventListener("click", () => persist(key, item.value));
    return button;
  });
  refresh.push(() => buttons.forEach((button, index) =>
    button.setAttribute("aria-pressed", String(current[key] === entries[index].value))));
  return h("div", { class: "settings-picks settings-" + key, role: "group", "aria-label": label }, ...buttons);
}

const themes = picks("theme", "Тема интерфейса", [
  { value: "light", label: "Светлая", art: icon("sun") },
  { value: "dark", label: "Тёмная", art: icon("moon") },
  { value: "system", label: "Системная", art: icon("monitor") },
]);
const palettes = [
  ["default", "По умолчанию"], ["ocean", "Море"], ["graphite", "Графит"],
  ["plum", "Слива"], ["rust", "Ржавчина"], ["custom", "Своя палитра"],
].map(([value, label]) => ({ value, label, art: h("span", { class: "settings-strip", "aria-hidden": "true" }, h("i"), h("i"), h("i")) }));
function swatches(): void {
  for (const { value, art } of palettes) {
    const dark = document.documentElement.dataset.theme === "dark";
    const colors = window.siteSettings.paletteColors(value, current.customColors, dark);
    const raw = value === "custom" ? current.customColors : window.siteSettings.palettes[value];
    const swatchColors = [colors.menu, "color-mix(in srgb," + colors.menu + " 70%," + raw.highlight + ")", colors.accent];
    Array.from(art.children).forEach((part, index) => (part as HTMLElement).style.background = swatchColors[index]);
  }
}
refresh.push(swatches);
new MutationObserver(swatches).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

const colorFields: [keyof Colors, string][] = [["menu", "Фон меню"], ["accent", "Акцент"], ["highlight", "Активный пункт"]];
const editors = colorFields.map(([key, label]) => settingsColor(label, current.customColors[key],
  (value) => persist("customColors", { ...current.customColors, [key]: value })));
const custom = h("div", { class: "settings-custom" }, h("h3", {}, "Свои цвета"), ...editors.map(({ element }) => element));
refresh.push(() => { custom.hidden = current.palette !== "custom"; });

const menu = segments("Положение меню", [
  { value: "left", label: "Слева", icon: () => icon("sidebar") },
  { value: "right", label: "Справа", icon: () => { const svg = icon("sidebar"); svg.classList.add("settings-right-icon"); return svg; } },
], current.menu, (value) => { if (value) persist("menu", value); });
const view = segments("Вид каталога", [
  { value: "grid", label: "Плитки", icon: () => icon("grid") },
  { value: "table", label: "Таблица", icon: () => icon("list") },
], current.catalogView, (value) => { if (value) persist("catalogView", value); });
const density = h("div", { class: "settings-density" }, h("h3", {}, "Размер карточек"),
  picks("tiles", "Размер карточек", ([
    ["small", "Мелкие", 4], ["medium", "Средние", 3], ["large", "Крупные", 2],
  ] as const).map(([value, label, count]) => ({
    value, label, art: h("span", { class: "settings-density-art", style: "--columns:" + count, "aria-hidden": "true" },
      ...Array.from({ length: count * 2 }, () => h("i"))),
  }))), h("p", { class: "settings-hint" }, "Баланс между размером и количеством моделей."));
refresh.push(() => {
  menu.select(current.menu);
  view.select(current.catalogView);
  density.hidden = current.catalogView !== "grid";
});

const button = (label: string, cls = "btn") => h("button", { class: cls, type: "button" }, label);
const reset = h("button", { class: "btn", type: "button" }, icon("jobs"), "Сбросить настройки");
const cancel = button("Отмена");
const restore = button("Восстановить", "btn primary");
const dialog = h("dialog", { class: "settings-reset", "aria-labelledby": "settings-reset-title" },
  h("h2", { id: "settings-reset-title" }, "Восстановить настройки по умолчанию?"),
  h("p", {}, "Текущая персонализация будет сброшена. Данные аккаунта и модели останутся без изменений."),
  h("footer", {}, cancel, restore)) as HTMLDialogElement;
document.body.append(dialog);
function closeReset(): void {
  if (dialog.dataset.closing !== undefined) return;
  dialog.dataset.closing = "";
  void Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished)).then(() => {
    dialog.close();
    delete dialog.dataset.closing;
    reset.focus();
  });
}
reset.addEventListener("click", () => { dialog.showModal(); cancel.focus(); });
cancel.addEventListener("click", closeReset);
dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeReset(); });
dialog.addEventListener("click", (event) => { if (event.target === dialog) closeReset(); });
dialog.addEventListener("keydown", (event) => {
  if (event.key !== "Tab") return;
  if ((event.shiftKey && document.activeElement === cancel) || (!event.shiftKey && document.activeElement === restore)) {
    event.preventDefault();
    (event.shiftKey ? restore : cancel).focus();
  }
});
restore.addEventListener("click", () => {
  current = { ...window.siteSettings.defaults, customColors: { ...window.siteSettings.defaults.customColors } };
  reportSave(window.siteSettings.save(current, true), "Настройки восстановлены.");
  importOld.hidden = true;
  editors.forEach(({ set }, index) => set(current.customColors[colorFields[index][0]]));
  refresh.forEach((sync) => sync());
  closeReset();
});
function refreshAppearance(): void {
  current = readSettings();
  editors.forEach(({ set }, index) => set(current.customColors[colorFields[index][0]]));
  refresh.forEach((sync) => sync());
  importOld.hidden = !window.siteSettings.readLegacy();
}
const importOld = button("Импортировать прежнее оформление") as HTMLButtonElement;
importOld.hidden = !window.siteSettings.readLegacy();
importOld.addEventListener("click", async () => {
  const confirmed = await confirmAction("Импортировать прежнее оформление?",
    "Эти настройки хранились для всего браузера. Продолжите, если хотите закрепить их за текущим аккаунтом.", "Импортировать");
  if (!confirmed) return;
  importOld.disabled = true;
  reportSave(window.siteSettings.importLegacy().then(saved => {
    refreshAppearance();
    importOld.disabled = false;
    return saved;
  }), "Прежнее оформление импортировано.");
});
window.addEventListener("site-settings-change", refreshAppearance);

main.append(h("div", { class: "settings-page" },
  h("header", { class: "settings-heading" }, h("h1", {}, "Настройки"), h("p", {}, "Внешний вид и поведение приложения")),
  h("div", { class: "settings-grid" },
    section("Внешний вид", "palette", h("h3", {}, "Тема интерфейса"), themes,
      h("div", { class: "settings-palette-section" }, h("h3", {}, "Цветовая палитра"), picks("palette", "Цветовая палитра", palettes), custom),
      h("p", { class: "settings-hint" }, "3D-просмотрщик и превью моделей сохраняют тёмный фон.")),
    h("div", { class: "settings-stack" },
      section("Интерфейс", "grid", h("div", { class: "settings-rows" },
        row("Масштаб", select("scale", "Масштаб", [[90, "90%"], [100, "100%"], [110, "110%"], [125, "125%"], [150, "150%"]])),
        row("Положение меню", menu.control),
        row("Анимации", select("motion", "Анимации", [["on", "Включены"], ["off", "Отключены"], ["system", "Как в системе"]])))),
      section("Каталог", "box", h("h3", {}, "Вид каталога"), view.control, density))),
  h("footer", { class: "settings-footer-bar" },
    h("div", {}, h("strong", {}, icon("monitor"), "Настройки аккаунта"),
      h("p", { class: "settings-hint" }, "Изменения применяются сразу и сохраняются в аккаунте")),
    h("div", { class: "settings-footer-actions" }, importOld, reset), status)));
refresh.forEach((sync) => sync());
