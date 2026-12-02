import { formatSsim } from "@shared/ui/format";
import { getQualityReports, type GeometrySummary } from "@modules/quality/api";
import { anchorPopover } from "@shared/ui/popover";
import { icon } from "@shared/ui/icons";
import { openConvertDialog } from "@modules/conversion/index";
import { openHistoricalReport, showQualityReport, showTextureCompare } from "@modules/quality/index";
import { openNewVersionDialog } from "@modules/upload/index";
import { can, getSession, restoreWorkspaceFromUrl } from "@shared/session";
import { confirmAction, dialogButton, openDialog, showMessage } from "@shared/ui/dialog";
import { userAvatar, type AccountIdentity } from "@shared/ui/avatar";
import { h } from "@shared/ui/dom";
import { errorText } from "@shared/ui/form";
import { formatBytes, formatDate, formatMoment, formatNumber } from "@shared/ui/format";
import { mountLayout } from "@shared/ui/layout";
import { setPageTitle } from "@shared/page-title";
import {
  deleteModel,
  fileDownloadUrl,
  getModel,
  getModelView,
  removeModelFromCollection,
  versionDownloadUrl,
  updateVersion,
  deleteVersion,
  getVersionDeletion,
  deleteConversionResult,
  type ModelCard,
  type ModelFile,
} from "../api";
import { privateModelBadge } from "../components/tile";
import { openAddToCollectionDialog } from "../components/collection-dialogs";
import { openEditDialog } from "../components/edit-model";
import { createAndSavePreview } from "../components/preview";
import { showViewer } from "../components/viewer";
import { buildViewerDiagnostics } from "../components/viewer-diagnostics";
import "../catalog.css";

await restoreWorkspaceFromUrl();
const main = await mountLayout("catalog");
const session = await getSession();
const modelId = Number(new URLSearchParams(location.search).get("id"));
const requestedVersionId = Number(new URLSearchParams(location.search).get("version"));
const requestedJobId = Number(new URLSearchParams(location.search).get("result"));

function modelHref(versionId?: number, resultId?: number | null, hash = location.hash): string {
  const url = new URL(location.href);
  url.searchParams.delete("version");
  url.searchParams.delete("result");
  if (versionId) url.searchParams.set("version", String(versionId));
  if (resultId) url.searchParams.set("result", String(resultId));
  url.hash = hash;
  return url.pathname + url.search + url.hash;
}

function showProblem(title: string, text: string): void {
  setPageTitle(title);
  main.replaceChildren(
    h("div", { class: "crumbs" }, h("a", { href: "/pages/catalog.html" }, "Каталог")),
    h("div", { class: "empty-box" }, h("b", {}, title), text),
  );
}

function formatSize(size: number[]): string {
  return size
    .map((value) => value.toLocaleString("ru-RU", { maximumFractionDigits: 2 }))
    .join(" × ");
}

function describeTextures(card: ModelCard): string {
  if (card.textures.length === 0) {
    return "нет";
  }
  const largest = card.textures.reduce((best, texture) =>
    texture.width * texture.height > best.width * best.height ? texture : best,
  );
  return `${card.textures.length} · до ${largest.width}×${largest.height}`;
}

function prop(label: string, value: string): HTMLElement[] {
  return [h("dt", {}, label), h("dd", {}, value)];
}

