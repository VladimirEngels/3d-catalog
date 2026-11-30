import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { icon } from "@shared/ui/icons";
import { changePassword } from "../api";
import { profileDialog } from "./profile-dialog";

export function openPasswordDialog(opener: HTMLElement, email: string, onSuccess: () => void): void {
  function password(name: string, label: string, placeholder: string, current = false) {
    const id = "profile-" + name;
    const input = h("input", { id, type: "password", name,
      placeholder, autocomplete: current ? "current-password" : "new-password", required: "", maxlength: "200",
      "data-password": "", "aria-label": label }) as HTMLInputElement;
    const toggle = h("button", { type: "button", class: "profile-eye", "aria-pressed": "false",
      "aria-label": "Показать " + label.toLowerCase() }, icon("eye"));
    toggle.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      toggle.setAttribute("aria-pressed", String(show));
      toggle.setAttribute("aria-label", (show ? "Скрыть " : "Показать ") + label.toLowerCase());
    });
    const hint = h("p", { class: "profile-error" });
    return { input, hint, element: h("div", { class: "profile-password-field" },
      h("label", { for: id }, label), h("div", { class: "profile-password-control" }, input, toggle), hint) };
  }
  const old = password("currentPassword", "Текущий пароль", "Введите текущий пароль", true);
  const next = password("newPassword", "Новый пароль", "Введите новый пароль");
  const repeat = password("confirmPassword", "Подтверждение пароля", "Повторите новый пароль");
  next.input.minLength = 8;
  const strengthLabels = ["Слабый", "Средний", "Хороший", "Надёжный"];
  const meter = h("div", { class: "password-meter", hidden: "", "aria-live": "polite" },
    h("div", { "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i")), h("span"));
  const policy = h("p", { class: "profile-muted" }, "От 8 до 200 символов");
  const content = h("div", { class: "profile-password-fields" },
    h("input", { type: "text", hidden: "", name: "username", autocomplete: "username", value: email }),
    old.element, h("div", {}, next.element, policy, meter), repeat.element);
  const { confirm } = profileDialog("Изменить пароль", "key", opener, content, "Изменить пароль", async (close, error) => {
    try {
      await changePassword(old.input.value, next.input.value);
      close();
      onSuccess();
    } catch (cause) {
      const message = errorText(cause);
      if (/текущий пароль/i.test(message)) {
        old.hint.textContent = message;
        old.input.setAttribute("aria-invalid", "true");
        old.input.focus();
      } else error.textContent = message;
    }
  });
  function sync(): void {
    const value = next.input.value;
    const matching = repeat.input.value === value;
    next.hint.textContent = value && value.length < 8 ? "Введите минимум 8 символов." : "";
    repeat.hint.textContent = repeat.input.value && !matching ? "Пароли не совпадают." : "";
    repeat.input.setAttribute("aria-invalid", String(Boolean(repeat.hint.textContent)));
    next.input.setAttribute("aria-invalid", String(Boolean(next.hint.textContent)));
    confirm.disabled = !old.input.value || !matching || value.length < 8 || value.length > 200 || confirm.hasAttribute("aria-busy");
    meter.hidden = !value;
    const normalized = value.toLowerCase();
    const predictable = /^(password|qwerty|123456|admin|пароль|йцукен)/i.test(value) ||
      /^(.{1,3})\1+$/.test(value) || normalized.includes(email.split("@")[0].toLowerCase());
    const variety = new Set(normalized).size;
    const level = predictable || value.length < 8 || variety < 4 ? 1 :
      value.length < 12 || variety < 6 ? 2 : value.length < 16 || variety < 9 ? 3 : 4;
    meter.dataset.level = String(level);
    meter.lastElementChild!.textContent = strengthLabels[level - 1];
  }
  content.addEventListener("input", (event) => {
    if (event.target === old.input) { old.hint.textContent = ""; old.input.removeAttribute("aria-invalid"); }
    sync();
  });
  content.addEventListener("profile-submit-finished", sync);
  sync();
}
