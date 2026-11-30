import { dateRangePicker } from "@shared/ui/date-range";
import { getSession } from "@shared/session";
import { icon } from "@shared/ui/icons";
import { h } from "@shared/ui/dom";
import { formatMoment } from "@shared/ui/format";
import { mountLayout, pageHead } from "@shared/ui/layout";
import { getAdminAudit } from "../api";
import { auditLabel } from "../components/admin-detail";
import { buildAdminList } from "../components/admin-list";

const main = await mountLayout("admin-audit", "admin");
const { user } = await getSession();
if (!user.isAdmin) { location.href = "/pages/catalog.html"; await new Promise(() => {}); }

const source = new URLSearchParams(location.search);
const params = new URLSearchParams();
const target = source.get("target");
const kind = source.get("kind");
const scoped = Boolean(target && (kind === "user" || kind === "team"));
if (scoped) {
  params.set("target", target!);
  params.set("kind", kind!);
}
const scope = h("div", { class: "admin-audit-scope", hidden: "" },
  h("span", {}, kind === "team" ? "События выбранной команды" : "События выбранного пользователя"),
  h("a", { href: "/pages/admin-audit.html" }, "Все объекты"));
scope.hidden = !scoped;
const actors = h("select", { "aria-label": "Исполнитель" }) as HTMLSelectElement;
actors.append(h("option", { value: "" }, "Все исполнители"));
const dates = dateRangePicker({
  title: "Период журнала системы", value: { from: "", to: "" },
  presets: [{ days: null, label: "За всё время" }, { days: 7, label: "7 дней" }, { days: 30, label: "30 дней" }],
  side: "below",
  change({ from, to }) {
    params.set("from", from);
    params.set("to", to);
    params.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone);
    void list.load();
  },
});
const list = buildAdminList({
  searchPlaceholder: "Поиск событий",
  columns: ["Событие", "Объект", "Исполнитель", "Дата и время", "Результат", "Причина"],
  filters: [
    { name: "action", label: "Событие", choices: [["", "Все события"], ["login", "Вход"], ["block", "Блокировка"], ["unblock", "Разблокировка"]] },
  ],
  extraControls: [actors, dates.trigger], params,
  emptyText: "Административные события не найдены",
  async loadPage(query) {
    const data = await getAdminAudit(query);
    actors.replaceChildren(h("option", { value: "" }, "Все исполнители"),
      ...data.actors.map(({ name, id }) => h("option", { value: String(id) }, name)));
    actors.value = params.get("actor") ?? "";
    return data;
  },
  buildRow(row) {
    return h("tr", {}, h("td", {}, h("span", { class: "admin-event" }, icon(row.action === "login" ? "key" : row.action === "block" ? "lock" : "person"), auditLabel(row))), h("td", {}, row.targetLabel),
      h("td", {}, row.actorName ?? "—"), h("td", {}, h("time", { datetime: row.createdAt }, formatMoment(row.createdAt))),
      h("td", {}, h("span", { class: "status done" }, "Выполнено")), h("td", {}, row.reason ? h("span", { class: "admin-audit-reason", title: row.reason }, row.reason) : "—"));
  },
});
actors.addEventListener("change", () => { params.set("actor", actors.value); void list.load(); });
main.append(pageHead("Журнал системы", "История административных действий"), scope, list.element);
