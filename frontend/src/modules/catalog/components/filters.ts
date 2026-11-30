import { rangeFields, segments } from "@shared/ui/compact-controls";
import { dateRangePicker } from "@shared/ui/date-range";
import { h } from "@shared/ui/dom";
import { icon } from "@shared/ui/icons";
import { anchorPopover } from "@shared/ui/popover";
import type { CatalogFilters, CatalogResponse, ModelFormat } from "../api";

export const FORMATS: { value: ModelFormat; label: string }[] = [
  { value: "GLB", label: "GLB" }, { value: "GLTF", label: "glTF" }, { value: "OBJ", label: "OBJ" },
  { value: "PLY", label: "PLY" }, { value: "STL", label: "STL" },
];

function button(label: string, action: () => void, className = ""): HTMLButtonElement {
  const element = h("button", { type: "button", class: className }, label) as HTMLButtonElement;
  element.addEventListener("click", action);
  return element;
}

function numberRange(integer: boolean) {
  const max = integer ? 2147483647 : 100;
  const pattern = integer ? /^\d+$/ : /^\d{1,3}([.,]\d{1,2})?$/;
  const value = (text: string) => Number(text.replace(",", "."));
  return (from: string, to: string) => {
    if ([from, to].some((text) => text && (!pattern.test(text) || value(text) > max))) {
      return integer ? "Введите целое число от 0 до 2 147 483 647." : "Введите число от 0 до 100.";
    }
    return from && to && value(from) > value(to) ? "Нижняя граница выше верхней." : "";
  };
}