function buildInfoPanel(teamId: number, card: ModelCard, activeResult?: ModelFile, resultStats?: GeometrySummary): HTMLElement {
  const { current } = card;
  const actions = h(
    "div",
    { class: "btn-row" },
    h(
      "a",
      {
        class: "btn primary model-download",
        href: activeResult
          ? fileDownloadUrl(teamId, card.id, activeResult.id)
          : versionDownloadUrl(teamId, card.id, current.versionId),
      },
      activeResult ? "Скачать результат" : "Скачать исходный",
    ),
  );

  if (can(session, "convert")) {
    const convertButton = h("button", { class: "btn", type: "button" }, "Сменить формат…");
    convertButton.addEventListener("click", () => {
      openConvertDialog(teamId, [
        {
          id: card.id,
          versionId: current.versionId,
          name: card.name,
          format: current.format,
          hasSkeleton: current.hasSkeleton,
          hasTextures: card.textures.length > 0,
        },
      ]);
    });
    actions.append(convertButton);
  }

  if (card.canEdit) {
    const editButton = h("button", { class: "btn", type: "button" }, "Изменить");
    editButton.dataset.editModel = "";
    editButton.addEventListener("click", () => openEditDialog(teamId, card, (metadata) => {
      Object.assign(card, metadata);
      setPageTitle(card.name);
      const breadcrumb = main.querySelector(".crumbs")?.lastChild;
      if (breadcrumb?.nodeType === Node.TEXT_NODE) breadcrumb.textContent = ` / ${card.name}`;
      const download = panel.querySelector(".model-download")!;
      const updated = buildInfoPanel(teamId, card, activeResult, resultStats);
      updated.querySelector(".model-download")!.replaceWith(download);
      panel.replaceWith(updated);
      updated.querySelector<HTMLElement>("[data-edit-model]")?.focus({ preventScroll: true });
      const notice = h("div", { class: "edit-model-notice", role: "status" });
      document.body.append(notice);
      requestAnimationFrame(() => { notice.textContent = "Изменения сохранены"; });
      setTimeout(() => notice.remove(), 3200);
    }));
    actions.append(editButton);
  }

  const tagList = h("div", { class: "tag-list" });
  for (const tag of card.tags) {
    const pill = h("span", { class: tag.isAuto ? "tag-pill auto" : "tag-pill" }, tag.name);
    if (tag.isAuto) {
      pill.title = "Тег поставлен системой автоматически";
    }
    tagList.append(pill);
  }
  if (card.tags.length === 0) {
    tagList.append(h("span", { class: "panel-empty" }, "Тегов пока нет"));
  }

  const canManageCollections = can(session, "collections");
  const collections = h("div", { class: "tag-list" });
  for (const collection of card.collections) {
    const pill = h(
      "span",
      { class: "tag-pill" },
      h(
        "a",
        { class: "pill-link", href: `/pages/catalog.html?collection=${collection.id}` },
        collection.name,
      ),
    );
    if (canManageCollections || collection.visibility === "private") {
      const remove = h(
        "button",
        {
          class: "pill-remove",
          type: "button",
          "aria-label": `Убрать из коллекции ${collection.name}`,
        },
        "✕",
      );
      remove.addEventListener("click", async () => {
        try {
          await removeModelFromCollection(teamId, collection.id, card.id);
          location.reload();
        } catch (error) {
          showMessage("Не удалось убрать модель из коллекции", errorText(error));
        }
      });
      pill.append(remove);
    }
    collections.append(pill);
  }
  if (card.collections.length === 0) {
    collections.append(h("span", { class: "panel-empty" }, "Не входит в коллекции"));
  }
  if (session.team) {
    const addButton = h("button", { class: "btn link pill-add", type: "button" }, "+ в коллекцию");
    addButton.addEventListener("click", () =>
      openAddToCollectionDialog(teamId, [card.id], () => location.reload(), canManageCollections, card.visibility === "private"),
    );
    collections.append(addButton);
  }

  const panel = h(
    "div",
    { class: "panel" },
    h("div", { class: "model-heading-name" }, h("h2", { class: "model-title" }, card.name), privateModelBadge(card.visibility, true)),
    h("div", { class: "author" }, `${card.authorName} · добавлена ${formatDate(card.createdAt)}`),
    actions,
    card.canEdit ? orientationControls(teamId, card, activeResult) : null,
    h("h3", {}, activeResult ? `Результат №${activeResult.jobId} · v${current.versionNumber}` : `Исходная версия v${current.versionNumber}`),
    h("dl", { class: "props" },
      ...prop("Формат", activeResult?.format ?? current.format),
      ...prop("Размер файла", formatBytes(activeResult?.sizeBytes ?? current.sizeBytes)),
      ...(activeResult
        ? resultStats ? [
          ...prop("Треугольников", formatNumber(resultStats.triangles)),
          ...prop("Вершин", formatNumber(resultStats.vertices)),
          ...prop("Текстуры", resultStats.hasTextures ? "есть" : "нет"),
          ...prop("Скелет", resultStats.hasSkeleton ? "есть" : "нет"),
          ...prop("Габариты", formatSize(resultStats.size)),
        ] : [] : [
          ...prop("Треугольников", formatNumber(current.triangles)),
          ...prop("Вершин", formatNumber(current.vertices)),
          ...prop("Текстур", describeTextures(card)),
          h("dt", {}, "Материалы"),
          h("dd", { class: "material-names" }, current.materials.join(", ") || "нет"),
          ...prop("Скелет", current.hasSkeleton ? "есть" : "нет"),
          ...prop("Габариты", formatSize(current.size)),
        ])),
    activeResult && !resultStats ? h("p", { class: "muted" }, "Характеристики результата недоступны.") : null,
    h("h3", {}, "Описание"),
    h("div", { class: "model-description" }, card.description ?? "Описания пока нет"),
    h("h3", {}, "Теги"),
    tagList,
    h("h3", {}, "Коллекции"),
    collections,
  );

  if (card.canDelete) {
    const deleteButton = h(
      "button",
      { class: "btn danger-button", type: "button" },
      "Удалить модель…",
    );
    deleteButton.addEventListener("click", async () => {
      const agreed = await confirmAction(
        `Удалить модель «${card.name}»?`,
        "Будут удалены все её версии и файлы. Отменить это нельзя.",
        "Удалить навсегда",
      );
      if (!agreed) {
        return;
      }
      try {
        await deleteModel(teamId, card.id);
        location.href = "/pages/catalog.html";
      } catch (error) {
        showMessage("Не удалось удалить модель", errorText(error));
      }
    });
    panel.append(h("div", { class: "model-actions" }, deleteButton));
  }
  return panel;
}

