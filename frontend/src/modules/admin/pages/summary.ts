import { can, getSession, restoreWorkspaceFromUrl } from "@shared/session";
import { accountName, userAvatar } from "@shared/ui/avatar";
import { segments } from "@shared/ui/compact-controls";
import { dateRangePicker, recentDays, type DateRange } from "@shared/ui/date-range";
import { h } from "@shared/ui/dom";
import { formatBytes, formatNumber } from "@shared/ui/format";
import { icon, type IconName } from "@shared/ui/icons";
import { mountLayout } from "@shared/ui/layout";
import { getAnalytics, type WorkspaceAnalytics, type ConversionAnalytics, type ResourceModel } from "../api";
import { activityChart, percent, percentLabel, statusChart } from "../components/analytics-charts";
import "./workspace-analytics.css";

await restoreWorkspaceFromUrl();
const session = await getSession();
const main = await mountLayout("summary");
if (!can(session, "viewLog")) {
  location.href = "/pages/catalog.html";
  await new Promise(() => {});
}
const team = session.team!;
const query = new URLSearchParams(location.search);
const defaultPeriod = recentDays(14);
function readDate(key: string): string {
  const value = query.get(key) ?? "";
  const date = new Date(value + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= "0100-01-01" &&
    Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : "";
}
let period = query.has("period") || query.has("from") || query.has("to")
  ? { from: readDate("from"), to: readDate("to") } : defaultPeriod;
if (period.from && period.to && period.from > period.to) period = defaultPeriod;
let tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
try {
  const requested = query.get("tz");
  if (requested) tz = new Intl.DateTimeFormat("ru", { timeZone: requested }).resolvedOptions().timeZone;
} catch {}
const storeKey = "workspaceAnalytics-" + team.teamId;
let metric: "models" | "jobs" = sessionStorage.getItem(storeKey + "-metric") === "jobs" ? "jobs" : "models";
let ranking: "size" | "triangles" = sessionStorage.getItem(storeKey + "-ranking") === "triangles" ? "triangles" : "size";
let workspace: WorkspaceAnalytics | null = null;
let currentTotals: AbortController | undefined;
let currentResources: AbortController | undefined;
let activityExpanded = false;

function periodParams(value: DateRange = period): Record<string, string> {
  return { ...(value.from ? { from: value.from } : {}), ...(value.to ? { to: value.to } : {}), tz };
}
function link(page: string, extra: Record<string, string> = {}): string {
  return "/pages/" + page + ".html?" + new URLSearchParams({ workspace: String(team.teamId), ...extra });
}
function historyLink(extra: Record<string, string> = {}): string {
  return link("jobs", { scope: "team", ...periodParams(), ...extra });
}
const picker = dateRangePicker({
  title: "Период сводки", value: period,
  presets: [{ label: "Сегодня", days: 1 }, { label: "7 дней", days: 7 }, { label: "14 дней", days: 14 },
    { label: "30 дней", days: 30 }, { label: "90 дней", days: 90 }, { label: "Всё время", days: null }],
  change: (value) => { period = value; activityExpanded = false; void loadPeriod(); },
});
const subtitle = h("p", {}, team.teamName + " · Рабочее пространство");
const page = h("div", { class: "workspace-analytics" },
  h("header", { class: "analytics-heading" }, h("div", {}, h("h1", {}, "Сводка"), subtitle), picker.trigger));
main.append(page);
function skeleton(): HTMLElement {
  return h("div", { class: "analytics-skeleton", role: "status", "aria-label": "Загрузка" }, h("i"), h("i"));
}
function createCard(title: string, caption = "", className = "", action?: HTMLElement) {
  const body = h("div", { class: "analytics-body" }, skeleton());
  const element = h("section", { class: "analytics-card " + className },
    h("header", {}, h("div", {}, h("h2", {}, title), caption ? h("p", {}, caption) : null), action ?? null), body);
  return { element, body };
}
function button(label: string, action: () => void): HTMLElement {
  const item = h("button", { type: "button", class: "btn small" }, label);
  item.addEventListener("click", action);
  return item;
}
function failure(retry: () => void, message = "Не удалось загрузить данные."): HTMLElement {
  return h("div", { class: "analytics-failure", role: "status" }, h("span", {}, message), button("Повторить", retry));
}
function empty(text: string): HTMLElement { return h("p", { class: "analytics-empty" }, text); }

const kpis = h("div", { class: "analytics-kpis" }, ...Array.from({ length: 4 }, () => h("section", { class: "analytics-card analytics-kpi" }, skeleton())));
const kpiCards = [...kpis.children] as HTMLElement[];
const graphTotal = h("span", { class: "analytics-graph-total" });
const graph = createCard("Активность конвертаций", "Количество запусков за период", "analytics-activity", graphTotal);
const results = createCard("Результаты конвертаций", "Распределение запусков", "analytics-results");
const errors = createCard("Причины ошибок", "Почему обработка не удалась");
const formats = createCard("Популярные форматы", "Целевые форматы конвертации");
const quality = createCard("Визуальная похожесть", "Оценки завершённых конвертаций");
const teamCard = createCard("Активность команды");
const storage = createCard("Хранилище", "Учтённые файлы рабочего пространства");
storage.element.hidden = true;
const sort = segments("Сортировка ресурсоёмких моделей",
  [{ value: "size", label: "Размер" }, { value: "triangles", label: "Треугольники" }], ranking,
  (value) => { if (value) { ranking = value; sessionStorage.setItem(storeKey + "-ranking", value); void loadResources(); } });
const resources = createCard("Ресурсоёмкие модели", "Характеристики текущих версий", "analytics-resources", sort.control);
function row(className: string, ...items: HTMLElement[]): HTMLElement { return h("div", { class: className }, ...items); }
page.append(kpis, row("analytics-row analytics-main-row", graph.element, results.element),
  row("analytics-row", errors.element, formats.element), row("analytics-row", quality.element, teamCard.element),
  storage.element, resources.element);

function kpi(element: HTMLElement, label: string, glyph: IconName, amount: number, href: string, secondary: HTMLElement,
  danger = false): void {
  const header = h("a", { href, title: "Открыть результаты", class: "analytics-kpi-link" },
    h("span", {}, label), icon(glyph), h("strong", { class: danger ? "analytics-danger" : "" }, formatNumber(amount)));
  element.replaceChildren(header, h("div", { class: "analytics-kpi-foot" }, secondary, h("a", { href, "aria-label": label + " — открыть" }, "↗")));
}
function stat(label: string, value: string): HTMLElement { return h("div", {}, h("span", {}, label), h("b", {}, value)); }
function barLink(label: string, count: number, total: number, href: string, danger = false, prefix?: HTMLElement): HTMLElement {
  return h("a", { class: danger ? "analytics-bar-link analytics-danger" : "analytics-bar-link", href, title: label + " — открыть результаты" },
    h("span", { class: "analytics-bar-title" }, prefix ?? null, h("span", {}, label)),
    h("span", { class: "analytics-bar-meta" }, h("b", {}, formatNumber(count)), h("small", {}, percentLabel(count, total)), h("span", { "aria-hidden": "true" }, "↗")),
    h("span", { class: "analytics-progress", "aria-hidden": "true" }, h("i", { style: "--share:" + percent(count, total) + "%" })));
}
const activityMetric = segments("Действия участников", [{ value: "models", label: "Добавление моделей" }, { value: "jobs", label: "Конвертации" }],
  metric, (value) => {
    if (!value) return;
    metric = value;
    sessionStorage.setItem(storeKey + "-metric", metric);
    activityExpanded = false;
    renderMembers();
  });
function renderMembers(): void {
  if (!workspace) return;
  const entries = workspace.activity.filter((person) => person[metric] > 0)
    .sort((a, b) => b[metric] - a[metric] || a.name.localeCompare(b.name, "ru"));
  const highest = entries[0]?.[metric] ?? 0;
  const list = h("div", { class: "analytics-team-list" });
  for (const person of (activityExpanded ? entries : entries.slice(0, 5))) {
    const href = metric === "models" ? link("catalog", { ...periodParams(), author: String(person.id) }) :
      historyLink({ user: String(person.id) });
    const item = barLink(person.name, person[metric], highest, href, false, userAvatar(person, "", team.teamId));
    const name = item.querySelector(".analytics-bar-title > span:last-child");
    name?.replaceWith(accountName(person));
    item.querySelector(".analytics-bar-meta small")?.remove();
    const log = h("a", { class: "analytics-inline-link", title: "Открыть журнал участника",
      href: link("log", { ...periodParams(), user: String(person.id) }) }, "В журнал ↗");
    list.append(h("div", { class: "analytics-team-line" }, item, log));
  }
  if (entries.length > 5) list.append(button(activityExpanded ? "Свернуть список" : "Все участники", () => {
    activityExpanded = !activityExpanded; renderMembers();
  }));
  teamCard.body.replaceChildren(activityMetric.control, entries.length ? list : empty("За выбранный период действий не было."));
}
function renderWorkspace(data: WorkspaceAnalytics): void {
  workspace = data;
  kpi(kpiCards[0], "Модели в каталоге", "box", data.models, link("catalog"),
    h("a", { href: link("catalog", periodParams()), class: "analytics-new", "aria-label": "Модели, добавленные за выбранный период" },
      "+" + formatNumber(data.newModels) + " за период"));
  kpi(kpiCards[1], "Участники", "users", data.members, link("members"),
    h("span", {}, data.newMembers ? "+" + formatNumber(data.newMembers) + " вступили за период" : "Новых за период нет"));
  renderMembers();
  const { source, result, textures } = data.storage;
  storage.element.hidden = source + result + textures === 0;
  storage.body.replaceChildren(row("analytics-storage",
    stat("Всего", formatBytes(source + result + textures)), stat("Исходные файлы", formatBytes(source)),
    stat("Результаты конвертации", formatBytes(result)), stat("Текстуры", formatBytes(textures))));
}
function renderConversions(data: ConversionAnalytics): void {
  const total = Object.values(data.status).reduce((sum, count) => sum + count, 0);
  const failed = data.status.failed;
  const avg = (data.dayCount ? total / data.dayCount : 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
  kpi(kpiCards[2], "Конвертации", "jobs", total, historyLink(), h("span", {}, avg + " в день"));
  kpi(kpiCards[3], "С ошибками", "warning", failed, historyLink({ status: "failed" }),
    h("span", {}, percentLabel(failed, total) + " от всех запусков"), true);
  graphTotal.textContent = total ? formatNumber(total) + " запусков" : "";
  graph.body.replaceChildren(activityChart(data, historyLink));
  if (total) graph.body.append(row("analytics-stats", stat("В среднем в день", avg),
    stat("Активных дней", formatNumber(data.activeDays) + " из " + formatNumber(data.dayCount)),
    stat("Пиковая активность", formatNumber(data.peak) + " запусков")));
  results.body.replaceChildren(statusChart(data, total, historyLink));
  errors.body.replaceChildren(...(data.errors.length ? data.errors.map((item) =>
    barLink(item.reason, item.count, failed, historyLink({ status: "failed", error: item.code }), true)) :
    [empty("Ошибок конвертации за выбранный период нет.")]));
  formats.body.replaceChildren(...(data.formats.length ? data.formats.map((item) =>
    barLink(item.format, item.count, total, historyLink({ format: item.format }))) : [empty("За выбранный период нет запусков.")]));
  const score = data.quality;
  const complete = score.scored + score.unscored;
  const gradeControls = h("div", { class: "analytics-score-links" });
  for (const [key, label, count] of [
    ["scored", "С оценкой", score.scored], ["unscored", "Без оценки", score.unscored],
    ["low", "Ниже " + score.threshold + "%", score.low], ["good", "От " + score.threshold + "%", score.good],
  ] as const) gradeControls.append(h("a", { href: historyLink({ score: key }) }, label, h("b", {}, formatNumber(count))));
  const scoreRanges = h("div", { class: "analytics-score-ranges" },
    h("span", {}, "По диапазону"), ...[["0", "49.99"], ["50", String(score.threshold - .01)], [String(score.threshold), "100"]].map(([min, max]) =>
      h("a", { href: historyLink({ score: "range", minScore: min, maxScore: max }) }, min + "–" + max.replace(".", ",") + "%")));
  quality.body.replaceChildren(complete ? h("div", { class: "analytics-score" },
    h("div", { class: "analytics-score-value" }, h("b", {}, score.average === null ? "—" : formatNumber(score.average) + "%"),
      h("span", {}, "Средняя оценка SSIM")),
    h("span", { class: "analytics-progress", "aria-hidden": "true" }, h("i", { style: "--share:" + (score.average ?? 0) + "%" })),
    gradeControls, score.scored ? scoreRanges : null) : empty("За выбранный период нет завершённых конвертаций."));
}
function renderResources(data: ResourceModel[]): void {
  if (!data.length) { resources.body.replaceChildren(empty("В каталоге пока нет моделей.")); return; }
  const list = h("div", { class: "analytics-rank-table", role: "table", "aria-label": "Ресурсоёмкие модели" },
    h("div", { class: "analytics-rank-head", role: "row" },
      ...["Модель", "Кто добавил", "Треугольники", "Размер"].map((label) => h("span", { role: "columnheader" }, label))));
  for (const [index, model] of data.entries()) {
    const href = link("model", { id: String(model.id) });
    const preview = model.hasPreview ? h("img", { loading: "lazy", alt: "", src: "/api/teams/" + team.teamId + "/models/" + model.id + "/preview" }) : icon("box");
    const arrow = h("span", { "aria-hidden": "true" }, "↗");
    list.append(h("div", { class: "analytics-rank-line", role: "row" },
      h("span", { role: "cell" }, h("a", { href, class: "analytics-rank-model" }, h("small", {}, String(index + 1)),
        h("span", { class: "analytics-preview" }, preview), h("span", {}, h("b", {}, model.name), model.format ? h("small", {}, model.format) : null))),
      h("span", { role: "cell", class: "analytics-rank-author" }, model.authorName),
      h("span", { role: "cell" }, formatNumber(model.triangles)), h("span", { role: "cell" }, formatBytes(model.sizeBytes), arrow)));
  }
  resources.body.replaceChildren(list,
    h("a", { class: "analytics-inline-link analytics-rank-link", href: link("catalog", { sort: ranking }) }, "Открыть в каталоге ↗"));
}
async function loadResources(): Promise<void> {
  currentResources?.abort();
  const request = new AbortController();
  currentResources = request;
  resources.element.setAttribute("aria-busy", "true");
  try {
    const data = await getAnalytics(team.teamId, "resources", new URLSearchParams({ sort: ranking }), request.signal);
    if (!request.signal.aborted) renderResources(data);
  } catch {
    if (!request.signal.aborted) resources.body.replaceChildren(failure(() => void loadResources()));
  } finally {
    if (!request.signal.aborted) resources.element.removeAttribute("aria-busy");
  }
}
async function loadPeriod(): Promise<void> {
  currentTotals?.abort();
  const request = new AbortController();
  currentTotals = request;
  page.setAttribute("aria-busy", "true");
  const params = new URLSearchParams(periodParams());
  const address = new URLSearchParams(params);
  address.set("workspace", String(team.teamId));
  if (!period.from && !period.to) address.set("period", "all");
  history.replaceState(history.state, "", location.pathname + "?" + address);
  const loadedWorkspace = getAnalytics(team.teamId, "workspace", params, request.signal).then((data) => {
    if (!request.signal.aborted) renderWorkspace(data);
  }).catch(() => {
    if (request.signal.aborted) return;
    workspace = null;
    for (const part of [kpiCards[0], kpiCards[1], teamCard.body]) part.replaceChildren(failure(() => void loadPeriod()));
    storage.element.hidden = true;
  });
  const loadedConversions = getAnalytics(team.teamId, "conversions", params, request.signal).then((data) => {
    if (!request.signal.aborted) renderConversions(data);
  }).catch(() => {
    if (request.signal.aborted) return;
    graphTotal.textContent = "";
    for (const part of [kpiCards[2], kpiCards[3], graph.body, results.body, errors.body, formats.body, quality.body]) {
      part.replaceChildren(failure(() => void loadPeriod()));
    }
  });
  await Promise.all([loadedWorkspace, loadedConversions]);
  if (!request.signal.aborted) page.removeAttribute("aria-busy");
}

const savedScroll = Number(history.state?.analyticsScroll ?? 0);
window.addEventListener("pagehide", () => history.replaceState({ ...history.state, analyticsScroll: window.scrollY }, ""));
await Promise.all([loadPeriod(), loadResources()]);
if (savedScroll) window.scrollTo(0, savedScroll);
