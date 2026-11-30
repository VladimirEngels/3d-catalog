import { roleName } from "@shared/session";
import { accountName, initials, userAvatar, type AccountIdentity } from "@shared/ui/avatar";
import { h } from "@shared/ui/dom";
import { errorText, field } from "@shared/ui/form";
import { formatBytes, formatDate, formatMoment, formatNumber } from "@shared/ui/format";
import { icon } from "@shared/ui/icons";
import { getAdminDetails, setAdminBlocked, type AdminAudit, type AdminDetails, type AdminTeam, type AdminUser } from "../api";

type Kind = "users" | "teams";
type Target = { kind: Kind; id: number };

export function auditLabel(row: AdminAudit): string {
  if (row.action === "login") return "Вход администратора";
  const user = row.targetKind === "user";
  return row.action === "block" ? user ? "Пользователь заблокирован" : "Команда заблокирована"
    : user ? "Пользователь разблокирован" : "Команда разблокирована";
}

export function adminStatus(blocked: boolean, team = false): HTMLElement {
  return h("span", { class: blocked ? "status blocked" : "status done" },
    blocked ? team ? "Заблокирована" : "Заблокирован" : team ? "Активна" : "Активен");
}

export function teamAvatar(name: string, large = false): HTMLElement {
  return h("span", { class: "admin-avatar admin-team-avatar" + (large ? " large" : ""), "aria-hidden": "true" }, initials(name));
}

function personAvatar(identity: AccountIdentity, large = false) {
  return userAvatar(identity, "admin-avatar" + (large ? " large" : ""), "admin");
}

async function animatedClose(dialog: HTMLDialogElement): Promise<void> {
  if (!dialog.open || dialog.dataset.closing) return;
  dialog.dataset.closing = "true";
  await Promise.allSettled(dialog.getAnimations().map(animation => animation.finished));
  dialog.close();
}

function accessDialog(target: AdminUser | AdminTeam, save: (reason?: string) => Promise<void>, restoreFocus: () => void): void {
  const opener = document.activeElement;
  const user = "email" in target;
  const block = !target.isBlocked;
  const title = block ? "Заблокировать доступ?" : "Восстановить доступ?";
  const dialog = h("dialog", { class: "dialog native-confirm admin-block-confirm", "aria-label": title }) as HTMLDialogElement;
  const reason = h("textarea", { required: "", maxlength: "500", rows: "3", placeholder: "Укажите причину" }) as HTMLTextAreaElement;
  const error = h("p", { class: "err-text", role: "alert" });
  const cancel = h("button", { type: "button", class: "btn" }, "Отмена") as HTMLButtonElement;
  const cross = h("button", { type: "button", class: "btn small admin-icon-button", "aria-label": "Закрыть" }, icon("close"));
  const submit = h("button", { type: "submit", class: block ? "btn danger" : "btn primary" },
    block ? "Заблокировать" : "Разблокировать") as HTMLButtonElement;
  let saving = false;
  const sync = () => { submit.disabled = saving || (block && !reason.value.trim()); };
  const requestClose = () => { if (!saving) void animatedClose(dialog); };
  const form = h("form", {},
    h("header", {}, h("h2", {}, title), cross),
    h("div", { class: "admin-confirm-target" }, user ? personAvatar(target) : teamAvatar(target.name),
      h("div", {}, h("strong", {}, target.name), h("small", {}, user ? target.email : "Рабочее пространство"))),
    h("p", {}, block ? "Доступ будет закрыт сразу. Файлы и данные сохранятся." : "Пользователи снова смогут получить доступ согласно своим правам."),
    block ? field("Причина блокировки", reason) : null, error, h("div", { class: "form-actions" }, cancel, submit));
  cancel.addEventListener("click", requestClose);
  cross.addEventListener("click", requestClose);
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    else restoreFocus();
  }, { once: true });
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); requestClose(); });
  reason.addEventListener("input", sync);
  sync();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    saving = true;
    sync();
    try { await save(block ? reason.value.trim() : undefined); await animatedClose(dialog); }
    catch (cause) { error.textContent = errorText(cause); saving = false; sync(); }
  });
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  (block ? reason : cancel).focus();
}

