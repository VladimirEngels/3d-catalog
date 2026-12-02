import { h } from "@shared/ui/dom";
import { icon } from "@shared/ui/icons";
import { formatMoment } from "@shared/ui/format";
import { showConversionReport } from "./quality-report";
import "./historical-report.css";

type ReportReference = {
  jobId: number;
  version: number;
  from: string;
  to: string;
  author?: string;
  createdAt: string;
};

export function openHistoricalReport(teamId: number, modelId: number, report: ReportReference, opener: HTMLElement): void {
  const dialog = h("dialog", { class: "historical-report", "aria-labelledby": "historical-report-title" }) as HTMLDialogElement;
  const close = h("button", { class: "btn history-action", type: "button", autofocus: "",
    title: "Закрыть отчёт", "aria-label": "Закрыть отчёт" }, icon("close"));
  const fullscreen = h("button", { class: "btn history-action", type: "button",
    title: "На весь экран", "aria-label": "На весь экран", "aria-pressed": "false" }, icon("expand"));
  const date = h("time", { datetime: report.createdAt }, formatMoment(report.createdAt));
  const content = h("div", { class: "historical-report-body", tabindex: "0", "aria-label": "Содержимое отчёта" },
    h("p", { class: "muted", role: "status" }, "Загружаем отчёт…"));

  dialog.append(h("header", { class: "historical-report-head" },
    h("div", {},
      h("h2", { id: "historical-report-title" }, `Отчёт №${report.jobId}`),
      h("p", { class: "historical-report-meta muted" },
        h("span", {}, `Исходная v${report.version} · ${report.from} → ${report.to}`),
        h("span", {}, report.author ?? "Автор не указан"), date)),
    h("div", { class: "historical-report-actions" }, fullscreen, close)), content);

  const setExpanded = (expanded: boolean) => {
    dialog.toggleAttribute("data-expanded", expanded);
    fullscreen.setAttribute("aria-pressed", String(expanded));
    const label = expanded ? "Выйти из полноэкранного режима" : "На весь экран";
    fullscreen.title = label;
    fullscreen.setAttribute("aria-label", label);
  };
  fullscreen.addEventListener("click", () => setExpanded(!dialog.hasAttribute("data-expanded")));
  function dismiss(): void {
    if (dialog.hasAttribute("data-closing")) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off") {
      dialog.close();
      return;
    }
    dialog.setAttribute("data-closing", "");
    const animation = dialog.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(4px)" }], { duration: 130, easing: "ease-in" });
    void animation.finished.then(() => dialog.close(), () => dialog.close());
  }
  close.addEventListener("click", dismiss);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (dialog.hasAttribute("data-expanded")) setExpanded(false);
    else dismiss();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    opener.focus({ preventScroll: true });
  }, { once: true });

  document.body.append(dialog);
  dialog.showModal();
  void showConversionReport(content, teamId, modelId, report.jobId, undefined, undefined, false).then((result) => {
    if (result?.report.finishedAt) {
      date.setAttribute("datetime", result.report.finishedAt);
      date.textContent = formatMoment(result.report.finishedAt);
    }
  });
}
