import { h } from "@shared/ui/dom";
import { formatBytes } from "@shared/ui/format";
import "../quality.css";

interface TextureInfo {
  id: number;
  name: string;
  width: number;
  height: number;
  sizeBytes: number;
}

function textureUrl(teamId: number, modelId: number, textureId: number): string {
  return `/api/teams/${teamId}/models/${modelId}/textures/${textureId}`;
}

function canShowInBrowser(name: string): boolean {
  return !name.toLowerCase().endsWith(".tga");
}

function buildCard(teamId: number, modelId: number, texture: TextureInfo): HTMLElement {
  const picture = canShowInBrowser(texture.name)
    ? h("img", { src: textureUrl(teamId, modelId, texture.id), alt: "", loading: "lazy" })
    : "Просмотр недоступен";
  return h(
    "div",
    { class: "texture-card" },
    h("div", { class: "pic" }, picture),
    h(
      "div",
      { class: "tile-body" },
      h("div", { class: "tile-title", title: texture.name }, texture.name),
      h(
        "div",
        { class: "muted" },
        `${texture.width}×${texture.height} · ${formatBytes(texture.sizeBytes)}`,
      ),
    ),
  );
}

export function showTextureCompare(
  container: HTMLElement,
  teamId: number,
  modelId: number,
  textures: TextureInfo[],
): void {
  if (textures.length === 0) {
    container.replaceChildren(
      h(
        "div",
        { class: "empty-box" },
        h("b", {}, "Текстур нет"),
        "В этой версии модели нет текстур.",
      ),
    );
    return;
  }

  container.replaceChildren(h("div", { class: "texture-grid" }, ...textures.map((texture) => buildCard(teamId, modelId, texture))));
}
