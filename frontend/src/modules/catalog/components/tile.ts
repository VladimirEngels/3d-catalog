import { h } from "@shared/ui/dom";
import { formatBytes, formatDate, formatNumber } from "@shared/ui/format";
import { icon } from "@shared/ui/icons";
import { previewUrl, type CatalogItem } from "../api";

const GOOD_QUALITY = 80;
const BAD_QUALITY = 50;

function modelLink(id: number): string {
  const params = new URLSearchParams({ id: String(id) });
  if (location.search) params.set("catalog", location.search.slice(1));
  return `/pages/model.html?${params}`;
}

function buildScore(quality: number | null): HTMLElement | null {
  if (quality === null) {
    return null;
  }
  let level = "err";
  if (quality >= GOOD_QUALITY) {
    level = "ok";
  } else if (quality >= BAD_QUALITY) {
    level = "warn";
  }
  return h("span", { class: `score ${level}` }, `${Math.round(quality)} %`);
}

export interface TileSelection {
  isSelected: (id: number) => boolean;
  toggle: (id: number) => void;
}

function selectionButton(item: CatalogItem, selection: TileSelection): HTMLElement {
  const selectBox = h("button", {
    class: "select-box",
    "aria-pressed": String(selection.isSelected(item.id)),
    "data-model-selection": String(item.id),
    type: "button",
    "aria-label": `Выбрать: ${item.name}`,
    title: "Выбрать",
  });
  selectBox.addEventListener("click", (event) => {
    event.preventDefault();
    const focused = document.activeElement === selectBox;
    selection.toggle(item.id);
    if (focused) document.querySelector<HTMLElement>(`[data-model-selection="${item.id}"]`)?.focus({ preventScroll: true });
  });
  return selectBox;
}

export function privateModelBadge(visibility: CatalogItem["visibility"], withLabel = false): HTMLElement | null {
  return visibility === "private" ? h("span", {
    class: "model-private-badge", title: "Личная модель", "aria-label": "Личная модель",
  }, icon("lock"), withLabel ? "Личная модель" : null) : null;
}

function buildPreview(
  teamId: number,
  item: CatalogItem,
  selection: TileSelection | null,
): HTMLElement {
  const content = item.hasPreview
    ? h("img", { src: previewUrl(teamId, item.id), alt: "", loading: "lazy" })
    : icon("box");

  return h("div", { class: "preview" }, content, selection ? selectionButton(item, selection) : null,
    h("div", { class: "preview-badges" }, privateModelBadge(item.visibility), buildScore(item.quality)));
}

export function buildTile(
  teamId: number,
  item: CatalogItem,
  selection: TileSelection | null,
): HTMLElement {
  const tags = item.tags.slice(0, 3).map((tag) => h("span", { class: "tag" }, `#${tag}`));
  const selected = selection !== null && selection.isSelected(item.id);
  return h(
    "a",
    { class: selected ? "tile selected" : "tile", href: modelLink(item.id) },
    buildPreview(teamId, item, selection),
    h(
      "div",
      { class: "tile-body" },
      h("div", { class: "tile-title", title: item.name }, item.name),
      h(
        "div",
        { class: "tile-meta" },
        h("span", { class: "badge" }, item.format),
        `${formatNumber(item.triangles)} треуг. · ${formatBytes(item.sizeBytes)}`,
      ),
      h("div", { class: "tile-tags" }, ...tags),
    ),
  );
}

export function buildTable(items: CatalogItem[], selection: TileSelection): HTMLElement {
  const body = h("tbody");
  for (const item of items) {
    body.append(
      h(
        "tr",
        {},
        h("td", {}, h("div", { class: "catalog-table-name" }, selectionButton(item, selection),
          h("a", { href: modelLink(item.id) }, item.name), privateModelBadge(item.visibility))),
        h("td", {}, h("span", { class: "badge" }, item.format)),
        h("td", {}, formatNumber(item.triangles)),
        h("td", {}, formatBytes(item.sizeBytes)),
        h("td", {}, buildScore(item.quality) ?? "—"),
        h("td", {}, item.authorName),
        h("td", { class: "muted" }, formatDate(item.createdAt)),
      ),
    );
  }
  const head = ["Название", "Формат", "Треугольников", "Размер", "Оценка", "Автор", "Добавлена"];
  return h(
    "div",
    { class: "table-wrap" },
    h(
      "table",
      { class: "table" },
      h("thead", {}, h("tr", {}, ...head.map((title) => h("th", {}, title)))),
      body,
    ),
  );
}