function buildFilesTab(
  teamId: number,
  card: ModelCard,
  activeResult?: ModelFile,
  resultNumber?: number,
): HTMLElement {
  const body = h("tbody");
  const files = activeResult ? [activeResult] : card.files.filter((file) => !file.converted);
  for (const file of files) {
    body.append(
      h(
        "tr",
        {},
        h("td", { class: "file-name" }, file.name),
        h("td", {}, h("span", { class: "badge" }, file.format)),
        h("td", {}, file.converted ? `Результат №${resultNumber}` : "Исходный"),
        h("td", {}, formatBytes(file.sizeBytes)),
        h("td", { class: "muted" }, formatDate(file.createdAt)),
        h(
          "td",
          {},
          h(
            "a",
            { class: "btn small", href: fileDownloadUrl(teamId, card.id, file.id) },
            "Скачать",
          ),
        ),
      ),
    );
  }
  const head = ["Файл", "Формат", "Откуда", "Размер", "Добавлен", ""];
  return h(
    "div",
    { class: "table-wrap" },
    h(
      "table",
      { class: "table" },
      h("thead", {}, h("tr", {}, ...head.map((title) => h("th", {}, title)))),
      body,
    ),
  );
}

function versionAuthor(teamId: number, person: AccountIdentity | null, createdAt: string): HTMLElement {
  return h("div", { class: "version-author" },
    person ? userAvatar(person, "", teamId) : h("span", { class: "account-avatar", "aria-hidden": "true" }, "—"),
    h("div", {}, h("strong", {}, person?.name ?? "Автор не указан"),
      h("time", { class: "muted", datetime: createdAt }, formatMoment(createdAt))));
}

function historyLink(label: string, href: string, glyph: "eye" | "upload"): HTMLElement {
  const symbol = icon(glyph);
  if (glyph === "upload") symbol.classList.add("history-download");
  return h("a", { class: "btn history-action", href, title: label, "aria-label": label }, symbol);
}

function historyMenu(panel: HTMLElement): HTMLElement {
  const trigger = h("button", { class: "btn history-action", type: "button", title: "Действия", "aria-label": "Действия" }, icon("more"));
  panel.classList.add("history-popup");
  panel.addEventListener("click", (event) => {
    if ((event.target as Element).closest("button:not([aria-disabled=true])")) panel.hidePopover();
  });
  anchorPopover(trigger, panel);
  return trigger;
}

function historyHeading(title: string, subtitle: string, action?: HTMLElement): HTMLElement {
  return h("header", { class: "history-head" }, h("div", {},
    h("h3", {}, title), h("p", { class: "muted" }, subtitle)), action ?? null);
}

function historyTable(columns: string[], rows: HTMLElement): HTMLElement {
  return h("div", { class: "table-wrap" }, h("table", { class: "table history-table" },
    h("thead", {}, h("tr", {}, ...columns.map(text => h("th", { scope: "col" }, text)))), rows));
}

function historyComment(text?: string | null): HTMLElement | null {
  if (!text) return null;
  if (text.length <= 145) return h("p", { class: "history-comment" }, text);
  return h("details", { class: "history-comment" }, h("summary", {}, text.slice(0, 140) + "…"), h("p", {}, text));
}

