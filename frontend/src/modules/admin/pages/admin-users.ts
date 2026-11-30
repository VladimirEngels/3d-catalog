import { getSession } from "@shared/session";
import { h } from "@shared/ui/dom";
import { formatDate, formatNumber } from "@shared/ui/format";
import { accountName, userAvatar } from "@shared/ui/avatar";
import { mountLayout, pageHead } from "@shared/ui/layout";
import { getAdminUsers } from "../api";
import { adminStatus, openAdminDetail } from "../components/admin-detail";
import { buildAdminList, statusFilter } from "../components/admin-list";

const main = await mountLayout("admin-users", "admin");
const { user } = await getSession();
if (!user.isAdmin) { location.href = "/pages/catalog.html"; await new Promise(() => {}); }

const list = buildAdminList({
  searchPlaceholder: "Имя или email",
  columns: ["Пользователь", "Системная роль", "Команд", "Регистрация", "Последний вход", "Статус"],
  filters: [statusFilter,
    { name: "role", label: "Роль", choices: [["", "Все роли"], ["admin", "Администраторы"], ["user", "Пользователи"]] },
    { name: "sort", label: "Сортировка", choices: [["", "По регистрации"], ["name", "По имени"], ["login", "По последнему входу"]] }],
  emptyText: "Пользователи не найдены",
  loadPage: getAdminUsers,
  buildRow(item, reload) {
    const name = h("button", { type: "button", class: "admin-identity" },
      userAvatar(item, "admin-avatar", "admin"),
      h("span", {}, accountName(item, "strong"), h("small", {}, item.email)));
    name.addEventListener("click", () => void openAdminDetail("users", item.id, user.id, reload));
    return h("tr", {}, h("td", {}, name), h("td", {}, item.isAdmin ? "Администратор" : "Пользователь"),
      h("td", {}, formatNumber(item.teamCount)), h("td", {}, formatDate(item.createdAt)),
      h("td", {}, item.lastLogin ? formatDate(item.lastLogin) : "—"), h("td", {}, adminStatus(item.isBlocked)));
  },
});
main.append(pageHead("Пользователи", "Управление учётными записями"), list.element);
