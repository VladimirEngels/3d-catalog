import "@shared/styles/index.css";
import { changeSetting, readSettings, type SiteSettings } from "@shared/settings";
import { h } from "@shared/ui/dom";
import { icon } from "@shared/ui/icons";
import { supportButton } from "@shared/ui/support";
import "../public.css";

export function publicLayout(content: HTMLElement, login = "/pages/login.html", register = "/pages/register.html"): void {
  const theme = h("button", { class: "btn public-theme", type: "button" });
  const themes: SiteSettings["theme"][] = ["light", "dark", "system"];
  const labels = { light: "светлую", dark: "тёмную", system: "системную" };
  const modes = { light: "Светлая", dark: "Тёмная", system: "Системная" };
  const glyphs = { light: "sun", dark: "moon", system: "monitor" } as const;
  const nextTheme = () => themes[(themes.indexOf(readSettings().theme) + 1) % themes.length];
  const updateTheme = () => {
    const current = readSettings().theme;
    const label = `Включить ${labels[nextTheme()]} тему`;
    theme.title = `${modes[current]} тема · ${label}`;
    theme.setAttribute("aria-label", label);
    theme.setAttribute("aria-description", `${modes[current]} тема`);
    theme.replaceChildren(icon(glyphs[current]));
  };
  theme.addEventListener("click", () => {
    void changeSetting("theme", nextTheme());
    updateTheme();
  });
  window.addEventListener("site-settings-change", updateTheme);
  updateTheme();

  const brand = h("a", { class: "public-brand", href: "/", "aria-label": "Главная 3D-Каталога" },
    h("span", { class: "brand-mark", "aria-hidden": "true" }, icon("box")), h("strong", {}, "3D-Каталог"));
  const nav = h("nav", { "aria-label": "Публичные страницы" },
    h("a", { class: "public-features-link", href: "/#features" }, "Возможности"),
    theme, h("a", { class: "btn", href: login }, "Войти"), h("a", { class: "btn primary", href: register }, "Регистрация"));
  document.body.replaceChildren(h("div", { class: "public-layout" },
    h("header", { class: "public-header" }, h("div", { class: "public-width" }, brand, nav)), content,
    h("footer", { class: "public-footer" }, h("div", { class: "public-width" }, h("span", {}, `© ${new Date().getFullYear()} 3D-Каталог`), supportButton()))));
}
