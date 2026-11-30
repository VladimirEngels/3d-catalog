import { ApiError } from "@shared/api/http";
import { confirmAction } from "@shared/ui/dialog";
import { getSession, rememberTeam, roleName, switchTeam } from "@shared/session";
import type { TeamMembership, User } from "@shared/api/types";
import { accountName, initials, publishIdentity, type AccountIdentity } from "@shared/ui/avatar";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { icon, type IconName } from "@shared/ui/icons";
import { mountLayout } from "@shared/ui/layout";
import { anchorPopover } from "@shared/ui/popover";
import { createTeam, leaveTeam, updateProfile } from "../api";
import { showInvitationList } from "../components/invitation-list";
import { profileDialog } from "../components/profile-dialog";
import { openPasswordDialog } from "../components/profile-password";
import { profilePhoto } from "../components/profile-photo";
import "../profile.css";

const session = await getSession();
const main = await mountLayout("profile", session.user.isAdmin ? "admin" : "team");
const user = session.user;
function button(label: string, click: () => void, className = "btn", glyph?: IconName): HTMLButtonElement {
  const element = h("button", { type: "button", class: className }, glyph ? icon(glyph) : null, label) as HTMLButtonElement;
  element.addEventListener("click", click);
  return element;
}
function title(label: string, glyph: IconName, suffix?: HTMLElement): HTMLElement {
  return h("h2", {}, icon(glyph), label, suffix ?? null);
}
function card(...content: HTMLElement[]): HTMLElement {
  return h("section", { class: "profile-card" }, ...content);
}
const status = h("p", { class: "profile-status", role: "status" });
function report(message: string): void { status.textContent = message; }

function updateIdentity(patch: Partial<Pick<User, "name" | "avatarRevision">>): void {
  Object.assign(user, patch);
  publishIdentity(user);
}
const teamsLabel = h("span", { class: "profile-muted" });
const currentTeam = h("div", { class: "profile-current-team" });
const intro = card(h("div", { class: "profile-account" },
  profilePhoto(user, (avatarRevision, message) => { updateIdentity({ avatarRevision }); report(message); }),
  h("div", { class: "profile-who" }, accountName(user, "h2"), h("p", {}, user.email),
    user.isAdmin ? h("span", { class: "profile-role" }, icon("lock"), "Системный администратор") : teamsLabel),
  user.isAdmin ? null : currentTeam));
intro.classList.add("profile-intro");

const displayName = h("input", { type: "text", value: user.name, maxlength: "100", required: "",
  autocomplete: "nickname", "aria-label": "Отображаемое имя" }) as HTMLInputElement;
const email = h("input", { type: "email", value: user.email, readonly: "", autocomplete: "email", "aria-label": "Электронная почта" });
const nameError = h("p", { class: "profile-error", role: "alert" });
const save = h("button", { class: "btn primary", type: "submit" }, "Сохранить изменения") as HTMLButtonElement;
const cancel = button("Отмена", () => { displayName.value = user.name; nameError.textContent = ""; syncForm(); });
let savingName = false;
function syncForm(): void {
  const dirty = displayName.value.trim() !== user.name || displayName.value !== user.name;
  save.disabled = savingName || !displayName.value.trim() || displayName.value.trim() === user.name;
  cancel.hidden = !dirty;
  cancel.disabled = savingName;
  displayName.readOnly = savingName;
  const invalid = dirty && !displayName.value.trim();
  if (invalid) nameError.textContent = "Укажите отображаемое имя.";
  displayName.setAttribute("aria-invalid", String(invalid));
}
const nameForm = h("form", { class: "profile-name-form" },
  h("label", {}, "Отображаемое имя", displayName), nameError,
  h("label", {}, "Электронная почта", h("span", { class: "profile-email" }, icon("mail"), email)),
  h("div", { class: "profile-actions" }, cancel, save));
displayName.addEventListener("input", () => { nameError.textContent = ""; syncForm(); });
nameForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (save.disabled) return;
  savingName = true; syncForm(); nameError.textContent = "";
  try {
    const { name } = await updateProfile(displayName.value.trim());
    displayName.value = name;
    updateIdentity({ name });
    report("Личные данные сохранены.");
  } catch (cause) {
    nameError.textContent = errorText(cause);
  } finally {
    savingName = false; syncForm();
  }
});
window.addEventListener("account-identity", (event) => {
  const identity = (event as CustomEvent<AccountIdentity>).detail;
  if (identity.id !== user.id) return;
  if (displayName.value === user.name) displayName.value = identity.name;
  Object.assign(user, identity);
  syncForm();
});
syncForm();

const change = button("Изменить", () => openPasswordDialog(change, user.email,
  () => report("Пароль успешно изменён. На других устройствах нужно войти снова.")));
const security = card(title("Безопасность", "lock"),
  h("div", { class: "profile-security-row" }, h("span", { class: "profile-icon" }, icon("key")),
    h("div", {}, h("strong", {}, "Пароль"), h("small", {}, "Управление паролем учётной записи")), change));

