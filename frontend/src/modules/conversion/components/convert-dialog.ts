import { dialogButton, openDialog, showMessage } from "@shared/ui/dialog";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { createConversions, type TargetFormat } from "../api";
import "../conversion.css";

export interface ModelToConvert {
  id: number;
  versionId?: number;
  name: string;
  format: string;
  hasSkeleton: boolean;
  hasTextures: boolean;
}

const TEXTURE_FORMATS: TargetFormat[] = ["OBJ", "GLB"];
const FORMATS: TargetFormat[] = [...TEXTURE_FORMATS, "STL", "PLY"];

function describeLosses(models: ModelToConvert[], target: TargetFormat): string[] {
  const withSkeleton = models.filter((model) => model.hasSkeleton).length;
  const losses: string[] = [];
  if (models.some((model) => !FORMATS.some((format) => format === model.format))) {
    losses.push(
      "Исходные модели должны быть в формате OBJ, GLB, STL или PLY. Остальные будут пропущены.",
    );
  }

  if (target !== "GLB" && withSkeleton > 0) {
    losses.push(`${target} не сохраняет скелет и анимации. Со скелетом моделей: ${withSkeleton}.`);
  }
  if (!TEXTURE_FORMATS.includes(target)) {
    losses.push(`В ${target} экспортируется только геометрия без материалов, цветов, текстур и UV-координат.`);
  }
  return losses;
}

export function openConvertDialog(teamId: number, models: ModelToConvert[]): void {
  let target: TargetFormat =
    FORMATS.find((format) => models.some((model) => model.format !== format)) ?? "OBJ";

  const comment = h("textarea", { class: "history-textarea", maxlength: "500", rows: "2", placeholder: "Например, экспорт для печати" }) as HTMLTextAreaElement;
  const lossBox = h("div", {});
  const errorBox = h("div", { class: "err-text", role: "alert" });
  const upscaleInput = h("input", { type: "checkbox" }) as HTMLInputElement;
  const upscaleHint = h("span", { class: "hint upscale-hint" });
  const formatLabels = new Map<TargetFormat, HTMLElement>();

  function refresh(): void {
    for (const [format, label] of formatLabels) {
      label.classList.toggle("on", format === target);
    }

    const losses = describeLosses(models, target);
    lossBox.replaceChildren(...losses.map((text) => h("div", { class: "note warn" }, text)));

    upscaleInput.disabled =
      !TEXTURE_FORMATS.includes(target) ||
      !models.some((model) => TEXTURE_FORMATS.some((format) => format === model.format) && model.hasTextures);
    if (upscaleInput.disabled) upscaleInput.checked = false;
    upscaleHint.textContent =
      "Цветовые текстуры ×4, до 1024×1024; общий лимит — 1 600 000 исходных пикселей на модель. Большие текстуры сохранятся без изменений. Результат может сглаживать детали.";
  }

  const formats = h("div", { class: "formats" });
  for (const format of FORMATS) {
    const input = h("input", {
      type: "radio",
      name: "target-format",
      value: format,
    }) as HTMLInputElement;
    input.checked = format === target;
    input.addEventListener("change", () => {
      target = format;
      refresh();
    });
    const label = h("label", {}, input, format);
    formatLabels.set(format, label);
    formats.append(label);
  }
  refresh();

  async function start(): Promise<void> {
    errorBox.textContent = "";
    try {
      const result = await createConversions(
        teamId,
        models.map((model) => model.id),
        target,
        upscaleInput.checked,
        models.length === 1 ? models[0].versionId : undefined,
        comment.value.trim(),
      );
      close();
      if (result.created.length > 0 && result.skipped.length === 0) {
        location.href = "/pages/jobs.html";
        return;
      }
      const skipped = result.skipped.map((item) => `«${item.name}»: ${item.reason}`).join("; ");
      showMessage(`Конвертаций в очереди: ${result.created.length}`, `Пропущено — ${skipped}.`);
    } catch (error) {
      errorBox.textContent = errorText(error);
    }
  }

  const names = models
    .slice(0, 3)
    .map((model) => model.name)
    .join(" · ");
  const more = models.length > 3 ? ` и ещё ${models.length - 3}` : "";

  const content = h(
    "div",
    {},
    h("p", {}, names + more),
    h("div", { class: "field" }, h("span", {}, "В какой формат")),
    formats,
    lossBox,
    h(
      "label",
      { class: "check" },
      upscaleInput,
      h("span", {}, "Увеличить цветовые текстуры ×4", upscaleHint),
    ),
    h(
      "div",
      { class: "demo-note" },
      "Конвертация выполняется в фоне. Исходная модель сохраняется; результат появится в разделе «Конвертация».",
    ),
    h("label", { class: "field" }, "Цель конвертации (необязательно)", comment),
    errorBox,
  );

  const title = models.length === 1 ? "Сменить формат" : `Сменить формат: ${models.length}`;
  const close = openDialog(title, content, [
    dialogButton("Отмена", "btn", () => close()),
    dialogButton("Запустить", "btn primary", start),
  ]);
}
