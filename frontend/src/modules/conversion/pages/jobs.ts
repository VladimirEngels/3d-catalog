import { formatSsim } from "@shared/ui/format";
import { can, getSession, restoreWorkspaceFromUrl } from "@shared/session";
import { dateRangeLabel } from "@shared/ui/date-range";
import { confirmAction, showMessage } from "@shared/ui/dialog";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { formatMoment } from "@shared/ui/format";
import { icon } from "@shared/ui/icons";
import { mountLayout, pageHead } from "@shared/ui/layout";
import { buildPager } from "@shared/ui/pager";
import { cancelJob, getJobs, type Job, type JobsResponse } from "../api";
import "../conversion.css";

await restoreWorkspaceFromUrl();
const main = await mountLayout("jobs");
const session = await getSession();

if (!can(session, "convert")) {
  location.href = "/pages/catalog.html";
  await new Promise(() => {});
}

const teamId = session.team!.teamId;
const GOOD_SCORE = 80;

const STATUS_NAMES: Record<Job["status"], string> = {
  queued: "В очереди",
  running: "Выполняется",
  done: "Готово",
  failed: "Ошибка",
};

const url = new URLSearchParams(location.search);
const historyFilters = new URLSearchParams();
for (const key of ["from", "to", "tz", "format", "error", "user", "score", "minScore", "maxScore", "scope"]) {
  const value = url.get(key);
  if (value) historyFilters.set(key, value);
}
if (session.team?.role !== "owner") historyFilters.delete("scope");
let tab = ["active", "queued", "running", "done", "failed"].includes(url.get("status") ?? "") ? url.get("status")! : "";
let page = 0;
let requestId = 0;
let lastRendered = "";
const tabBar = h("div", { class: "tabs" });
const chips = h("div", { class: "chips", "aria-label": "Применённые фильтры" });
const content = h("div", {});

function renderFilters(): void {
  const labels: { label: string; keys: string[] }[] = [];
  const from = historyFilters.get("from") ?? "", to = historyFilters.get("to") ?? "";
  if (from || to) labels.push({ label: dateRangeLabel({ from, to }), keys: ["from", "to", "tz"] });
  const format = historyFilters.get("format");
  if (format) labels.push({ label: "Формат " + format, keys: ["format"] });
  const error = historyFilters.get("error");
  const errorNames: Record<string, string> = { timeout: "Превышено время выполнения", geometry: "Ошибка геометрии модели",
    assets: "Не удалось прочитать файлы модели", unsupported: "Формат или свойства не поддерживаются",
    limit: "Превышен допустимый размер", other: "Другая ошибка конвертации" };
  if (error) labels.push({ label: errorNames[error] ?? "Причина ошибки", keys: ["error"] });
  const user = historyFilters.get("user");
  if (user) labels.push({ label: "Инициатор конвертации", keys: ["user"] });
  const score = historyFilters.get("score");
  const scoreNames: Record<string, string> = { scored: "С оценкой SSIM", unscored: "Без оценки SSIM",
    low: "SSIM ниже 80%", good: "SSIM от 80%" };
  if (score) labels.push({ label: scoreNames[score] ?? `SSIM ${historyFilters.get("minScore") ?? 0}–${historyFilters.get("maxScore") ?? 100}%`,
    keys: ["score", "minScore", "maxScore"] });
  if (historyFilters.get("scope") === "team") labels.push({ label: "Вся команда", keys: ["scope", "user"] });
  if (tab === "queued" || tab === "running") labels.push({ label: STATUS_NAMES[tab], keys: ["status"] });
  chips.hidden = !labels.length;
  chips.replaceChildren(...labels.map(({ label, keys }) => {
    const remove = h("button", { type: "button", class: "x", "aria-label": "Убрать: " + label }, "×");
    remove.addEventListener("click", () => {
      for (const key of keys) historyFilters.delete(key);
      if (keys.includes("status")) tab = "";
      page = 0;
      void load();
    });
    return h("span", { class: "chip" }, label, remove);
  }));
}

function buildStatus(job: Job): HTMLElement {
  const cell = h("td", {}, h("span", { class: `status ${job.status}` }, STATUS_NAMES[job.status]));
  if (job.status === "running") {
    cell.append(h("div", { class: "progress running-bar" }, h("div")));
  } else if (job.status === "queued") {
    const text =
      job.jobsBefore === 0 ? "Ожидает запуска" :
        `${historyFilters.get("scope") === "team" ? "От команды впереди" : "Ваших конвертаций впереди"}: ${job.jobsBefore}`;
    cell.append(h("div", { class: "muted job-note" }, text));
  } else if (job.status === "failed" && job.error) {
    cell.append(h("div", { class: "err-text" }, job.error));
  }
  const warnings = job.warnings ?? [];
  if (warnings.length) {
    cell.append(h("details", { class: "job-warnings" },
      h("summary", {}, `Предупреждения · ${warnings.length}`),
      h("ul", {}, ...warnings.map(warning => h("li", {}, warning)))));
  }
  return cell;
}

function buildQuality(job: Job): HTMLElement {
  if (job.quality === null) {
    return h("td", { class: "muted" }, "Без оценки");
  }
  return h("td", {},
    h("strong", { class: job.quality >= GOOD_SCORE ? "job-score-good" : "job-score-low" }, formatSsim(job.quality)),
    job.needsReview ? h("div", { class: "muted job-note" }, "Ручная проверка") : null);
}

