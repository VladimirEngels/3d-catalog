import type { AdminCounts, PagedList } from "../api";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { icon } from "@shared/ui/icons";
import { formatNumber } from "@shared/ui/format";
import { buildPager } from "@shared/ui/pager";
import "../admin.css";

interface AdminListOptions<T> {
  searchPlaceholder: string;
  columns: string[];
  filters: { name: string; label: string; choices: [string, string][] }[];
  extraControls?: HTMLElement[];
  loadPage: (params: URLSearchParams) => Promise<PagedList<T> & { counts?: AdminCounts }>;
  buildRow: (item: T, reload: () => void) => HTMLElement;
  params?: URLSearchParams;
  emptyText: string;
}

export function buildAdminList<T extends { id: number }>(options: AdminListOptions<T>) {
  const params = options.params ?? new URLSearchParams();
  const content = h("div", { "aria-live": "polite" }, h("p", { class: "muted" }, "Загрузка…"));
  const stats = h("div", { class: "admin-kpis" });
  let requestId = 0;
  let searchTimer: number | undefined;

  const quickFilters = [
    ["", "Всего", "Все записи", "total"],
    ["active", "Активные", "Доступ разрешён", "active"],
    ["blocked", "Заблокированные", "Доступ ограничен", "blocked"],
  ] as const;
  const quickButtons = quickFilters.map(([status, label, note]) => {
    const value = h("strong", { class: "value" }, "—");
    const button = h("button", { type: "button", class: "stat admin-kpi-filter", "aria-pressed": "false" },
      h("span", { class: "label" }, label), value, h("span", { class: "delta" }, note));
    button.addEventListener("click", () => {
      params.set("status", status);
      const select = filters.find(control => control.name === "status");
      if (select) select.value = status;
      void load();
    });
    return { button, value };
  });

  async function load(page = 0): Promise<void> {
    clearTimeout(searchTimer);
    params.set("page", String(page));
    const id = ++requestId;
    content.setAttribute("aria-busy", "true");
    quickButtons.forEach(({ button }, index) =>
      button.setAttribute("aria-pressed", String(quickFilters[index][0] === (params.get("status") ?? ""))));
    try {
      const data = await options.loadPage(new URLSearchParams(params));
      if (id !== requestId) return;
      if (data.counts) {
        const counts = data.counts;
        quickButtons.forEach(({ value }, index) => { value.textContent = formatNumber(counts[quickFilters[index][3]]); });
        if (!stats.hasChildNodes()) stats.append(...quickButtons.map(({ button }) => button));
      }
      if (!data.items.length && page > 0) { void load(); return; }
      if (!data.items.length) {
        content.replaceChildren(h("div", { class: "empty-box" }, h("b", {}, options.emptyText)));
        return;
      }
      const focusedId = document.activeElement?.closest<HTMLElement>("[data-admin-record]")?.dataset.adminRecord;
      const body = h("tbody", {}, ...data.items.map((item) => {
        const row = options.buildRow(item, () => void load(page));
        row.dataset.adminRecord = String(item.id);
        return row;
      }));
      content.replaceChildren(h("div", { class: "table-wrap admin-table-wrap", tabindex: "0", role: "region", "aria-label": "Таблица результатов" },
        h("table", { class: "table" }, h("thead", {}, h("tr", {}, ...options.columns.map(title => h("th", { scope: "col" }, title)))), body)),
        buildPager(data.page, data.pageSize, data.total, data.items.length, load));
      if (focusedId) (body.querySelector<HTMLElement>(`[data-admin-record="${focusedId}"] .admin-identity`) ?? search)
        .focus({ preventScroll: true });
    } catch (error) {
      if (id !== requestId) return;
      content.replaceChildren(h("div", { class: "empty-box" }, h("b", {}, "Не удалось загрузить список"), errorText(error)));
    } finally {
      if (id === requestId) content.removeAttribute("aria-busy");
    }
  }

  const search = h("input", { type: "search", placeholder: options.searchPlaceholder,
    "aria-label": options.searchPlaceholder }) as HTMLInputElement;
  search.value = params.get("q") ?? "";
  search.addEventListener("input", () => {
    params.set("q", search.value);
    requestId++;
    clearTimeout(searchTimer);
    searchTimer = window.setTimeout(load, 250);
  });
  const filters = options.filters.map(({ name, label, choices }) => {
    const select = h("select", { "aria-label": label, name },
      ...choices.map(([value, text]) => h("option", { value }, text))) as HTMLSelectElement;
    select.value = params.get(name) ?? "";
    select.addEventListener("change", () => { params.set(name, select.value); void load(); });
    return select;
  });
  void load();
  return { load, element: h("section", { class: "admin-list" }, stats,
    h("div", { class: "filters-row admin-filters" }, h("label", { class: "search admin-search" }, icon("search"), search),
      ...filters, ...(options.extraControls ?? [])), content) };
}

export const statusFilter = { name: "status", label: "Состояние",
  choices: [["", "Все статусы"], ["active", "Активные"], ["blocked", "Заблокированные"]] as [string, string][] };
