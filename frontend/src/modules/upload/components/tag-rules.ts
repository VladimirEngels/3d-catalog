import type { UploadAnalysis } from "../api";

const vocabulary: Record<string, string[]> = {
  персонаж: ["character", "person", "персонаж", "персонажи"],
  транспорт: ["car", "vehicle", "truck", "автомобиль", "машина", "грузовик"],
  здание: ["house", "building", "дом", "здание"],
  растительность: ["tree", "plant", "дерево", "растение", "куст"],
  мебель: ["chair", "table", "furniture", "стул", "стол", "мебель"],
  дерево: ["wood", "wooden", "деревянный", "деревянная", "древесина"],
  робот: ["robot", "робот"],
  животное: ["animal", "cat", "dog", "животное", "кошка", "кот", "собака"],
};

function words(value: string): string[] {
  return value.replace(/([a-zа-яё])([A-ZА-ЯЁ])/g, "$1 $2").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function recommendTags(
  analysis: Pick<UploadAnalysis, "hasSkeleton" | "hasAnimations" | "textures"> | undefined,
  name: string, fileName: string, workspace: string[], existing: Iterable<string>,
): string[] {
  const terms = new Set(words(name + " " + fileName.replace(/\.[^.]+$/, "")));
  const technical: string[] = [];
  if (analysis?.hasSkeleton) technical.push("скелет");
  if (analysis?.hasAnimations) technical.push("анимация");
  if (analysis?.textures) technical.push("текстурированная");
  const named = Object.entries(vocabulary).filter(([, keys]) => keys.some((key) => terms.has(key))).map(([tag]) => tag);
  const relevant = workspace.filter((tag) => {
    const parts = words(tag);
    return parts.length > 0 && parts.every((word) => terms.has(word));
  });
  const used = new Set(existing);
  return [...new Set([...technical, ...named, ...relevant])].filter((tag) => !used.has(tag)).slice(0, 8);
}