export function buildFilters(
  filters: CatalogFilters, data: CatalogResponse, onChange: () => void,
  onReset: () => void, onHide: () => void, openGroups: Set<string>,
) {
  const badges: (() => void)[] = [];
  function group(title: string, state: () => string, ...contents: HTMLElement[]): HTMLElement {
    const summary = h("span", { class: "filter-summary" });
    badges.push(() => { summary.textContent = state(); });
    const detail = h("details", { class: "filter-section" },
      h("summary", {}, h("strong", {}, title), summary, icon("down")),
      h("div", { class: "filter-content" }, ...contents)) as HTMLDetailsElement;
    detail.open = openGroups.has(title);
    detail.addEventListener("toggle", () => { if (detail.open) openGroups.add(title); else openGroups.delete(title); });
    return detail;
  }
  function set<K extends keyof CatalogFilters>(key: K, value: CatalogFilters[K]): void {
    filters[key] = value;
    badges.forEach((update) => update());
    onChange();
  }
  const reset = button("Сбросить", onReset, "filter-reset");
  const count = h("span", { class: "filter-count" });
  const hide = button("", onHide, "filter-hide");
  hide.append(icon("close"));
  hide.setAttribute("aria-label", "Скрыть фильтры");
  const formatButtons = FORMATS.map(({ value, label }) => {
    const element = button(label, () => {
      const selected = filters.formats.includes(value);
      element.setAttribute("aria-pressed", String(!selected));
      set("formats", selected ? filters.formats.filter((format) => format !== value) : [...filters.formats, value]);
    }, "filter-option");
    element.setAttribute("aria-pressed", String(filters.formats.includes(value)));
    return element;
  });
  const scope = h("select", { "aria-label": "Область поиска форматов" },
    h("option", { value: "" }, "Все версии модели"), h("option", { value: "source" }, "Только исходники")) as HTMLSelectElement;
  scope.value = filters.scope;
  scope.addEventListener("change", () => set("scope", scope.value === "source" ? "source" : ""));
  const composition = (key: "skeleton" | "textures", title: string) =>
    h("div", { class: "filter-composition" }, h("span", {}, title), segments(title,
      [{ value: "1", label: "Есть" }, { value: "0", label: "Нет" }], filters[key] || null,
      (value) => set(key, value ?? ""), true).control);
  const geometry = rangeFields(["От", "До"], [filters.minTriangles, filters.maxTriangles], numberRange(true),
    (from, to) => { filters.minTriangles = from; set("maxTriangles", to); }, "numeric");
  const clearGeometry = button("Очистить", () => {
    geometry.set("", ""); filters.minTriangles = ""; set("maxTriangles", "");
  }, "filter-reset");
  badges.push(() => { clearGeometry.hidden = !filters.minTriangles && !filters.maxTriangles; });

  const scoreRange = rangeFields(["От, %", "До, %"], [filters.minQuality, filters.maxQuality], numberRange(false),
    (from, to) => { filters.minQuality = from.replace(",", "."); set("maxQuality", to.replace(",", ".")); syncSlider(); });
  const thumbs = ["Минимальная похожесть", "Максимальная похожесть"].map((label) => h("input",
    { type: "range", min: "0", max: "100", step: "0.01", "aria-label": label }) as HTMLInputElement);
  const track = h("div", { class: "filter-score-track" }, ...thumbs);
  function syncSlider(): void {
    thumbs[0].value = filters.minQuality || "0";
    thumbs[1].value = filters.maxQuality || "100";
    track.style.setProperty("--min", thumbs[0].value + "%");
    track.style.setProperty("--max", thumbs[1].value + "%");
    track.classList.toggle("at-maximum", thumbs[0].valueAsNumber >= 98);
  }
  thumbs.forEach((input, index) => input.addEventListener("input", () => {
    const value = index ? Math.max(input.valueAsNumber, thumbs[0].valueAsNumber) : Math.min(input.valueAsNumber, thumbs[1].valueAsNumber);
    if (index) filters.maxQuality = String(value); else filters.minQuality = String(value);
    scoreRange.set(filters.minQuality, filters.maxQuality);
    syncSlider();
    onChange();
    badges.forEach((update) => update());
  }));
  syncSlider();
  const scoreBody = h("div", { class: "filter-score" }, scoreRange.element, track,
    h("div", { class: "filter-scale" }, h("span", {}, "0%"), h("span", {}, "80%"), h("span", {}, "100%")));
  const scoreMode = segments("Наличие оценки", [{ value: "scored", label: "С оценкой" }, { value: "unscored", label: "Без оценки" }],
    filters.quality === "scored" || filters.quality === "unscored" ? filters.quality : null, (value) => {
      if (value !== "scored") { filters.minQuality = ""; filters.maxQuality = ""; scoreRange.set("", ""); syncSlider(); }
      set("quality", value ?? "");
    }, true);
  badges.push(() => { scoreBody.hidden = filters.quality !== "scored"; });

  const calendar = dateRangePicker({ title: "Период добавления", value: { from: filters.from, to: filters.to }, side: "left",
    presets: [{ label: "Сегодня", days: 1 }, { label: "7 дней", days: 7 }, { label: "30 дней", days: 30 }, { label: "Всё время", days: null }],
    change: ({ from, to }) => { filters.from = from; filters.days = ""; set("to", to); } });
  const authorName = () => filters.author === "me" ? "Мои модели" :
    data.facets.authors.find(({ id }) => String(id) === filters.author)?.name ?? (filters.author ? "Участник" : "Все участники");
  const authorTrigger = button(authorName(), () => {}, "filter-picker-trigger");
  const authorSearch = h("input", { type: "text", placeholder: "Найти участника…", "aria-label": "Найти участника" }) as HTMLInputElement;
  const authorList = h("div", { class: "filter-picker-list" });
  const authorPanel = h("section", { class: "filter-picker", "aria-label": "Кто добавил" },
    h("strong", {}, "Кто добавил"), authorSearch, authorList);
  const disposeAuthor = anchorPopover(authorTrigger, authorPanel, "left");
  function renderAuthors(): void {
    const people = data.facets.authors.filter(({ name }) => name.toLowerCase().includes(authorSearch.value.trim().toLowerCase()));
    authorList.replaceChildren(...[["", "Все участники"], ["me", "Мои модели"], ...people.map(({ id, name }) => [String(id), name])]
      .map(([id, name]) => {
        const item = button(name, () => {
          set("author", id); authorTrigger.textContent = authorName(); authorPanel.hidePopover(); authorTrigger.focus();
        });
        item.setAttribute("aria-pressed", String(id === filters.author));
        return item;
      }));
  }
  authorSearch.addEventListener("input", renderAuthors);
  authorPanel.addEventListener("beforetoggle", (event) => {
    if (event.newState === "open") { authorSearch.value = ""; renderAuthors(); }
  });

  const tagSearch = h("input", { type: "text", placeholder: "Найти тег…", "aria-label": "Найти тег" }) as HTMLInputElement;
  const tagList = h("div", { class: "filter-options" });
  const tagMode = h("select", { "aria-label": "Сопоставление тегов" },
    h("option", { value: "" }, "Все выбранные теги"), h("option", { value: "any" }, "Хотя бы один тег")) as HTMLSelectElement;
  tagMode.value = filters.tagMode;
  tagMode.addEventListener("change", () => set("tagMode", tagMode.value ? "any" : ""));
  badges.push(() => { tagMode.hidden = filters.tags.length < 2; });
  function renderTags(focus?: string): void {
    const term = tagSearch.value.toLowerCase().trim();
    const rest = (data.facets.tags ?? []).filter((tag) => !filters.tags.includes(tag) && tag.includes(term)).slice(0, 10);
    const available = [...filters.tags, ...rest];
    tagList.replaceChildren(...available.map((tag) => {
      const item = button(tag, () => {
        const selected = filters.tags.includes(tag);
        const tags = selected ? filters.tags.filter((name) => name !== tag) : [...filters.tags, tag];
        if (tags.length < 2) { filters.tagMode = ""; tagMode.value = ""; }
        set("tags", tags);
        renderTags(tag);
      }, "filter-option");
      item.setAttribute("aria-pressed", String(filters.tags.includes(tag)));
      return item;
    }));
    const focused = [...tagList.children].find((child) => child.textContent === focus) as HTMLElement | undefined;
    focused?.focus();
    if (!available.length) tagList.append(h("span", { class: "filter-summary" }, "Теги не найдены"));
  }
  tagSearch.addEventListener("input", () => renderTags());
  renderTags();

  const element = h("aside", { class: "catalog-inspector", id: "catalog-filters", "aria-label": "Фильтры каталога" },
    h("header", { class: "inspector-header" }, icon("settings"), h("h2", {}, "Фильтры"), count, reset, hide),
    group("Формат файла", () => String(filters.formats.length || ""), h("div", { class: "filter-options" }, ...formatButtons), scope),
    group("Состав модели", () => String(Number(Boolean(filters.skeleton)) + Number(Boolean(filters.textures)) || ""),
      composition("skeleton", "Скелет"), composition("textures", "Текстуры")),
    group("Геометрия", () => filters.minTriangles || filters.maxTriangles ? "1" : "",
      h("span", { class: "filter-summary" }, "Количество треугольников"), geometry.element, clearGeometry),
    group("Визуальная похожесть", () => filters.quality ? "1" : "", scoreMode.control, scoreBody),
    group("Дата добавления", () => filters.from || filters.to || filters.days ? "1" : "", calendar.trigger),
    group("Кто добавил", () => filters.author ? authorName() : "Все", authorTrigger),
    group("Теги", () => filters.tags.length ? String(filters.tags.length) : "Любые", tagSearch, tagList, tagMode));
  badges.forEach((update) => update());
  return { element, updateCount: (n: number) => { reset.disabled = !n; count.textContent = n ? String(n) : ""; },
    dispose: () => { calendar.dispose(); disposeAuthor(); } };
}
