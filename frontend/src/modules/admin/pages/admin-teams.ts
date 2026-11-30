import { getSession } from "@shared/session";
import { h } from "@shared/ui/dom";
import { formatBytes, formatDate, formatNumber } from "@shared/ui/format";
import { mountLayout, pageHead } from "@shared/ui/layout";
import { getAdminTeams } from "../api";
import { adminStatus, openAdminDetail, teamAvatar } from "../components/admin-detail";
import { buildAdminList, statusFilter } from "../components/admin-list";

const main = await mountLayout("admin-teams", "admin");
const { user } = await getSession();
if (!user.isAdmin) { location.href = "/pages/catalog.html"; await new Promise(() => {}); }

const list = buildAdminList({
  searchPlaceholder: "Название или владелец",
  columns: ["Команда", "Владельцы", "Участники", "Модели", "Объём файлов", "Создана", "Статус"],
  filters: [statusFilter, { name: "sort", label: "Сортировка", choices: [["", "По дате"], ["name", "По названию"], ["storage", "По объёму файлов"]] }],
  emptyText: "Команды не найдены",
  loadPage: getAdminTeams,
  buildRow(team, reload) {
    const name = h("button", { type: "button", class: "admin-identity" },
      teamAvatar(team.name), h("strong", {}, team.name));
    name.addEventListener("click", () => void openAdminDetail("teams", team.id, user.id, reload));
    return h("tr", {}, h("td", {}, name), h("td", {}, team.ownerNames.join(", ") || "—"),
      h("td", {}, formatNumber(team.memberCount)), h("td", {}, formatNumber(team.modelCount)),
      h("td", {}, formatBytes(team.diskBytes)), h("td", {}, formatDate(team.createdAt)), h("td", {}, adminStatus(team.isBlocked, true)));
  },
});
main.append(pageHead("Команды", "Управление рабочими пространствами"), list.element);
