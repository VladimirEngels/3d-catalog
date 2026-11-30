import { h } from "@shared/ui/dom";
import { icon, type IconName } from "@shared/ui/icons";

export function profileDialog(
  title: string, glyph: IconName, opener: HTMLElement, content: HTMLElement,
  action: string, submit: (close: () => void, error: HTMLElement) => void | Promise<void>,
) {
  const cancel = h("button", { type: "button", class: "btn" }, "Отмена");
  const confirm = h("button", { type: "submit", class: "btn primary" }, action) as HTMLButtonElement;
  const cross = h("button", { type: "button", class: "profile-cross", "aria-label": "Закрыть" }, icon("close"));
  const error = h("p", { class: "profile-error", role: "alert" });
  const form = h("form", { class: "profile-dialog-form" },
    h("div", { class: "profile-dialog-content" }, content, error),
    h("footer", {}, cancel, confirm)) as HTMLFormElement;
  const dialog = h("dialog", { class: "profile-dialog", "aria-labelledby": "profile-dialog-title" },
    h("header", {}, h("span", { class: "profile-icon" }, icon(glyph)),
      h("h2", { id: "profile-dialog-title" }, title), cross), form) as HTMLDialogElement;
  let saving = false;
  let closing = false;
  function close(): void {
    if (closing) return;
    closing = true;
    form.reset();
    for (const field of form.querySelectorAll<HTMLInputElement>('input[data-password]')) field.type = "password";
    dialog.dataset.closing = "";
    void Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished)).then(() => {
      dialog.close();
      dialog.remove();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    });
  }
  function cancelDialog(): void { if (!saving) close(); }
  cancel.addEventListener("click", cancelDialog);
  cross.addEventListener("click", cancelDialog);
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); cancelDialog(); });
  dialog.addEventListener("click", (event) => { if (event.target === dialog) cancelDialog(); });
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const controls = [...dialog.querySelectorAll<HTMLElement>("button:enabled, input:enabled")]
      .filter((element) => element.tabIndex >= 0 && element.getClientRects().length);
    if (event.shiftKey ? document.activeElement === controls[0] : document.activeElement === controls.at(-1)) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || closing || confirm.disabled) return;
    saving = true;
    error.textContent = "";
    confirm.disabled = true;
    confirm.setAttribute("aria-busy", "true");
    try {
      await submit(close, error);
    } finally {
      saving = false;
      confirm.removeAttribute("aria-busy");
      if (!closing) {
        confirm.disabled = false;
        content.dispatchEvent(new Event("profile-submit-finished"));
      }
    }
  });
  document.body.append(dialog);
  dialog.showModal();
  (content.querySelector<HTMLElement>("input:not([hidden])") ?? cancel).focus();
  return { confirm };
}
