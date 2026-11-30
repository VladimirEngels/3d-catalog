import { request } from "@shared/api/http";
import { h } from "./dom";
import { icon } from "./icons";
import "./support.css";

export function supportButton(className = "support-link", withIcon = false): HTMLElement {
  const button = h("button", { class: className, type: "button" }, withIcon ? icon("mail") : null, "Помощь и поддержка");
  button.addEventListener("click", () => {
    const menu = button.closest<HTMLElement>("[popover]");
    const opener = menu ? document.querySelector<HTMLElement>(`[popovertarget="${menu.id}"]`) : button;
    menu?.hidePopover();
    openSupport(opener);
  });
  return button;
}

function openSupport(opener: HTMLElement | null): void {
  const title = "Помощь и поддержка";
  const close = h("button", { type: "button", class: "btn small", "aria-label": "Закрыть" }, icon("close"));
  const status = h("p", { role: "status" }, "Загружаем контакт поддержки…");
  const contact = h("div", {});
  const dialog = h("dialog", { class: "dialog native-confirm support-dialog", "aria-label": title },
    h("header", {}, h("span", { class: "support-symbol" }, icon("mail")), h("h2", {}, title), close),
    h("p", {}, "Есть вопрос по работе с 3D-Каталогом? Опишите ситуацию в письме."),
    contact, status) as HTMLDialogElement;
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  dialog.addEventListener("close", () => { dialog.remove(); opener?.focus(); }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
  void request<{ email: string | null }>("GET", "/support").then(({ email }) => {
    if (!email) { status.textContent = "Адрес поддержки пока не настроен."; return; }
    const address = h("input", { value: email, readonly: "", "aria-label": "Электронная почта поддержки" }) as HTMLInputElement;
    const copy = h("button", { type: "button", class: "btn" }, "Копировать");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(email);
        status.textContent = "Адрес скопирован.";
      } catch {
        address.focus();
        address.select();
        status.textContent = "Скопируйте выделенный адрес.";
      }
    });
    const mail = h("a", { class: "btn primary support-mail", href: "mailto:" + encodeURIComponent(email).replace("%40", "@") +
      "?subject=" + encodeURIComponent("Вопрос по 3D-Каталогу") }, icon("mail"), "Написать в поддержку");
    contact.append(h("div", { class: "support-contact" }, address, copy), mail);
    status.textContent = "";
  }).catch(() => { status.textContent = "Не удалось загрузить контакт поддержки. Попробуйте открыть окно ещё раз."; });
}
