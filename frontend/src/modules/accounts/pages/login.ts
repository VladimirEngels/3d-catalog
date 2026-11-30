import "@shared/styles/index.css";
import "../accounts.css";
import { h } from "@shared/ui/dom";
import { createInput, field } from "@shared/ui/form";
import { login, logout } from "../api";
import { authLink, goHome, passwordField, showAuthForm } from "../components/auth-form";

if (location.search.includes("logout")) {
  try {
    await logout();
  } catch {}
  history.replaceState(null, "", "/pages/login.html");
}

const emailInput = createInput({ type: "email", required: "", name: "email", autocomplete: "email", placeholder: "Введите электронную почту" });
const passwordInput = createInput({
  type: "password",
  required: "",
  name: "password", autocomplete: "current-password", placeholder: "Введите пароль",
});

showAuthForm({
  title: "Вход в систему",
  subtitle: "Войдите в свой аккаунт",
  fields: [field("Электронная почта", emailInput), passwordField("Пароль", passwordInput)],
  buttonText: "Войти",
  footer: h(
    "div",
    { class: "auth-foot" },
    "Нет учётной записи? ",
    h("a", { href: authLink("register") }, "Зарегистрироваться"),
  ),
  onSubmit: async () => {
    const me = await login(emailInput.value, passwordInput.value);
    goHome(me.user.isAdmin);
  },
});