function buildVersionsTab(
  teamId: number,
  card: ModelCard,
  converted: ModelFile[],
  activeResult?: ModelFile,
): HTMLElement {
  const body = h("tbody");
  for (const version of card.versions) {
    const isCurrent = version.id === card.currentVersionId;
    const actions = h("div", { class: "history-actions" },
      historyLink("Просмотреть версию", modelHref(version.id, null, "#versions"), "eye"),
      historyLink("Скачать версию", versionDownloadUrl(teamId, card.id, version.id), "upload"));
    const menu = h("div", { class: "version-actions-menu" });
    if (card.canEdit) {
      const change = async (data: { makeCurrent: true; reason?: string } | { comment: string }) => {
        try {
          await updateVersion(teamId, card.id, version.id, data);
          location.href = modelHref("makeCurrent" in data ? undefined : version.id, null, "#versions");
        } catch (error) {
          showMessage("Не удалось изменить версию", errorText(error));
        }
      };

      if (!isCurrent) {
        const restore = h("button", { class: "btn small", type: "button" }, icon("box"), "Сделать текущей");
        restore.onclick = () => {
          const reason = h("textarea", { class: "history-textarea", maxlength: "500", placeholder: "Причина восстановления", "aria-label": "Причина восстановления" }) as HTMLTextAreaElement;
          const close = openDialog(`Назначить v${version.number} текущей?`,
            h("div", { class: "history-dialog" }, h("p", { class: "muted" }, "Эта версия будет показана в каталоге и коллекциях."), reason), [
              dialogButton("Отмена", "btn", () => close()),
              dialogButton("Восстановить", "btn primary", () => { close(); void change({ makeCurrent: true, reason: reason.value.trim() }); }),
            ]);
        };
        menu.append(restore);
      }
      const edit = h("button", { class: "btn small", type: "button" }, icon("log"), "Изменить комментарий");
      edit.onclick = () => {
        const comment = h("textarea", { maxlength: "500", rows: "4", "aria-label": "Что изменилось" }) as HTMLTextAreaElement;
        comment.value = version.comment ?? "";
        comment.className = "history-textarea";
        const counter = h("div", { class: "muted history-counter" });
        const save = dialogButton("Сохранить", "btn primary", () => {
          close();
          void change({ comment: comment.value.trim() });
        });
        const sync = () => {
          counter.textContent = `${comment.value.length} / 500`;
          save.toggleAttribute("disabled", !comment.value.trim() || comment.value.trim() === (version.comment ?? ""));
        };
        comment.oninput = sync;
        sync();
        const close = openDialog("Изменить комментарий", h("div", { class: "history-dialog" },
          h("p", { class: "muted" }, `v${version.number} · ${version.uploader?.name ?? "Автор не указан"} · ${formatMoment(version.createdAt)}`),
          h("label", {}, "Что изменилось?", comment), counter,
          h("p", { class: "muted" }, "Изменение будет зафиксировано в журнале.")), [
          dialogButton("Отмена", "btn", () => close()),
          save,
        ]);
        comment.focus();
      };
      menu.append(edit);
    }
    if (can(session, "convert")) {
      const convert = h("button", { class: "btn small", type: "button" }, icon("jobs"), "Конвертировать");
      convert.onclick = async () => {
        try {
          const selected = version.id === card.current.versionId ? card : await getModel(teamId, card.id, version.id);
          openConvertDialog(teamId, [{
            id: card.id, versionId: version.id, name: `${card.name} · v${version.number}`,
            format: selected.current.format, hasSkeleton: selected.current.hasSkeleton,
            hasTextures: selected.textures.length > 0,
          }]);
        } catch (error) {
          showMessage("Не удалось открыть конвертацию", errorText(error));
        }
      };
      menu.append(convert);
    }
    if (version.canRemove && version.number > 1) {
      const hint = "Сначала назначьте другую версию текущей";
      const remove = h("button", { class: "btn small version-remove-action", type: "button",
        "aria-disabled": String(isCurrent), title: isCurrent ? hint : "Удалить версию" },
        icon("trash"), "Удалить версию", isCurrent ? h("small", {}, hint) : null);
      remove.onclick = async () => {
        if (isCurrent) return;
        try {
          const counts = await getVersionDeletion(teamId, card.id, version.id);
          const reason = h("textarea", { class: "history-textarea", rows: "3", maxlength: "500",
            placeholder: "Укажите причину удаления…" }) as HTMLTextAreaElement;
          const error = h("p", { class: "err-text", role: "alert" });
          const dialog = h("dialog", { class: "dialog native-confirm version-delete", "aria-labelledby": "delete-version-title" }) as HTMLDialogElement;
          const confirm = dialogButton("Удалить версию", "btn version-delete-confirm", async () => {
            confirm.setAttribute("disabled", "");
            cancel.setAttribute("disabled", "");
            error.textContent = "";
            try {
              await deleteVersion(teamId, card.id, version.id, reason.value.trim(), counts.conversionCount);
              location.href = card.current.versionId === version.id
                ? modelHref(undefined, null, "#versions") : location.href;
              if (card.current.versionId !== version.id) location.reload();
            } catch (problem) {
              error.textContent = errorText(problem);
              confirm.removeAttribute("disabled");
              cancel.removeAttribute("disabled");
            }
          });
          const cancel = dialogButton("Отмена", "btn", () => dialog.close());
          dialog.append(
            h("header", { class: "version-delete-heading" }, icon("trash"),
              h("div", {}, h("h2", { id: "delete-version-title" }, `Удалить версию v${version.number}?`),
                h("p", { class: "muted" }, "Это действие нельзя отменить."))),
            h("dl", { class: "props version-delete-counts" },
              ...prop("Исходные файлы", formatBytes(version.sizeBytes)),
              ...prop("Связанные конвертации", formatNumber(counts.conversionCount)),
              ...prop("Отчёты контроля качества", formatNumber(counts.reportCount))),
            h("p", { class: "version-delete-warning" }, counts.conversionCount
              ? "Исходные файлы, связанные конвертации и отчёты будут удалены. Остальные версии сохранятся."
              : "Исходные файлы версии будут удалены. Остальные версии сохранятся."),
            h("label", {}, h("span", { class: "version-delete-label" },
              h("strong", {}, "Причина удаления"), h("span", { class: "muted" }, "Необязательно")), reason),
            error, h("div", { class: "form-actions" }, cancel, confirm));
          dialog.addEventListener("cancel", event => { if (confirm.hasAttribute("disabled")) event.preventDefault(); });
          const trigger = actions.querySelector<HTMLElement>("button[aria-expanded]");
          dialog.addEventListener("close", () => { dialog.remove(); trigger?.focus({ preventScroll: true }); }, { once: true });
          document.body.append(dialog);
          dialog.showModal();
          cancel.focus();
        } catch (problem) {
          showMessage("Не удалось удалить версию", errorText(problem));
        }
      };
      menu.append(remove);
    }
    if (menu.childElementCount) actions.append(historyMenu(menu));
    body.append(h("tr", {},
      h("td", {}, h("strong", {}, `v${version.number}`),
        isCurrent ? h("div", { class: "version-current" }, "Текущая") : null,
        version.id === card.current.versionId && !activeResult ? h("div", { class: "history-viewed" }, "Просматривается") : null),
      h("td", {}, versionAuthor(teamId, version.uploader, version.createdAt),
        historyComment(version.comment),
        !version.comment && version.number === 1 ? h("p", { class: "muted history-comment" }, "Первоначальная загрузка") : null),
      h("td", {}, `${version.format} · ${formatBytes(version.sizeBytes)}`,
        h("div", { class: "muted" }, `${formatNumber(version.triangles)} треуг.`)),
      h("td", {}, actions)));
  }
  const addButton = card.canEdit ? h("button", { class: "btn primary history-new", type: "button" }, icon("plus"), "Новая версия") : undefined;
  if (addButton) addButton.onclick = () => openNewVersionDialog(teamId, card);
  const content = h("div", { class: "version-history" },
    historyHeading("История версий", "Изменения исходной модели", addButton),
    historyTable(["Версия", "Автор и изменения", "Характеристики", "Действия"], body));
  const history = h("tbody");
  converted.forEach((file) => {
    const number = file.jobId;
    const removeResult = card.canEdit ? h("button", { class: "btn small danger", type: "button" }, "Удалить результат") : null;
    if (removeResult) removeResult.onclick = async () => {
      if (!await confirmAction("Удаление результата", "Файл и отчёт этой конвертации будут удалены.", "Удалить")) return;
      try {
        await deleteConversionResult(teamId, card.id, file.jobId!);
        location.href = modelHref(undefined, null, "#versions");
      } catch (error) {
        showMessage("Не удалось удалить результат", errorText(error));
      }
    };
    const reportButton = h("button", { class: "btn history-action", type: "button", "aria-haspopup": "dialog" },
      icon("fileClock"), "Отчёт");
    reportButton.addEventListener("click", () => openHistoricalReport(teamId, card.id, {
      jobId: file.jobId!, version: file.sourceVersionNumber, from: file.sourceFormat,
      to: file.format, author: file.initiator?.name, createdAt: file.createdAt,
    }, reportButton));
    const actions = h("div", { class: "history-actions" },
      reportButton,
      historyLink("Просмотреть результат", modelHref(undefined, file.jobId, "#versions"), "eye"),
      historyLink("Скачать результат", fileDownloadUrl(teamId, card.id, file.id), "upload"),
      removeResult ? historyMenu(h("div", {}, removeResult)) : null);
    history.append(h("tr", {},
      h("td", {}, h("strong", {}, `№${number} · ${file.format}`),
        h("div", { class: "muted" }, `v${file.sourceVersionNumber} · ${file.sourceFormat} → ${file.format}`),
        h("div", { class: "muted" }, formatBytes(file.sizeBytes)), historyComment(file.comment)),
      h("td", {}, versionAuthor(teamId, file.initiator, file.createdAt)),
      h("td", {}, file.similarity === null ? h("span", { class: "muted" }, "Без оценки")
        : h("strong", { class: file.similarity >= 80 ? "status done" : "history-low" }, formatSsim(file.similarity)),
        h("div", { class: "muted" }, "Завершена")),
      h("td", {}, actions)));
  });
  content.append(historyHeading("История конвертаций", "Результаты преобразований и проверки качества"),
    converted.length ? historyTable(["Результат", "Инициатор", "Качество", "Действия"], history)
      : h("p", { class: "muted" }, "Конвертаций пока нет."));
  return content;
}

