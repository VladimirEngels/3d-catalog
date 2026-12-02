import { supportButton } from "./support";
import { can, roleName, switchTeam, type Action, type Session } from "@shared/session";
import { h } from "./dom";
import { accountName, initials, userAvatar } from "./avatar";
import { icon, type IconName } from "./icons";
import "../styles/sidebar.css";

interface NavItem {
  id: string;
  label: string;
  icon: IconName;
  needs?: Action;
}

const mainNav: NavItem[] = [
  { id: "catalog", label: "Каталог", icon: "box" },
  { id: "collections", label: "Коллекции", icon: "folders" },
  { id: "jobs", label: "Конвертация", icon: "jobs", needs: "convert" },
];
const ownerNav: NavItem[] = [
  { id: "members", label: "Участники", icon: "users", needs: "manageTeam" },
  { id: "log", label: "Журнал", icon: "fileClock", needs: "viewLog" },
  { id: "summary", label: "Сводка", icon: "chart", needs: "viewLog" },
];
const adminNav: NavItem[] = [
  { id: "admin", label: "Статистика", icon: "chart" },
  { id: "admin-users", label: "Пользователи", icon: "users" },
  { id: "admin-teams", label: "Команды", icon: "team" },
  { id: "admin-audit", label: "Журнал системы", icon: "log" },
];

const COLLAPSED_KEY = "sidebarCollapsed";
const desktop = matchMedia("(min-width: 1101px)");

function glyph(name: IconName): SVGSVGElement {
  const element = icon(name);
  element.setAttribute("aria-hidden", "true");
  return element;
}

function popoverButton(id: string, label: string, ...children: Node[]): HTMLElement {
  return h("button", {
    type: "button", class: "sidebar-switch", "aria-label": label, popovertarget: id,
  }, ...children);
}

function buildTeamSwitch(session: Session): HTMLElement {
  const name = session.team?.teamName ?? "Нет команды";
  const role = session.team ? roleName[session.team.role] : "Выберите каталог";
  const button = popoverButton("sidebar-teams", "Сменить каталог. " + name,
    h("span", { class: "sidebar-avatar", "aria-hidden": "true" }, session.team ? initials(name) : "?"),
    h("span", { class: "sidebar-copy" }, h("strong", { class: "sidebar-ellipsis" }, name), h("span", {}, role)),
    h("span", { class: "sidebar-copy sidebar-end" }, glyph("down")));
  button.classList.add("team-switch");
  button.dataset.hint = name;
  const menu = h("div", { class: "sidebar-popover team-menu", id: "sidebar-teams", popover: "auto", "aria-label": "Доступные каталоги" });
  function fillMenu(): void {
    menu.replaceChildren();
    for (const team of session.teams) {
      if (team.teamId === session.team?.teamId) continue;
      const link = h("a", { href: "#" }, glyph("team"), h("span", {}, team.teamName));
      link.addEventListener("click", (event) => {
        event.preventDefault();
        switchTeam(team.teamId);
      });
      menu.append(link);
    }
    menu.append(h("a", { href: "/pages/profile.html?newTeam" }, glyph("plus"), "Новая команда"));
  }
  fillMenu();
  window.addEventListener("team-memberships", fillMenu);
  return h("div", { class: "sidebar-workspace" }, button, menu);
}

function buildProfile(session: Session): HTMLElement {
  const name = session.user.name;
  const button = popoverButton("sidebar-profile", "Мой аккаунт. " + name,
    userAvatar(session.user, "sidebar-avatar"),
    h("span", { class: "sidebar-copy" }, accountName(session.user, "strong", "sidebar-ellipsis"), h("span", {}, "Мой аккаунт")),
    h("span", { class: "sidebar-copy sidebar-end" }, glyph("more")));
  button.classList.add("sidebar-profile-trigger");
  button.dataset.hint = name;
  window.addEventListener("account-identity", (event) => {
    const identity = (event as CustomEvent<{ id: number; name: string }>).detail;
    if (identity.id === session.user.id) {
      button.setAttribute("aria-label", "Мой аккаунт. " + identity.name);
      button.dataset.hint = identity.name;
    }
  });
  const profile = h("a", { class: "sidebar-account-item", href: "/pages/profile.html" }, glyph("users"),
    h("span", {}, "Мой аккаунт", !session.user.isAdmin && session.invitationCount > 0
      ? h("small", {}, `Приглашения: ${session.invitationCount}`) : null));
  const menu = h("div", { class: "sidebar-popover sidebar-profile-menu", id: "sidebar-profile", popover: "auto", "aria-label": "Действия аккаунта" },
    profile,
    h("a", { class: "sidebar-account-item", href: "/pages/settings.html" }, glyph("settings"), "Настройки"),
    session.user.isAdmin ? null : supportButton("sidebar-account-item", true),
    h("a", { href: "/pages/login.html?logout", class: "sidebar-account-item sidebar-sign-out" }, glyph("logout"), "Выйти"));
  return h("div", { class: "sidebar-footer" }, button, menu);
}