const teamList = h("ul", { class: "profile-teams-list" });
const teamCount = h("span", { class: "profile-muted" });
const search = h("input", { type: "search", class: "profile-team-search", placeholder: "Найти команду…", "aria-label": "Найти команду" }) as HTMLInputElement;
const notices = h("div");
notices.hidden = true;
const create = button("Создать", () => {
  const input = h("input", { type: "text", required: "", maxlength: "100", placeholder: "Введите название команды",
    "aria-label": "Название команды" }) as HTMLInputElement;
  const { confirm } = profileDialog("Создать команду", "team", create, h("label", {}, "Название команды", input),
    "Создать команду", async (close, error) => {
      try {
        const teamName = input.value.trim();
        const { teamId } = await createTeam(teamName);
        close();
        if (!session.team) { switchTeam(teamId); return; }
        session.teams.push({ teamId, teamName, role: "owner" });
        updateTeams();
        report("Команда создана.");
      } catch (cause) { error.textContent = errorText(cause); }
    });
  confirm.disabled = true;
  input.addEventListener("input", () => { confirm.disabled = !input.value.trim() || confirm.hasAttribute("aria-busy"); });
}, "btn", "plus");
const teamHeader = h("div", { class: "profile-teams-head" }, title("Мои команды", "users", teamCount), create);
const teams = card(teamHeader, search, teamList);
let disposeMenus: (() => void)[] = [];

function teamRow(team: TeamMembership): HTMLElement {
  const active = session.team?.teamId === team.teamId;
  const jump = button("Перейти ↗", () => switchTeam(team.teamId), "profile-team-jump");
  const trigger = button("", () => {}, "profile-team-more", "more");
  trigger.setAttribute("aria-label", "Действия команды «" + team.teamName + "»");
  const menu = h("div", { class: "profile-menu", "aria-label": "Действия команды" });
  disposeMenus.push(anchorPopover(trigger, menu));
  if (!active) menu.append(button("Перейти в команду", () => switchTeam(team.teamId), "", "team"));
  if (team.role === "owner") {
    const link = h("a", { href: "/pages/members.html" }, icon("users"), "Управление участниками");
    link.addEventListener("click", () => rememberTeam(team.teamId));
    menu.append(link);
  }
  menu.append(button("Выйти из команды", () => {
    menu.hidePopover();
    const content = h("p", {}, "Вернуться в команду можно будет по новому приглашению.");
    profileDialog("Выйти из команды «" + team.teamName + "»?", "logout", trigger, content,
      "Выйти из команды", async (close, error) => {
        try {
          try {
            await leaveTeam(team.teamId);
          } catch (cause) {
            if (!(cause instanceof ApiError) || cause.details?.privateModels !== true) throw cause;
            if (!await confirmAction("Выйти из команды с личными моделями?",
              `${cause.message} Если всё же выйти, модели останутся личными, а доступ вернётся только после восстановления членства.`,
              "Всё равно выйти")) return;
            await leaveTeam(team.teamId, true);
          }
          close();
          session.teams = session.teams.filter(({ teamId }) => teamId !== team.teamId);
          if (active) {
            if (session.teams[0]) switchTeam(session.teams[0].teamId);
            else location.href = "/pages/profile.html";
            return;
          }
          updateTeams();
          create.focus();
          report("Вы вышли из команды.");
        } catch (cause) { error.textContent = errorText(cause); }
      });
  }, "profile-danger", "logout"));
  return h("li", {}, h("span", { class: "profile-team-avatar", "aria-hidden": "true" }, initials(team.teamName)),
    h("div", {}, h("strong", {}, team.teamName), h("small", {}, roleName[team.role])),
    active ? h("span", { class: "profile-muted" }, "Текущая") : jump, trigger);
}
function renderTeams(): void {
  disposeMenus.forEach((dispose) => dispose());
  disposeMenus = [];
  const term = search.value.trim().toLowerCase();
  const list = session.teams.filter(({ teamName }) => teamName.toLowerCase().includes(term))
    .sort((a, b) => Number(b.teamId === session.team?.teamId) - Number(a.teamId === session.team?.teamId));
  teamList.replaceChildren(...list.map(teamRow));
  if (!list.length) teamList.append(h("li", { class: "profile-muted" },
    term ? "Команды не найдены" : "Вы пока не состоите ни в одной команде"));
}
function updateTeams(): void {
  const count = session.teams.length;
  const word = new Intl.PluralRules("ru-RU").select(count);
  teamsLabel.textContent = count + " " + (word === "one" ? "команда" : word === "few" ? "команды" : "команд");
  teamCount.textContent = String(count);
  search.hidden = count <= 6;
  if (search.hidden) search.value = "";
  currentTeam.replaceChildren(h("small", {}, "Текущее рабочее пространство"),
    h("div", {}, h("strong", {}, session.team?.teamName ?? "Команда не выбрана"),
      session.team ? h("span", { class: "profile-role" }, roleName[session.team.role]) : null));
  renderTeams();
  window.dispatchEvent(new Event("team-memberships"));
}
search.addEventListener("input", renderTeams);
if (!user.isAdmin) updateTeams();

main.append(h("div", { class: user.isAdmin ? "profile-page profile-system-admin" : "profile-page" },
  h("header", { class: "profile-heading" }, h("h1", {}, "Профиль"), h("p", {}, user.isAdmin ? "Личные данные и безопасность учётной записи" : "Управление учётной записью и командами")),
  intro, h("div", { class: "profile-columns" },
    h("div", { class: "profile-stack" }, card(title("Личные данные", "person"), nameForm), security),
    user.isAdmin ? null : h("div", { class: "profile-stack" }, teams, notices)), status));
if (!user.isAdmin) {
  void showInvitationList(notices);
  if (new URLSearchParams(location.search).has("newTeam")) create.click();
}
