import { can, getSession, restoreWorkspaceFromUrl } from "@shared/session";
import { accountName, userAvatar } from "@shared/ui/avatar";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { formatMoment } from "@shared/ui/format";
import { icon } from "@shared/ui/icons";
import { mountLayout, pageHead } from "@shared/ui/layout";
import { buildPager } from "@shared/ui/pager";
import { dateRangeLabel } from "@shared/ui/date-range";
import { getTeamLog, type LogFilters, type LogResponse } from "../api";

await restoreWorkspaceFromUrl();
const main = await mountLayout("log");
const session = await getSession();

if (!can(session, "viewLog")) {
  location.href = "/pages/catalog.html";
  await new Promise(() => {});
}

const team = session.team!;

const ACTION_NAMES: Record<string, string> = {
  login: "Вход",
  create: "Добавление",
  update: "Изменение",
  delete: "Удаление",
  download: "Скачивание",
  convert: "Конвертация",
  invite: "Приглашение",
};

const url = new URLSearchParams(location.search);
const filters: LogFilters = { user: url.get("user") ?? "", action: url.get("action") ?? "", days: "", query: "",
  from: url.get("from") ?? "", to: url.get("to") ?? "", tz: url.get("tz") ?? "" };
const initialRange = Boolean(filters.from || filters.to);
let page = 0;
let authorsLoaded = false;

function buildFilterSelect(
  label: string,
  options: [string, string][],
  onChange: (value: string) => void,
): HTMLSelectElement {
  const select = h("select", { "aria-label": label }) as HTMLSelectElement;
  for (const [value, text] of options) {
    select.append(h("option", { value }, text));
  }
  select.addEventListener("change", () => {
    onChange(select.value);
    page = 0;
    load();
  });
  return select;
}

const userSelect = buildFilterSelect("Участник", [["", "Все участники"]], (value) => {
  filters.user = value;
});
const actionSelect = buildFilterSelect(
  "Действие",
  [["", "Все действия"], ...Object.entries(ACTION_NAMES)],
  (value) => {
    filters.action = value;
  },
);
const periodSelect = buildFilterSelect(
  "Период",
  [
    ["", "За всё время"],
    ["7", "За неделю"],
    ["30", "За месяц"],
  ],
  (value) => {
    filters.days = value;
    filters.from = filters.to = filters.tz = "";
  },
);
if (initialRange) {
  periodSelect.append(h("option", { value: "custom", disabled: "" }, dateRangeLabel({ from: filters.from!, to: filters.to! })));
  periodSelect.value = "custom";
}
actionSelect.value = filters.action;

const searchInput = h("input", {
  type: "text",
  placeholder: "Поиск по описанию",
  "aria-label": "Поиск по описанию",
}) as HTMLInputElement;
let searchTimer: number | undefined;
searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    filters.query = searchInput.value;
    page = 0;
    load();
  }, 300);
});

const content = h("div", {});

function render(data: LogResponse): void {
  if (!authorsLoaded) {
    for (const author of data.authors) {
      userSelect.append(h("option", { value: String(author.id) }, author.name));
    }
    authorsLoaded = true;
    userSelect.value = filters.user;
  }

  if (data.items.length === 0) {
    content.replaceChildren(
      h("div", { class: "empty-box" }, h("b", {}, "Записей нет"), "Измените условия отбора."),
    );
    return;
  }

  const body = h("tbody");
  for (const item of data.items) {
    body.append(
      h(
        "tr",
        {},
        h("td", { class: "muted" }, formatMoment(item.createdAt)),
        h("td", {}, h("span", { class: "account-inline" },
          userAvatar({ id: item.userId, name: item.userName, avatarRevision: item.avatarRevision }, "", team.teamId),
          accountName({ id: item.userId, name: item.userName }))),
        h("td", {}, h("span", { class: "badge" }, ACTION_NAMES[item.action] ?? item.action)),
        h("td", { class: "file-name" },
          item.modelName ? (item.modelId
            ? h("a", { href: `/pages/model.html?id=${item.modelId}&workspace=${team.teamId}` }, item.modelName)
            : item.modelName) : null,
          item.versionNumber ? ` · v${item.versionNumber}` : null,
          item.modelName ? " — " : null,
          item.details ?? (item.action === "login" ? "Вход в систему" : "—"),
          item.modelId && item.currentModelName ? h("span", { class: "muted" }, " · Модель: ",
            h("a", { href: `/pages/model.html?id=${item.modelId}&workspace=${team.teamId}` }, item.currentModelName)) : null),
      ),
    );
  }
  content.replaceChildren(
    h(
      "div",
      { class: "table-wrap" },
      h(
        "table",
        { class: "table" },
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", {}, "Когда"),
            h("th", {}, "Кто"),
            h("th", {}, "Действие"),
            h("th", {}, "Что"),
          ),
        ),
        body,
      ),
    ),
    buildPager(data.page, data.pageSize, data.total, data.items.length, (newPage) => {
      page = newPage;
      load();
    }),
  );
}

async function load(): Promise<void> {
  try {
    render(await getTeamLog(team.teamId, filters, page));
  } catch (error) {
    content.replaceChildren(
      h("div", { class: "empty-box" }, h("b", {}, "Не удалось загрузить журнал"), errorText(error)),
    );
  }
}

main.append(
  pageHead("Журнал", "кто, когда и что сделал в команде"),
  h(
    "div",
    { class: "filters-row" },
    userSelect,
    actionSelect,
    periodSelect,
    h("label", { class: "search log-search" }, icon("search"), searchInput),
  ),
  content,
);
await load();
