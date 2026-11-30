import { publicLayout } from "./public-layout";
import { supportButton } from "@shared/ui/support";
import { icon } from "@shared/ui/icons";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";

interface AuthFormOptions {
  title: string;
  subtitle: string;
  fields: HTMLElement[];
  buttonText: string;
  footer: HTMLElement;
  onSubmit: () => Promise<void>;
}

export function showAuthForm(options: AuthFormOptions): void {
  const errorBox = h("div", { class: "err-text", role: "alert" });
  const button = h(
    "button",
    { class: "btn primary", type: "submit" },
    options.buttonText,
  ) as HTMLButtonElement;

  const form = h(
    "form",
    { class: "auth-card" },
    h("header", { class: "auth-card-heading" }, h("h1", {}, options.title), h("p", {}, options.subtitle)),
    ...options.fields,
    errorBox,
    button,
    options.footer,
    h("div", { class: "public-auth-support" }, supportButton("support-link", true)),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorBox.textContent = "";
    button.disabled = true;
    try {
      await options.onSubmit();
    } catch (error) {
      errorBox.textContent = errorText(error);
    }
    button.disabled = false;
  });

  const illustration = h("div", { class: "auth-geometry", "aria-hidden": "true" });
  illustration.innerHTML = `<svg viewBox="0 0 380 245" xmlns="http://www.w3.org/2000/svg">
    <path class="auth-art-grid" d="M34 185 174 106 347 183 207 230ZM70 165l171 77m-132-99 174 77m-134-98 174 77M74 203l141-78m-103 95 141-78m-102 97 141-79"/>
    <path class="auth-art-base" d="M68 167 183 107 312 165 198 226 68 176Z"/>
    <path class="auth-art-platform" d="M68 167 183 107 312 165 198 220Z"/>
    <path class="auth-art-lines" d="M96 153l130 54m-100-70 130 52m-100-67 129 53M100 181l115-61m-82 75 115-59m-81 74 113-60"/>
    <path class="auth-art-base" d="m124 80 63-47 66 34 21 55-70 58-61-26-31-41Z"/>
    <path class="auth-art-light" d="m124 80 63-47 66 34-59 49Z"/>
    <path class="auth-art-mid" d="m253 67 21 55-70 58-10-64Z"/>
    <path class="auth-art-platform" d="m124 80 70 36-51 38-31-41Z"/>
    <path class="auth-art-lines" d="m143 154 51-38 10 64m-17-147 7 83 80 6m-162-9 82 3"/>
  </svg>`;
  publicLayout(h("main", { class: "public-width public-auth" },
    h("a", { class: "public-back", href: "/" }, "‹ На главную"),
    h("div", { class: "public-auth-grid" },
      h("div", { class: "public-auth-copy" },
        illustration,
        h("h2", {}, "Работайте с 3D", h("br"), "без лишних сложностей."),
        h("p", {}, "Организуйте модели и управляйте файлами команды.")),
      form)), authLink("login"), authLink("register"));
}

export function passwordField(label: string, input: HTMLInputElement, hint?: string): HTMLElement {
  const id = "auth-password-" + (input.autocomplete === "current-password" ? "current" : label === "Пароль" ? "new" : "repeat");
  input.id = id;
  const show = "Показать " + label.toLowerCase();
  const toggle = h("button", { type: "button", class: "auth-password-toggle", "aria-label": show, "aria-controls": id, "aria-pressed": "false" }, icon("eye"));
  toggle.addEventListener("click", () => {
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    toggle.setAttribute("aria-pressed", String(visible));
    toggle.setAttribute("aria-label", (visible ? "Скрыть " : "Показать ") + label.toLowerCase());
  });
  if (hint) input.setAttribute("aria-describedby", id + "-hint");
  return h("div", { class: "field" }, h("label", { for: id }, label),
    h("div", { class: "auth-password-control" }, input, toggle),
    hint ? h("small", { id: id + "-hint" }, hint) : null);
}

export function getInviteToken(): string | null {
  return new URLSearchParams(location.search).get("invite");
}

export function goHome(isAdmin: boolean): void {
  const token = getInviteToken();
  if (token !== null && !isAdmin) {
    location.href = "/pages/invite.html?token=" + encodeURIComponent(token);
  } else {
    location.href = isAdmin ? "/pages/admin.html" : "/pages/catalog.html";
  }
}

export function authLink(page: "login" | "register"): string {
  const token = getInviteToken();
  const query = token !== null ? "?invite=" + encodeURIComponent(token) : "";
  return `/pages/${page}.html${query}`;
}
