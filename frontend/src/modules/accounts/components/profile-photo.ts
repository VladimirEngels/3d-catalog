import { userAvatar } from "@shared/ui/avatar";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { icon } from "@shared/ui/icons";
import { anchorPopover } from "@shared/ui/popover";
import type { User } from "@shared/api/types";
import { removeAvatar, uploadAvatar } from "../api";
import { profileDialog } from "./profile-dialog";

export function profilePhoto(user: User, update: (revision: string | null, message: string) => void): HTMLElement {
  const button = h("button", { type: "button", "aria-label": "Изменить фото", class: "profile-camera" }, icon("camera"));
  const choose = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", hidden: "" }) as HTMLInputElement;
  const menu = h("div", { class: "profile-menu", "aria-label": "Действия с фотографией" });
  const errorBox = h("p", { class: "profile-error", role: "alert" });
  anchorPopover(button, menu);
  function option(label: string, onClick: () => void): HTMLElement {
    const element = h("button", { type: "button" }, label);
    element.addEventListener("click", () => { menu.hidePopover(); onClick(); });
    return element;
  }
  menu.addEventListener("beforetoggle", (event) => {
    if (event.newState !== "open") return;
    menu.replaceChildren(option(user.avatarRevision ? "Заменить фото" : "Загрузить фото", () => choose.click()));
    if (user.avatarRevision) menu.append(option("Удалить фото", () => {
      profileDialog("Удалить фото профиля?", "camera", button,
        h("p", {}, "Вместо фотографии будут показаны инициалы."), "Удалить фото", async (close, error) => {
          try { await removeAvatar(); close(); update(null, "Фото профиля удалено."); }
          catch (cause) { error.textContent = errorText(cause); }
        });
    }));
  });
  choose.addEventListener("change", async () => {
    const file = choose.files?.[0];
    choose.value = "";
    if (!file) return;
    errorBox.textContent = "";
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      errorBox.textContent = "Выберите JPEG, PNG или WebP размером до 5 МБ.";
      return;
    }
    let previewUrl: string | undefined;
    try {
      const bitmap = await createImageBitmap(file);
      const { width, height } = bitmap;
      bitmap.close();
      if (!width || !height || width > 4096 || height > 4096) throw new Error();
      previewUrl = URL.createObjectURL(file);
      const content = h("div", { class: "profile-photo-preview" },
        h("img", { src: previewUrl, alt: "Предпросмотр фотографии" }),
        h("p", { class: "profile-muted" }, "Фото будет обрезано по центру."));
      profileDialog("Фото профиля", "camera", button, content, "Сохранить фото", async (close, error) => {
        try {
          const { avatarRevision } = await uploadAvatar(file);
          close();
          update(avatarRevision, "Фото профиля обновлено.");
        } catch (cause) { error.textContent = errorText(cause); }
      });
      content.closest("dialog")?.addEventListener("close", () => URL.revokeObjectURL(previewUrl!), { once: true });
    } catch {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      errorBox.textContent = "Не удалось открыть изображение. Максимальный размер — 4096 × 4096 пикселей.";
    }
  });
  return h("div", { class: "profile-photo-control" },
    h("div", { class: "profile-photo" }, userAvatar(user, "profile-avatar"), button, choose), errorBox);
}