function buildAction(job: Job): HTMLElement | null {
  const modelPage = `/pages/model.html?id=${job.modelId}&workspace=${teamId}`;

  if (job.status === "queued") {
    const button = h("button", { class: "btn small", type: "button" }, "Отменить");
    button.addEventListener("click", async () => {
      const agreed = await confirmAction(
        "Отменить конвертацию?",
        `Модель «${job.modelName}» останется в исходном формате.`,
        "Отменить",
      );
      if (!agreed) {
        return;
      }
      try {
        await cancelJob(teamId, job.id);
        await load();
      } catch (error) {
        showMessage("Не удалось отменить конвертацию", errorText(error));
      }
    });
    return button;
  }
  if (job.status === "failed") {
    return h("a", { class: "btn small", href: modelPage }, "Открыть модель");
  }
  if (job.status === "done" && job.resultFileId !== null) {
    return h(
      "div",
      { class: "job-actions" },
      h("a", { class: "btn small", href: `${modelPage}&result=${job.id}#quality` }, "Отчёт"),
      h(
        "a",
        {
          class: "btn small",
          href: `/api/teams/${teamId}/models/${job.modelId}/files/${job.resultFileId}/download`,
        },
        "Скачать",
      ),
    );
  }
  return null;
}

function buildRow(job: Job): HTMLElement {
  const preview = job.hasPreview
    ? h("img", {
        src: `/api/teams/${teamId}/models/${job.modelId}/preview?version=${job.sourceVersionId}`,
        alt: "",
        loading: "lazy",
      })
    : icon("box");

  return h(
    "tr",
    {},
    h(
      "td",
      {},
      h(
        "div",
        { class: "model-cell" },
        h("div", { class: "preview" }, preview),
        h("a", { href: `/pages/model.html?id=${job.modelId}&workspace=${teamId}&version=${job.sourceVersionId}` }, job.modelName),
      ),
    ),
    h(
      "td",
      {},
      `${job.sourceFormat} → ${job.targetFormat}`,
      h("div", { class: "muted job-note" }, `Исходная v${job.sourceVersionNumber}`),
      job.upscaleTextures ? h("div", { class: "muted job-note" }, "+ улучшение текстур") : null,
    ),
    buildStatus(job),
    buildQuality(job),
    h("td", { class: "muted" }, formatMoment(job.createdAt)),
    h("td", {}, buildAction(job)),
  );
}

function renderTabs(data: JobsResponse): void {
  const tabs: [string, string, number][] = [
    ["", "Все", data.counts.all],
    ["active", "Выполняются", data.counts.active],
    ["done", "Готово", data.counts.done],
    ["failed", "Ошибки", data.counts.failed],
  ];
  tabBar.replaceChildren(
    ...tabs.map(([id, label, count]) => {
      const link = h(
        "a",
        { href: "#", class: id === tab || (id === "active" && ["queued", "running"].includes(tab)) ? "active" : "tab" },
        label,
        h("span", { class: "count" }, String(count)),
      );
      link.addEventListener("click", (event) => {
        event.preventDefault();
        tab = id;
        page = 0;
        load();
      });
      return link;
    }),
  );
}

function render(data: JobsResponse): void {
  renderTabs(data);

  if (data.items.length === 0) {
    const text =
      data.counts.all === 0
        ? "Выберите модели в каталоге и нажмите «Сменить формат»."
        : "По выбранному фильтру ничего не найдено.";
    const title = data.counts.all === 0 ? "Конвертаций пока нет" : "Конвертации не найдены";
    content.replaceChildren(h("div", { class: "empty-box" }, h("b", {}, title), text));
    return;
  }

  const head = ["Модель", "Форматы", "Состояние", "Оценка качества", "Создано", ""];
  const total = data.total;
  content.replaceChildren(
    h(
      "div",
      { class: "table-wrap" },
      h(
        "table",
        { class: "table jobs-table" },
        h("thead", {}, h("tr", {}, ...head.map((title) => h("th", {}, title)))),
        h("tbody", {}, ...data.items.map(buildRow)),
      ),
    ),
    buildPager(data.page, data.pageSize, total, data.items.length, (newPage) => {
      page = newPage;
      load();
    }),
  );
}

async function load(background = false): Promise<void> {
  const current = ++requestId;
  if (!background) {
    renderFilters();
    const params = new URLSearchParams(historyFilters);
    if (tab) params.set("status", tab);
    if (url.has("workspace")) params.set("workspace", String(teamId));
    history.replaceState(history.state, "", location.pathname + (params.size ? "?" + params : ""));
  }
  try {
    const currentTab = tab;
    const currentPage = page;
    const data = await getJobs(teamId, currentTab, currentPage, historyFilters);
    const snapshot = JSON.stringify(data);
    if (current === requestId && (!background || snapshot !== lastRendered)) {
      lastRendered = snapshot;
      render(data);
    }
  } catch (error) {
    if (current !== requestId) return;
    lastRendered = "";
    content.replaceChildren(
      h("div", { class: "empty-box" }, h("b", {}, "Не удалось загрузить список конвертаций"), errorText(error)),
    );
  }
}

main.append(h("div", { class: "jobs-layout" },
  pageHead("Конвертация", "смена формата моделей и история конвертаций"),
  h(
    "div",
    { class: "demo-note" },
    "После конвертации доступен отчёт по геометрии, визуальной похожести и увеличению цветовых текстур, если оно выбрано.",
  ),
  tabBar,
  chips,
  content,
));
await load();
let refreshing = false;
setInterval(async () => {
  if (document.hidden || refreshing) return;
  refreshing = true;
  try {
    await load(true);
  } finally {
    refreshing = false;
  }
}, 2000);
