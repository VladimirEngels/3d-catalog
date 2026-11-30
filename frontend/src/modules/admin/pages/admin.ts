import { getSession } from "@shared/session";
import { drawColumns } from "@shared/ui/charts";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { formatBytes, formatNumber } from "@shared/ui/format";
import { mountLayout, pageHead } from "@shared/ui/layout";
import { getSystemStats, type SystemStats } from "../api";
import { buildChartPanel, buildPeriodSelect, buildStat, percent } from "../components/report-parts";
import "../admin.css";

const main = await mountLayout("admin", "admin");
const { user } = await getSession();
if (!user.isAdmin) { location.href = "/pages/catalog.html"; await new Promise(() => {}); }
const content = h("div", { class: "admin-dashboard", "aria-live": "polite" }, h("p", { class: "admin-loading", role: "status" }, "Загружаем статистику…"));
const panel = (title: string, items: HTMLElement, subtitle = "") => buildChartPanel(title, subtitle, items);
const metrics = (rows: [string | HTMLElement, string | HTMLElement][]) =>
  h("dl", { class: "admin-metrics" }, ...rows.flatMap(([name, value]) => [h("dt", {}, name), h("dd", {}, value)]));
const status = (available: boolean, yes = "Доступно", no = "Недоступно") =>
  h("span", { class: available ? "status done" : "status blocked" }, available ? yes : no);

function bars(rows: { label: string; value: number; text: string }[], total: number, empty: string, errors = false): HTMLElement {
  if (!rows.length) return h("p", { class: "muted" }, empty);
  return h("div", { class: errors ? "admin-bars admin-errors" : "admin-bars" }, ...rows.map(({ label, value, text }) => h("div", {},
    h("span", {}, label), h("strong", {}, text),
    h("progress", { value: String(value), max: String(total || 1), "aria-label": label }))));
}

function render(data: SystemStats): void {
  const chart = h("div", { class: "chart" });
  const done = data.jobs ? data.doneJobs / data.jobs * 100 : 0;
  const failed = data.jobs ? (data.doneJobs + data.failedJobs) / data.jobs * 100 : 0;
  const ring = h("div", { class: "admin-ring", style: `--done:${done}%;--failed:${failed}%`, "aria-hidden": "true" },
    h("span", {}, h("strong", {}, formatNumber(data.jobs)), h("small", {}, "запусков")));
  const legend = (text: string, tone = "") => h("span", {}, h("i", { class: "admin-result-dot " + tone }), text);
  const other = data.jobs - data.doneJobs - data.failedJobs;
  content.replaceChildren(
    h("div", { class: "admin-kpis" },
      buildStat("Пользователей", formatNumber(data.users), `+${data.newUsers} за период`),
      buildStat("Команд", formatNumber(data.teams), `+${data.newTeams} за период`),
      buildStat("Моделей", formatNumber(data.models), "Во всех командах"),
      buildStat("Объём файлов", formatBytes(data.diskBytes), "По данным каталога"),
      buildStat("Конвертаций", formatNumber(data.jobs), "За выбранный период"),
      buildStat("С ошибками", formatNumber(data.failedJobs), percent(data.failedJobs, data.jobs) + " от запусков")),
    h("div", { class: "admin-overview" },
      panel("Активность конвертаций", data.jobs ? chart : h("p", { class: "panel-empty" }, "За этот период запусков не было"), "Запуски по дням"),
      panel("Результаты операций", h("div", {}, ring, metrics([
        [legend("Завершены", "ok"), formatNumber(data.doneJobs)], [legend("С ошибками", "err"), formatNumber(data.failedJobs)], [legend("Ожидают или выполняются"), formatNumber(other)],
      ])))),
    h("div", { class: "admin-operations" },
      panel("Состояние системы", metrics([
        ["Приложение", status(true)], ["PostgreSQL", status(true)], ["Хранилище", status(data.storageAvailable)],
        ["Обработчик", status(data.queue.worker, "Активен", "Неактивен")],
      ])),
      panel("Очередь обработки", h("div", {},
        h("div", { class: "admin-queue-metrics" },
          buildStat("Ожидают", formatNumber(data.queue.queued), ""),
          buildStat("Выполняются", formatNumber(data.queue.running), "")),
        metrics([["Дольше всего в очереди", data.queue.oldestSeconds === null ? "—" : `${formatNumber(data.queue.oldestSeconds)} с`]])),
        "Текущее состояние"),
      panel("Причины ошибок", bars(data.errors.map(row => ({
        label: row.reason, value: row.count, text: `${formatNumber(row.count)} · ${percent(row.count, data.failedJobs)}`,
      })), data.failedJobs, "За этот период ошибок не было", true))),
    panel("Объём файлов по командам", bars(data.storageTeams.map(row => ({
      label: row.name, value: row.bytes, text: formatBytes(row.bytes),
    })), data.diskBytes, "В каталоге пока нет файлов"), "Учтённые размеры файлов и текстур"),
  );
  if (data.jobs) drawColumns(chart, data.jobsByDay.map(item => item.day), data.jobsByDay.map(item => item.count), "запусков");
}

let requestId = 0;
async function load(days: string): Promise<void> {
  const id = ++requestId;
  content.setAttribute("aria-busy", "true");
  try {
    const data = await getSystemStats(days);
    if (id === requestId) render(data);
  } catch (error) {
    if (id === requestId) content.replaceChildren(h("div", { class: "empty-box" }, h("b", {}, "Не удалось загрузить статистику"), errorText(error)));
  } finally {
    if (id === requestId) content.removeAttribute("aria-busy");
  }
}

main.append(pageHead("Статистика системы", "Обзор работы 3D-Каталога", [buildPeriodSelect("14", load)]), content);
await load("14");
