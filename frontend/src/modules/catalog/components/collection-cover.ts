import { h } from "@shared/ui/dom";
import { icon } from "@shared/ui/icons";
import { previewUrl, type Collection } from "../api";

function fitPreview(img: HTMLImageElement, slot: HTMLElement): void {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  const size = 128;
  canvas.width = size;
  canvas.height = size;
  context.drawImage(img, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  let left = size, right = -1, top = size, bottom = -1;
  for (let i = 0; i < size * size; i++) {
    if (data[i * 4 + 3] < 4) continue;
    const x = i % size;
    const y = Math.floor(i / size);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  if (right < left) { slot.hidden = true; return; }
  const x = Math.floor(Math.max(0, left - 1) * img.naturalWidth / size);
  const y = Math.floor(Math.max(0, top - 1) * img.naturalHeight / size);
  const width = Math.ceil(Math.min(size, right + 2) * img.naturalWidth / size) - x;
  const height = Math.ceil(Math.min(size, bottom + 2) * img.naturalHeight / size) - y;
  canvas.width = width;
  canvas.height = height;
  context.drawImage(img, x, y, width, height, 0, 0, width, height);
  slot.toggleAttribute("data-wide", width > height * 1.3);
  slot.toggleAttribute("data-tall", height > width * 1.4);
  img.replaceWith(canvas);
}

export function buildCollectionCover(teamId: number, collection: Collection): HTMLElement {
  const cover = h("div", { class: "collection-cover", "aria-hidden": "true" });
  cover.dataset.count = String(collection.previewModels.length);
  cover.append(h("div", { class: "collection-cover-empty" }, icon("folders"),
    collection.modelCount ? "Превью пока нет" : "Коллекция пуста"));
  for (const [index, modelId] of collection.previewModels.entries()) {
    const slot = h("div", { class: "collection-cover-model", "data-slot": String(index) });
    const image = h("img", { alt: "", loading: "lazy", decoding: "async" }) as HTMLImageElement;
    image.addEventListener("load", () => fitPreview(image, slot), { once: true });
    image.addEventListener("error", () => { slot.hidden = true; }, { once: true });
    image.src = previewUrl(teamId, modelId);
    slot.append(image);
    cover.append(slot);
  }
  if (collection.modelCount > 3 && collection.previewModels.length === 3) {
    cover.append(h("span", { class: "collection-cover-more" }, "+" + (collection.modelCount - 3)));
  }
  return cover;
}