function buildTabs(
  teamId: number,
  card: ModelCard,
  converted: ModelFile[],
  activeResult: ModelFile | undefined,
  qualityPanel: HTMLElement,
  resultStats?: GeometrySummary,
): HTMLElement[] {
  const panels = new Map<string, HTMLElement>();

  const texturesPanel = h("div", {});
  const resultNumber = activeResult?.jobId ?? undefined;
  if (activeResult) {
    texturesPanel.append(h("p", { class: "muted" },
      resultStats?.hasTextures === false ? "В результате нет текстур." : "Отдельный список текстур результата недоступен. Изменения указаны в отчёте конвертации."));
  } else {
    showTextureCompare(texturesPanel, teamId, card.id, card.textures);
  }

  panels.set("quality", qualityPanel);
  panels.set("files", buildFilesTab(teamId, card, activeResult, resultNumber));
  panels.set("versions", buildVersionsTab(teamId, card, converted, activeResult));
  panels.set("textures", texturesPanel);

  const tabs: [string, string, number | null][] = [
    ["quality", "Контроль качества", null],
    ["files", "Файлы", activeResult ? 1 : card.files.filter((file) => !file.converted).length],
    ["versions", "Версии", card.versions.length],
    ["textures", "Текстуры", activeResult ? (resultStats?.hasTextures === false ? 0 : null) : card.textures.length],
  ];

  const tabBar = h("div", { class: "tabs" });
  const content = h("div", {});

  function open(id: string): void {
    for (const link of tabBar.querySelectorAll("a")) {
      link.classList.toggle("active", link.dataset.tab === id);
    }
    content.replaceChildren(panels.get(id)!);
  }

  for (const [id, label, count] of tabs) {
    const link = h(
      "a",
      { href: `#${id}`, "data-tab": id },
      label,
      count === null ? null : h("span", { class: "count" }, String(count)),
    );
    link.addEventListener("click", (event) => {
      event.preventDefault();
      open(id);
      history.replaceState(null, "", `#${id}`);
    });
    tabBar.append(link);
  }

  const fromAddress = location.hash.slice(1);
  open(panels.has(fromAddress) ? fromAddress : "quality");
  return [tabBar, content];
}

