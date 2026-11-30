import { openCreateTeamDialog, showInvitationList } from "@modules/accounts/index";
import { openConvertDialog } from "@modules/conversion/index";
import { setPageTitle } from "@shared/page-title";
import { can, getSession, restoreWorkspaceFromUrl } from "@shared/session";
import { dateRangeLabel } from "@shared/ui/date-range";
import { changeSetting, readSettings } from "@shared/settings";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { icon } from "@shared/ui/icons";
import { mountLayout } from "@shared/ui/layout";
import {
  getCollections,
  getModels,
  catalogParams,
  type CatalogFilters,
  type CatalogItem,
  type CatalogResponse,
  type CatalogSort,
  type Collection,
} from "../api";
import { openAddToCollectionDialog } from "../components/collection-dialogs";
import { createAndSavePreview } from "../components/preview";
import { buildFilters, FORMATS } from "../components/filters";
import { buildTable, buildTile } from "../components/tile";
import "../catalog.css";
import "./catalog-inspector.css";

const linkTeam = Number(new URLSearchParams(location.search).get("workspace"));
await restoreWorkspaceFromUrl();
const main = await mountLayout("catalog");
const session = await getSession();

function emptyFilters(): CatalogFilters {
  return {
    query: "",
    formats: [],
    scope: "",
    skeleton: "",
    textures: "",
    minTriangles: "",
    maxTriangles: "",
    quality: "",
    minQuality: "",
    maxQuality: "",
    from: "",
    to: "",
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    tags: [],
    tagMode: "",
    author: "",
    collection: "",
    visibility: "",
    days: "",
    sort: "new",
  };
}

function readFilters(): CatalogFilters {
  const params = new URLSearchParams(location.search);
  const filters = emptyFilters();
  const read = (key: string) => params.get(key) ?? "";
  const pick = <T extends string>(key: string, values: readonly T[], initial: T): T =>
    values.find((value) => value === read(key)) ?? initial;
  const date = (key: string) => {
    const text = read(key);
    const parsed = new Date(text + "T00:00:00Z");
    return /^\d{4}-\d{2}-\d{2}$/.test(text) && text >= "0100-01-01" &&
      Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === text ? text : "";
  };
  const num = (key: string, pattern: RegExp, max: number) => {
    const text = read(key);
    return pattern.test(text) && Number(text) <= max ? text : "";
  };
  filters.query = read("q").slice(0, 200);
  filters.formats = FORMATS.filter(({ value }) => read("formats").split(",").includes(value)).map(({ value }) => value);
  filters.scope = pick("scope", ["", "source"], "");
  filters.skeleton = pick("skeleton", ["", "1", "0"], "");
  filters.textures = pick("textures", ["", "1", "0"], "");
  filters.minTriangles = num("minTriangles", /^\d+$/, 2147483647);
  filters.maxTriangles = num("maxTriangles", /^\d+$/, 2147483647);
  if (filters.maxTriangles && Number(filters.minTriangles) > Number(filters.maxTriangles)) filters.maxTriangles = "";
  filters.quality = pick("quality", ["", "good", "review", "scored", "unscored"], "");
  if (filters.quality === "scored") {
    filters.minQuality = num("minQuality", /^\d{1,3}(\.\d{1,2})?$/, 100);
    filters.maxQuality = num("maxQuality", /^\d{1,3}(\.\d{1,2})?$/, 100);
    if (filters.maxQuality && Number(filters.minQuality) > Number(filters.maxQuality)) filters.maxQuality = "";
  }
  filters.from = date("from");
  filters.to = date("to");
  if (filters.from && filters.to && filters.from > filters.to) filters.to = "";
  if (read("tz")) {
    try { filters.tz = new Intl.DateTimeFormat("ru", { timeZone: read("tz") }).resolvedOptions().timeZone; } catch {}
  }
  filters.author = read("author") === "me" ? "me" : num("author", /^\d+$/, 2147483647);
  const visibility = read("visibility");
  filters.visibility = visibility === "shared" || visibility === "private" ? visibility : "";
  filters.collection = num("collection", /^\d+$/, 2147483647);
  filters.days = filters.from || filters.to ? "" : num("days", /^\d+$/, 36500);
  filters.tags = [...new Set(params.getAll("tag").map((tag) => tag.trim().toLowerCase())
    .filter((tag) => tag && tag.length <= 50))].slice(0, 100);
  filters.tagMode = filters.tags.length > 1 ? pick("tagMode", ["", "any"], "") : "";
  filters.sort = pick("sort", ["new", "name", "size", "quality", "triangles"], "new");
  return filters;
}