export function buildSidebar(session: Session, active: string, area: "team" | "admin"): HTMLElement {
  const sidebar = h("aside", { class: "sidebar" });
  const brand = h("a", { class: "sidebar-brand", href: area === "admin" ? "/pages/admin.html" : "/pages/catalog.html", "aria-label": "3D-Каталог" },
    h("span", { class: "sidebar-mark", "aria-hidden": "true" }, "3D"),
    h("span", { class: "sidebar-copy" }, "Каталог", area === "admin" ? h("small", {}, "Админ") : null));
  const collapse = h("button", { class: "sidebar-collapse", type: "button", "aria-controls": "sidebar-content" }, glyph("sidebar"));
  const mobile = h("button", {
    type: "button", class: "mobile-menu-toggle", "aria-expanded": "false", "aria-controls": "sidebar-content",
  }, glyph("sidebar"), "Меню");
  const nav = h("nav", { class: "sidebar-nav", "aria-label": "Разделы приложения" });
  const groups = area === "admin"
    ? [{ label: "Администрирование", items: adminNav }]
    : [{ label: "Основное", items: mainNav }, { label: "Команда", items: ownerNav }];
  for (const { label, items } of groups) {
    const links = items.filter((item) => !item.needs || can(session, item.needs));
    if (!links.length) continue;
    nav.append(h("section", { class: "sidebar-group", "aria-label": label },
      h("div", { class: "sidebar-group-label sidebar-copy", "aria-hidden": "true" }, label),
      ...links.map((item) => {
        const link = h("a", { href: `/pages/${item.id}.html`, "data-section": item.id, "aria-label": item.label, "data-hint": item.label },
          glyph(item.icon), h("span", { class: "sidebar-copy" }, item.label));
        if (item.id === active) {
          link.setAttribute("aria-current", "page");
          link.append(h("span", { class: "sidebar-indicator", "aria-hidden": "true" }));
        }
        return link;
      })));
  }

  const tip = h("div", { class: "sidebar-tip", popover: "manual", "aria-hidden": "true" });
  const content = h("div", { class: "sidebar-content", id: "sidebar-content" },
    area === "team" ? buildTeamSwitch(session) : null, nav, buildProfile(session));
  sidebar.append(h("header", { class: "sidebar-header" }, brand, collapse, mobile), content, tip);

  const setCollapsed = (value: boolean) => {
    sidebar.toggleAttribute("data-collapsed", value);
    const label = value ? "Развернуть боковую панель" : "Свернуть боковую панель";
    collapse.setAttribute("aria-expanded", String(!value));
    collapse.setAttribute("aria-label", label);
    collapse.title = label;
    brand.tabIndex = value && desktop.matches ? -1 : 0;
  };
  setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "true");
  desktop.addEventListener("change", () => setCollapsed(sidebar.hasAttribute("data-collapsed")));
  collapse.addEventListener("click", () => {
    const value = !sidebar.hasAttribute("data-collapsed");
    hideTip();
    setCollapsed(value);
    localStorage.setItem(COLLAPSED_KEY, String(value));
  });
  mobile.addEventListener("click", () => {
    mobile.setAttribute("aria-expanded", String(sidebar.classList.toggle("menu-open")));
  });

  let tipAnchor: HTMLElement | undefined;
  let tipFrame = 0;
  function hideTip(): void {
    cancelAnimationFrame(tipFrame);
    tip.hidePopover();
    tipAnchor?.classList.remove("sidebar-tip-anchor");
    tipAnchor = undefined;
  }
  for (const target of sidebar.querySelectorAll<HTMLElement>("[data-hint]")) {
    const showTip = () => {
      const label = target.querySelector(".sidebar-ellipsis");
      const abbreviated = label && label.scrollWidth > label.clientWidth;
      if (!(desktop.matches && sidebar.hasAttribute("data-collapsed")) && !abbreviated) return;
      hideTip();
      tipFrame = requestAnimationFrame(() => {
        if (sidebar.querySelector(".sidebar-popover:popover-open")) return;
        tipAnchor = target;
        target.classList.add("sidebar-tip-anchor");
        tip.textContent = target.dataset.hint ?? "";
        tip.showPopover();
      });
    };
    target.addEventListener("pointerenter", (event) => { if (event.pointerType !== "touch") showTip(); });
    target.addEventListener("pointerleave", hideTip);
    target.addEventListener("focus", showTip);
    target.addEventListener("blur", hideTip);
    target.addEventListener("click", hideTip);
  }
  const routeKey = "sidebarRoute-" + area;
  const lastRoute = sessionStorage.getItem(routeKey);
  sessionStorage.setItem(routeKey, active);
  requestAnimationFrame(() => {
    const current = nav.querySelector<HTMLElement>('[aria-current="page"]');
    if (!current || !nav.clientHeight) return;
    if (current.offsetTop + current.offsetHeight > nav.clientHeight) {
      nav.scrollTop = current.offsetTop + current.offsetHeight - nav.clientHeight;
    }
    if (!lastRoute || lastRoute === active || matchMedia("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "off") return;
    const previous = Array.from(nav.querySelectorAll<HTMLElement>("[data-section]")).find((link) => link.dataset.section === lastRoute);
    if (previous) current.querySelector(".sidebar-indicator")?.animate(
      [{ transform: `translateY(${previous.offsetTop - current.offsetTop}px)` }, { transform: "translateY(0)" }],
      { duration: 200, easing: "ease-out" });
  });
  return sidebar;
}