function catalogBackLink(): HTMLElement {
  const from = new URLSearchParams(location.search).get("catalog");
  const href = "/pages/catalog.html" + (from ? "?" + new URLSearchParams(from) : "");
  const link = h("a", { href }, "Каталог");
  link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (document.referrer === new URL(href, location.origin).href && history.length > 1) {
      event.preventDefault();
      history.back();
    }
  });
  return link;
}

async function showCard(teamId: number): Promise<void> {
  let card = await getModel(teamId, modelId, requestedVersionId || undefined);
  setPageTitle(card.name);
  const converted = card.files.filter((file) => file.converted).sort((a, b) => b.id - a.id);
  const activeResult =
    requestedJobId > 0
      ? converted.find((file) => file.jobId === requestedJobId)
      : undefined;
  if (activeResult && activeResult.sourceVersionNumber !== card.current.versionNumber) {
    const source = card.versions.find((version) => version.number === activeResult.sourceVersionNumber);
    if (source) card = await getModel(teamId, modelId, source.id);
  }
  const historicalResult = Boolean(
    card.current.versionId !== card.currentVersionId,
  );

  const viewerBox = h("div", { class: "viewer" });

  const sourceVersion = card.versions.find((version) => version.number === (activeResult?.sourceVersionNumber ?? card.current.versionNumber));
  const versionId = sourceVersion?.id ?? card.current.versionId;
  const versionNumber = sourceVersion?.number ?? card.current.versionNumber;
  const reports = getQualityReports(teamId, card.id);
  const resultStats = activeResult ? await reports.then(items => items.find(item => item.jobId === activeResult.jobId)?.after, () => undefined) : undefined;
  let latestWarnings: string[] | undefined;
  const reportContent = h("div");
  let applyWarnings = renderQuality(requestedJobId || activeResult?.jobId || null);
  function renderQuality(jobId: number | null): (warnings: string[]) => void {
    const target = h("div");
    reportContent.replaceChildren(target);
    return showQualityReport(target, teamId, card.id, jobId, versionNumber, undefined, reports, historicalResult);
  }
  const applySourceWarnings = (warnings: string[]) => {
    latestWarnings = warnings;
    applyWarnings(warnings);
  };

  let info = buildInfoPanel(teamId, card, activeResult, resultStats);
  const tabs = h("div", {}, ...buildTabs(teamId, card, converted, activeResult, reportContent, resultStats));
  main.append(
    h(
      "div",
      { class: "crumbs model-crumbs" },
      catalogBackLink(),
      ` / ${card.name}`,
    ),
    h("div", { class: "model-top" }, viewerBox, info),
    tabs,
  );

  async function setupViewer() {
    const resultView = activeResult
      ? {
          format: activeResult.format,
          mainUrl: `/api/teams/${teamId}/models/${card.id}/files/${activeResult.id}`,
          assets: [],
          archive: activeResult.name.toLowerCase().endsWith(".zip"),
          frontZ: sourceVersion?.frontZ,
          orientation: sourceVersion?.orientation,
        }
      : undefined;
    let source = !resultView;
    const modes = h("div", { class: "viewer-tools", role: "group", "aria-label": "Режим отображения" });
    const actions = h("div", { class: "viewer-actions" });
    const diagnostics = buildViewerDiagnostics(teamId, card.id, versionNumber, applySourceWarnings,
      async (points) => {
        await initialViewer;
        const switched = !source;
        await switchFile(true);
        if (!viewer.diagnostics) throw new Error("Исходную модель не удалось открыть в 3D");
        viewer.diagnostics.setHighlight(points);
        return switched;
      },
      () => viewer.diagnostics?.setHighlight(null),
      () => viewer.diagnostics?.focusHighlight() ?? false,
    );
    actions.append(diagnostics.trigger);
    viewerBox.append(h("div", { class: "viewer-chrome" },
      h("div", { class: "viewer-toolbar" }, modes, actions), diagnostics.panel));
    const initialViewer = resultView
      ? showViewer(viewerBox, modes, resultView)
      : getModelView(teamId, card.id, versionId).then((view) => showViewer(viewerBox, modes, view));
    let viewer = await initialViewer;
    let updateChooser: (() => void) | undefined;
    let switching = false;
    async function switchFile(useSource: boolean): Promise<void> {
      if (switching) throw new Error("Дождитесь загрузки модели");
      if (useSource === source) return;
      switching = true;

      try {
        const view = useSource || !resultView ? await getModelView(teamId, card.id, versionId) : resultView;
        const replacement = await showViewer(viewerBox, modes, view, viewer.mode);
        if (!replacement.diagnostics) {
          replacement.close();
          throw new Error("Не удалось открыть выбранную модель в 3D");
        }
        if (!useSource) diagnostics.reset();
        viewer.close();
        viewer = replacement;
        source = useSource;
        info = main.querySelector<HTMLElement>(".model-top > .panel") ?? info;
        const nextInfo = buildInfoPanel(teamId, card, source ? undefined : activeResult, resultStats);
        info.replaceWith(nextInfo);
        info = nextInfo;
        applyWarnings = renderQuality(source ? null : activeResult?.jobId ?? null);
        if (latestWarnings) applyWarnings(latestWarnings);
        tabs.replaceChildren(...buildTabs(teamId, card, converted, source ? undefined : activeResult, reportContent, resultStats));
        const download = info.querySelector<HTMLAnchorElement>(".model-download")!;
        download.href = source || !activeResult
          ? versionDownloadUrl(teamId, card.id, versionId)
          : fileDownloadUrl(teamId, card.id, activeResult.id);
        download.textContent = source ? "Скачать исходный" : "Скачать результат";
      } finally {
        switching = false;
        updateChooser?.();
      }
    }
    const trigger = h("button", { class: "btn viewer-version-trigger", type: "button" });
    const text = () => source
      ? `v${versionNumber} · Исходный · ${card.current.format}`
      : `v${versionNumber} · Результат №${activeResult?.jobId} · ${activeResult?.format}`;
    updateChooser = () => trigger.replaceChildren(icon("box"), document.createTextNode(text()), icon("down"));
    if (card.versions.length === 1 && !converted.length) {
      actions.append(h("span", { class: "viewer-version-label" }, text()));
    } else {
      updateChooser();
      const panel = h("div", { class: "version-picker" });
      const versions = [...card.versions].sort((a, b) => Number(b.id === card.currentVersionId) - Number(a.id === card.currentVersionId) || b.number - a.number);
      const results = (number: number) => converted.filter(file => file.sourceVersionNumber === number);
      const navigate = (id: number, job?: number | null) => { location.href = modelHref(id, job); };
      function detail(version: typeof versions[number], focus = true): void {
        const back = h("button", { class: "btn history-action", type: "button", "aria-label": "К списку версий" }, "←");
        back.onclick = () => list(true);
        const row = (label: string, format: string, selected: boolean, job?: number | null) => {
          const button = h("button", { class: `version-picker-row${selected ? " selected" : ""}`, type: "button",
            "aria-current": selected ? "true" : "false" }, icon(job ? "jobs" : "box"), h("span", {}, label),
            h("small", { class: "muted" }, format), selected ? h("span", {}, "✓") : null);
          button.onclick = () => navigate(version.id, job);
          return button;
        };
        const items = results(version.number);
        panel.replaceChildren(h("header", {}, back, h("strong", {}, `Версия v${version.number}`),
          version.id === card.currentVersionId ? h("span", { class: "version-current" }, "Текущая") : null),
          row("Исходный файл", version.format, source && version.id === versionId),
          ...(items.length ? [h("p", { class: "muted version-picker-divider" }, "Результаты конвертации")] : []),
          ...items.map(file => row(`Результат №${file.jobId}`, file.format, !source && file.id === activeResult?.id, file.jobId)));
        if (focus) back.focus();
      }
      function list(focus = false): void {
        const search = h("input", { type: "search", placeholder: "Поиск версии…", "aria-label": "Поиск версии" }) as HTMLInputElement;
        const rows = h("div");
        const fill = () => {
          const query = search.value.trim().toLowerCase().replace(/^v/, "");
          const filtered = versions.filter(version => String(version.number).includes(query));
          rows.replaceChildren(...filtered.map(version => {
            const count = results(version.number).length;
            const button = h("button", { class: `version-picker-row${version.id === versionId ? " selected" : ""}`, type: "button" },
              icon("box"), h("span", {}, h("strong", {}, `Версия v${version.number}`),
                version.id === card.currentVersionId ? h("small", { class: "version-current" }, "Текущая") : null,
                h("small", { class: "muted version-picker-date" }, `${formatDate(version.createdAt)} · ${count} конв.`)), count ? "›" : null);
            button.onclick = () => count ? detail(version) : navigate(version.id);
            return button;
          }));
          if (!filtered.length) rows.append(h("p", { class: "muted" }, "Версии не найдены"));
        };
        search.oninput = fill;
        panel.replaceChildren(h("header", {}, h("strong", {}, "Версии модели")), ...(versions.length >= 5 ? [search] : []), rows);
        fill();
        if (focus) (versions.length >= 5 ? search : rows.querySelector("button"))?.focus();
      }
      let opened = false;
      trigger.addEventListener("click", () => {
        if (panel.matches(":popover-open")) return;
        const current = versions.find(version => version.id === versionId);
        if (opened && current && results(current.number).length) detail(current, false);
        else list();
        opened = true;
      });
      anchorPopover(trigger, panel);
      panel.addEventListener("toggle", () => {
        if (panel.matches(":popover-open")) panel.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
      });
      actions.append(trigger);
    }
  }

  await setupViewer();
  if (!card.current.hasPreview && card.canEdit) {
    createAndSavePreview(teamId, card.id, card.current.versionId);
  }
}

function orientationControls(teamId: number, card: ModelCard, result?: ModelFile): HTMLElement {
  const version = card.versions.find(item => item.number === (result?.sourceVersionNumber ?? card.current.versionNumber))!;
  const button = h("button", { type: "button", class: "btn small" }, "Поменять местами перед и зад") as HTMLButtonElement;
  button.addEventListener("click", async () => {
    button.disabled = true;
    if (await createAndSavePreview(teamId, card.id, version.id, { from: version.frontZ, to: -version.frontZ })) {
      location.reload();
    } else {
      button.disabled = false;
      showMessage("Не удалось обновить фронтальный вид", "Обновите страницу и попробуйте ещё раз.");
    }
  });
  return h("details", { class: "model-orientation" }, h("summary", {}, "Настройка ориентации", icon("down")), button);
}

if (session.team === null) {
  showProblem(
    "Нет команды",
    "Модели хранятся в командах. Вернитесь в каталог, чтобы создать команду или принять приглашение.",
  );
} else if (!Number.isInteger(modelId) || modelId < 1) {
  showProblem("Модель не указана", "Откройте модель из каталога.");
} else {
  try {
    await showCard(session.team.teamId);
  } catch (error) {
    showProblem("Модель не найдена", errorText(error));
  }
}