function showNoTeam(): void {
  const newTeamButton = h("button", { class: "btn primary", type: "button" }, "Создать команду");
  newTeamButton.addEventListener("click", openCreateTeamDialog);
  const invitationsPanel = h("div", { class: "panel" });
  invitationsPanel.hidden = true;

  main.append(
    h("div", { class: "page-head" }, h("h1", {}, "Каталог")),
    h(
      "div",
      { class: "panel" },
      h("h3", { class: "chart-title" }, "Вы пока не состоите ни в одной команде"),
      h(
        "div",
        { class: "chart-sub" },
        "Модели хранятся в командах. Создайте свою команду или примите приглашение.",
      ),
      newTeamButton,
    ),
    invitationsPanel,
  );
  showInvitationList(invitationsPanel);
}

function showCatalog(teamId: number): void {
  main.classList.add("catalog-main");
  let filters = readFilters();
  let collections: Collection[] = [];
  const selected = new Set<number>();
  let items: CatalogItem[] = [];
  let lastData: CatalogResponse | null = null;
  let page = 0;
  let viewMode = readSettings().catalogView;
  let requestNumber = 0;
  let panelIsStale = true;
  let inspector: ReturnType<typeof buildFilters> | undefined;
  const tiles = new Map<number, { key: string; node: HTMLElement }>();
  let filterTimer: number | undefined;
  const openGroups = new Set(["Формат файла", "Состав модели", "Геометрия", "Визуальная похожесть", "Дата добавления"]);

  const countText = h("span", { class: "sub" });
  const chips = h("div", { class: "chips" });
  const results = h("div");
  const footer = h("div", { class: "load-more" });
  const filtersHolder = h("div", { class: "filters-holder" });
  const filterToggle = h(
    "button",
    {
      type: "button",
      class: "btn catalog-filter-toggle",
      "aria-expanded": "false",
      "aria-controls": "catalog-filters",
    },
    icon("settings"), "Фильтры",
  );
  const toggleCount = h("span", { class: "filter-count" });
  filterToggle.append(toggleCount);
  const closeFilters = h("button", { type: "button", class: "btn catalog-filter-close" }, "Готово");
  filtersHolder.append(closeFilters);
  function showMobileFilters(open: boolean): void {
    filtersHolder.classList.toggle("mobile-open", open);
    filterToggle.setAttribute("aria-expanded", String(open));
    (open ? closeFilters : filterToggle).focus();
  }
  filterToggle.addEventListener("click", () => showMobileFilters(!filtersHolder.classList.contains("mobile-open")));
  closeFilters.addEventListener("click", () => showMobileFilters(false));
  filtersHolder.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented && closeFilters.getClientRects().length) {
      showMobileFilters(false);
    }
  });
  const head = h("div", { class: "page-head" }, h("h1", {}, "Каталог"), countText);
  if (can(session, "upload")) {
    head.append(
      h(
        "div",
        { class: "actions" },
        h(
          "a",
          { class: "btn primary", href: "/pages/upload.html" },
          icon("plus"),
          "Добавить модель",
        ),
      ),
    );
  }

  const searchInput = h("input", {
    type: "text",
    "aria-label": "Поиск моделей",
    placeholder: "Поиск моделей",
  }) as HTMLInputElement;
  searchInput.value = filters.query;
  searchInput.addEventListener("input", () => {
    filters.query = searchInput.value;
    scheduleReload();
  });

  const sortSelect = h("select", { class: "sort-select", "aria-label": "Сортировка моделей" }) as HTMLSelectElement;
  const sortOptions: [CatalogSort, string][] = [
    ["new", "Сначала новые"],
    ["name", "По названию"],
    ["size", "По размеру"],
    ["quality", "По оценке качества"],
    ["triangles", "По треугольникам"],
  ];
  for (const [value, label] of sortOptions) {
    sortSelect.append(h("option", { value }, label));
  }
  sortSelect.value = filters.sort;
  sortSelect.addEventListener("change", () => {
    filters.sort = sortSelect.value as CatalogSort;
    void reload();
  });

  const gridButton = h(
    "button",
    {
      class: viewMode === "grid" ? "on" : "view",
      type: "button",
      title: "Плитки",
      "aria-label": "Плитки",
    },
    icon("grid"),
  );
  const tableButton = h(
    "button",
    {
      class: viewMode === "table" ? "on" : "view",
      type: "button",
      title: "Таблица",
      "aria-label": "Таблица",
    },
    icon("list"),
  );
  function setViewMode(mode: "grid" | "table", persist = true): void {
    if (viewMode === mode) return;
    viewMode = mode;
    if (persist) void changeSetting("catalogView", mode);
    gridButton.classList.toggle("on", mode === "grid");
    tableButton.classList.toggle("on", mode === "table");
    renderResults();
  }
  gridButton.addEventListener("click", () => setViewMode("grid"));
  tableButton.addEventListener("click", () => setViewMode("table"));
  window.addEventListener("site-settings-change", () => setViewMode(readSettings().catalogView, false));

  const privacyTabs = h("div", { class: "tabs catalog-visibility-tabs", role: "group", "aria-label": "Доступ к моделям" });
  for (const [value, label] of [["", "Все модели"], ["shared", "Общие"], ["private", "Личные"]] as const) {
    const button = h("button", { type: "button", "aria-pressed": String(filters.visibility === value) },
      value === "private" ? icon("lock") : null, label);
    button.addEventListener("click", () => {
      if (filters.visibility === value) return;
      filters.visibility = value;
      for (const tab of privacyTabs.children) tab.setAttribute("aria-pressed", String(tab === button));
      lastData = null;
      items = [];
      countText.textContent = "";
      results.replaceChildren(h("p", { class: "muted", role: "status" }, "Загрузка моделей…"));
      footer.replaceChildren();
      clearSelection();
      panelIsStale = true;
      void reload();
    });
    privacyTabs.append(button);
  }
  main.append(
    head,
    privacyTabs,
    h(
      "div",
      { class: "toolbar" },
      h("label", { class: "search" }, icon("search"), searchInput),
      filterToggle,
      sortSelect,
      h("div", { class: "segmented" }, gridButton, tableButton),
    ),
    filtersHolder,
    chips,
    results,
    footer,
  );

  function resetFilters(): void {
    const { sort, query, visibility } = filters;
    filters = emptyFilters();
    filters.sort = sort;
    filters.query = query;
    filters.visibility = visibility;
    panelIsStale = true;
    void reload();
  }

  function buildChip(label: string, onRemove: () => void): HTMLElement {
    const remove = h(
      "button",
      { class: "x", type: "button", "aria-label": `Убрать: ${label}` },
      "✕",
    );
    remove.addEventListener("click", () => {
      onRemove();
      panelIsStale = true;
      void reload();
    });
    return h("span", { class: "chip" }, label, remove);
  }

  function renderChips(data: CatalogResponse): void {
    const list: HTMLElement[] = [];
    for (const format of filters.formats) {
      const label = FORMATS.find((item) => item.value === format)?.label ?? format;
      list.push(
        buildChip(label, () => {
          filters.formats = filters.formats.filter((item) => item !== format);
        }),
      );
    }
    if (filters.scope) list.push(buildChip("Только исходники", () => { filters.scope = ""; }));
    if (filters.skeleton) list.push(buildChip(filters.skeleton === "1" ? "Со скелетом" : "Без скелета", () => { filters.skeleton = ""; }));
    if (filters.textures) list.push(buildChip(filters.textures === "1" ? "С текстурами" : "Без текстур", () => { filters.textures = ""; }));
    const formatNumber = (value: string) => Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
    function range(from: string, to: string): string {
      return from && to ? formatNumber(from) + "–" + formatNumber(to) :
        from ? "от " + formatNumber(from) : "до " + formatNumber(to);
    }
    if (filters.minTriangles || filters.maxTriangles) list.push(buildChip(
      range(filters.minTriangles, filters.maxTriangles) + " треуг.", () => { filters.minTriangles = filters.maxTriangles = ""; }));
    if (filters.quality) {
      const score = filters.quality === "scored" && (filters.minQuality || filters.maxQuality)
        ? "SSIM " + range(filters.minQuality, filters.maxQuality) + "%" :
        ({ scored: "С оценкой", unscored: "Без оценки", good: "SSIM от 80%", review: "SSIM ниже 80%" })[filters.quality];
      list.push(buildChip(score, () => { filters.quality = filters.minQuality = filters.maxQuality = ""; }));
    }
    if (filters.collection !== "") {
      const collection = collections.find((item) => String(item.id) === filters.collection);
      list.push(
        buildChip(`Коллекция: ${collection?.name ?? filters.collection}`, () => {
          filters.collection = "";
        }),
      );
    }
    if (filters.author !== "") {
      const author = data.facets.authors.find((item) => String(item.id) === filters.author);
      list.push(
        buildChip(filters.author === "me" ? "Мои модели" : author?.name ?? "Загрузивший участник", () => {
          filters.author = "";
        }),
      );
    }
    if (filters.from || filters.to || filters.days) list.push(buildChip(
      filters.days ? `Последние ${filters.days} дней` : dateRangeLabel(filters),
      () => { filters.from = filters.to = filters.days = ""; }));
    for (const tag of filters.tags) list.push(buildChip("#" + tag, () => {
      filters.tags = filters.tags.filter((name) => name !== tag);
      if (filters.tags.length < 2) filters.tagMode = "";
    }));
    inspector?.updateCount(list.length);
    toggleCount.textContent = list.length ? String(list.length) : "";
    if (list.length) {
      const clear = h("button", { class: "filter-reset", type: "button" }, "Очистить фильтры");
      clear.addEventListener("click", resetFilters);
      list.push(clear);
    }

    chips.replaceChildren(...list);
    chips.hidden = list.length === 0;
  }

  function renderResults(): void {
    if (lastData === null) {
      return;
    }
    if (lastData.teamTotal === 0) {
      const text = can(session, "upload")
        ? "Добавьте первую модель, и она появится здесь."
        : "Когда участники добавят модели, они появятся здесь.";
      results.replaceChildren(
        h("div", { class: "empty-box" }, h("b", {}, filters.visibility ? "В этой вкладке пока нет моделей" : "В каталоге пока нет моделей"), filters.visibility ? null : text),
      );
    } else if (items.length === 0) {
      const clear = h("button", { class: "btn", type: "button" }, "Сбросить фильтры");
      clear.addEventListener("click", resetFilters);
      results.replaceChildren(
        h(
          "div",
          { class: "empty-box" },
          h("b", {}, "Модели не найдены"),
          "Попробуйте изменить параметры фильтрации.",
          h("div", {}, clear),
        ),
      );
    } else if (viewMode === "grid") {
      let grid = results.querySelector<HTMLElement>(":scope > .grid");
      if (!grid) {
        grid = h("div", { class: "grid" });
        results.replaceChildren(grid);
      }
      const current = new Set(items.map(({ id }) => id));
      for (const id of tiles.keys()) if (!current.has(id)) tiles.delete(id);
      const nodes = items.map((item) => {
        const key = JSON.stringify([item, selected.has(item.id)]);
        const tile = tiles.get(item.id);
        if (tile?.key === key) return tile.node;
        const node = buildTile(teamId, item, selection);
        tiles.set(item.id, { key, node });
        return node;
      });
      nodes.forEach((node, index) => {
        if (grid.children[index] !== node) grid.insertBefore(node, grid.children[index] ?? null);
      });
      while (grid.children.length > nodes.length) grid.lastElementChild?.remove();
    } else {
      results.replaceChildren(buildTable(items, selection));
    }

    footer.replaceChildren();
    if (items.length < lastData.found) {
      const more = h(
        "button",
        { class: "btn", type: "button" },
        `Показать ещё (осталось ${lastData.found - items.length})`,
      );
      more.addEventListener("click", loadNextPage);
      footer.append(more);
    }
  }

  const bulkBar = h("div", { class: "bulkbar" });
  bulkBar.hidden = true;
  document.body.append(bulkBar);

  const selection = {
    isSelected: (id: number) => selected.has(id),
    toggle: (id: number) => {
      if (selected.has(id)) {
        selected.delete(id);
      } else {
        selected.add(id);
      }
      renderResults();
      renderBulkBar();
    },
  };

  function clearSelection(): void {
    selected.clear();
    renderResults();
    renderBulkBar();
  }

  function renderBulkBar(): void {
    bulkBar.hidden = selected.size === 0;
    const addButton = h("button", { class: "btn small primary", type: "button" }, "В коллекцию");
    addButton.addEventListener("click", () => {
      openAddToCollectionDialog(teamId, [...selected], async () => {
        clearSelection();
        collections = await getCollections(teamId);
      }, can(session, "collections"), items.some((item) => selected.has(item.id) && item.visibility === "private"));
    });
    const closeButton = h(
      "button",
      { class: "btn small", type: "button", "aria-label": "Снять выбор" },
      "✕",
    );
    closeButton.addEventListener("click", clearSelection);
    const convertButton = h(
      "button",
      { class: "btn small primary", type: "button" },
      "Сменить формат…",
    );
    convertButton.addEventListener("click", () => {
      const models = items.filter((item) => selected.has(item.id));
      openConvertDialog(
        teamId,
        models.map((item) => ({
          id: item.id,
          name: item.name,
          format: item.format,
          hasSkeleton: item.hasSkeleton,
          hasTextures: item.hasTextures,
        })),
      );
    });
    addButton.className = "btn small";
    bulkBar.replaceChildren(
      h("span", {}, `Выбрано: ${selected.size}`),
      ...(can(session, "convert") ? [convertButton] : []),
      addButton,
      closeButton,
    );
  }

  function render(data: CatalogResponse): void {
    lastData = data;
    countText.textContent =
      data.found === data.teamTotal
        ? `моделей: ${data.teamTotal}`
        : `найдено ${data.found} из ${data.teamTotal}`;
    if (panelIsStale) {
      inspector?.dispose();
      inspector?.element.remove();
      inspector = buildFilters(filters, data, scheduleReload, resetFilters, openGroups);
      filtersHolder.prepend(inspector.element);
      panelIsStale = false;
    }
    renderChips(data);
    renderResults();
  }

  function showError(error: unknown): void {
    const retry = h("button", { class: "btn", type: "button" }, "Повторить");
    retry.addEventListener("click", () => void reload());
    results.replaceChildren(
      h(
        "div",
        { class: "empty-box" },
        h("b", {}, "Не удалось загрузить каталог"),
        errorText(error),
        h("div", {}, retry),
      ),
    );
    footer.replaceChildren();
  }

  function scheduleReload(): void {
    requestNumber++;
    clearTimeout(filterTimer);
    if (lastData) renderChips(lastData);
    filterTimer = window.setTimeout(() => void reload(), 260);
  }

  async function reload(): Promise<void> {
    clearTimeout(filterTimer);
    requestNumber++;
    const thisRequest = requestNumber;
    page = 0;
    const params = catalogParams(filters);
    if (linkTeam === teamId) params.set("workspace", String(teamId));
    history.replaceState(history.state, "", location.pathname + (params.size ? "?" + params : "") + location.hash);
    setPageTitle(collections.find(collection => String(collection.id) === filters.collection)?.name);
    results.classList.add("is-loading");
    try {
      const data = await getModels(teamId, filters, 0);
      if (thisRequest !== requestNumber) {
        return;
      }
      items = data.items;
      render(data);
      createMissingPreviews();
    } catch (error) {
      if (thisRequest === requestNumber) showError(error);
    } finally {
      if (thisRequest === requestNumber) results.classList.remove("is-loading");
    }
  }

  let previewsInProgress = false;
  async function createMissingPreviews(): Promise<void> {
    if (previewsInProgress || session.team?.role !== "owner") {
      return;
    }
    previewsInProgress = true;
    for (const item of items.filter((model) => !model.hasPreview)) {
      if (await createAndSavePreview(teamId, item.id)) {
        item.hasPreview = true;
        renderResults();
      }
    }
    previewsInProgress = false;
  }

  async function loadNextPage(): Promise<void> {
    requestNumber++;
    const thisRequest = requestNumber;
    try {
      const data = await getModels(teamId, filters, page + 1);
      if (thisRequest !== requestNumber) {
        return;
      }
      page++;
      items = [...items, ...data.items];
      render(data);
    } catch (error) {
      if (thisRequest === requestNumber) showError(error);
    }
  }

  getCollections(teamId)
    .then((list) => {
      collections = list;
    })
    .catch(() => {})
    .finally(reload);
}

if (session.team === null) {
  showNoTeam();
} else {
  showCatalog(session.team.teamId);
}