export async function openAdminDetail(kind: Kind, id: number, selfId: number, reload: () => void): Promise<void> {
  const opener = document.activeElement;
  let target: Target = { kind, id };
  const previous: Target[] = [];
  let revision = 0;
  let changed = false;
  const title = h("h2", { id: "admin-drawer-title" });
  const close = h("button", { type: "button", class: "btn small admin-icon-button", "aria-label": "Закрыть" }, icon("close"));
  const back = h("button", { type: "button", class: "btn small admin-icon-button admin-drawer-back", "aria-label": "Предыдущая карточка", hidden: "" }, icon("down"));
  const content = h("div", { class: "admin-drawer-body" });
  const actionArea = h("footer", { class: "admin-drawer-actions", hidden: "" });
  const dialog = h("dialog", { class: "admin-drawer", "aria-labelledby": title.id },
    h("header", {}, back, title, close), content, actionArea) as HTMLDialogElement;
  close.addEventListener("click", () => void animatedClose(dialog));
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); void animatedClose(dialog); });
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    if (changed) reload();
  }, { once: true });
  back.addEventListener("click", () => {
    const last = previous.pop();
    if (last) { target = last; void render(true); }
  });

  function memberRow(member: AdminDetails["memberships"][number], person: boolean, email = false): HTMLElement {
    const button = h("button", { class: "admin-linked-row", type: "button" },
      person ? personAvatar(member) : teamAvatar(member.name),
      h("span", { class: "admin-row-copy" }, person ? accountName(member, "strong") : h("strong", {}, member.name),
        email && member.email ? h("small", {}, member.email) : null),
      h("span", { class: "admin-row-role" }, roleName[member.role]), icon("down"));
    button.addEventListener("click", () => {
      previous.push(target);
      target = { kind: person ? "users" : "teams", id: member.id };
      void render(true);
    });
    return h("li", {}, button);
  }
  const info = (rows: string[][]) => h("dl", { class: "admin-details" },
    ...rows.flatMap(([label, value]) => [h("dt", {}, label), h("dd", {}, value)]));
  const members = (label: string, items: HTMLElement[]) => h("section", {}, h("h3", {}, label),
    items.length ? h("ul", { class: "admin-detail-list" }, ...items) : h("p", { class: "muted" }, "Нет записей"));

  async function render(focus = false) {
    const current = ++revision;
    const userTarget = target.kind === "users";
    title.textContent = userTarget ? "Пользователь" : "Команда";
    back.hidden = !previous.length;
    if (focus) (back.hidden ? close : back).focus();
    content.replaceChildren(h("p", { role: "status", class: "muted" }, "Загрузка…"));
    content.scrollTop = 0;
    actionArea.hidden = true;
    try {
      const data = await getAdminDetails<AdminUser | AdminTeam>(target.kind, target.id);
      if (!dialog.open || current !== revision) return;
      const user = "email" in data;
      const audit = new URLSearchParams({ kind: user ? "user" : "team", target: String(data.id) });
      const latest = data.audit[0];
      content.replaceChildren(
        h("section", { class: "admin-entity" },
          h("div", { class: "admin-entity-identity" }, user ? personAvatar(data, true) : teamAvatar(data.name, true),
            h("div", {}, user ? accountName(data, "h3") : h("h3", {}, data.name),
              h("p", { class: "muted" }, user ? data.email : "Рабочее пространство"))),
          adminStatus(data.isBlocked, !user)),
        user ? info([["Системная роль", data.isAdmin ? "Системный администратор" : "Пользователь"],
          ["Регистрация", formatDate(data.createdAt)], ["Последний вход", data.lastLogin ? formatMoment(data.lastLogin) : "—"],
          ["Команд", formatNumber(data.teamCount)]])
          : h("section", {},
            h("div", { class: "admin-drawer-metrics" },
              ...[["Участники", formatNumber(data.memberCount)], ["Модели", formatNumber(data.modelCount)], ["Объём файлов", formatBytes(data.diskBytes)]]
                .map(([label, value]) => h("div", {}, h("span", {}, label), h("strong", {}, value)))),
            info([["Дата создания", formatDate(data.createdAt)]])),
        user ? members("Рабочие пространства", data.memberships.map(member => memberRow(member, false)))
          : members("Владельцы", data.memberships.filter(member => member.role === "owner").map(member => memberRow(member, true, true))),
        ...(!user ? [members("Участники", data.memberships.map(member => memberRow(member, true)))] : []),
        h("a", { href: "/pages/admin-audit.html?" + audit, class: "admin-linked-row admin-audit-link" }, icon("log"),
          h("span", { class: "admin-row-copy" }, h("strong", {}, "Административные действия"),
            latest ? h("small", {}, auditLabel(latest)) : null), icon("down")),
      );
      if (!user || data.id !== selfId) {
        const action = h("button", { class: data.isBlocked ? "btn" : "btn danger", type: "button" },
          icon(data.isBlocked ? "key" : "lock"), data.isBlocked ? "Разблокировать" : "Заблокировать");
        action.addEventListener("click", () => accessDialog(data, async reason => {
          await setAdminBlocked(target.kind, data.id, !data.isBlocked, reason);
          changed = true;
          await render();
        }, () => (actionArea.querySelector("button") ?? close).focus({ preventScroll: true })));
        actionArea.replaceChildren(action);
        actionArea.hidden = false;
      }
    } catch (error) {
      if (dialog.open && current === revision) content.replaceChildren(h("p", { class: "err-text", role: "alert" }, errorText(error)));
    }
  }
  title.textContent = kind === "users" ? "Пользователь" : "Команда";
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
  await render();
}
