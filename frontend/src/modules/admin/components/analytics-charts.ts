import type { JobStatus } from "@shared/api/types";
import { dateRangeLabel } from "@shared/ui/date-range";
import { h } from "@shared/ui/dom";
import { formatNumber } from "@shared/ui/format";
import type { ConversionAnalytics } from "../api";

export const statuses: Record<JobStatus, string> = {
  done: "Успешные", failed: "С ошибками", running: "В процессе", queued: "В очереди",
};
export const percent = (count: number, total: number) => (total ? count / total * 100 : 0);
export const percentLabel = (count: number, total: number) =>
  percent(count, total).toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "%";
type Link = (params?: Record<string, string>) => string;

export function activityChart(data: ConversionAnalytics, link: Link): HTMLElement {
  if (!data.buckets.length) return h("p", { class: "analytics-empty" }, "За выбранный период запусков не было.");
  const host = h("div", { class: "analytics-activity-plot" });
  const chart = h("div", { class: "analytics-bars", style: "--bar-count:" + data.buckets.length });
  const tooltip = h("div", { class: "analytics-chart-tip", hidden: "" });
  const peak = data.buckets.reduce((max, bucket) => Math.max(max, bucket.count), 1);
  const step = peak <= 4 ? 1 : Math.ceil(peak / 4);
  const limit = step * 4;
  const axis = h("div", { class: "analytics-axis", "aria-hidden": "true" });
  for (let level = limit; level >= 0; level -= step) axis.append(h("span", {}, formatNumber(level)));
  data.buckets.forEach((bucket, index) => {
    const name = dateRangeLabel(bucket);
    const breakdown = (Object.keys(statuses) as JobStatus[]).map((status) => `${statuses[status]}: ${bucket.status[status]}`).join(" · ");
    const label = `${name}. Запусков: ${bucket.count}. ${breakdown}`;
    const mark = h("a", { href: link({ from: bucket.from, to: bucket.to }), "aria-label": label,
      "data-tick": String(index % Math.ceil(data.buckets.length / 12) === 0),
      "data-empty": String(bucket.count === 0), style: "--height:" + percent(bucket.count, limit) + "%" },
      h("i", { "aria-hidden": "true" }),
      h("span", { "aria-hidden": "true" }, bucket.from.slice(8) + "." + bucket.from.slice(5, 7)));
    const show = () => {
      tooltip.replaceChildren(h("strong", {}, name), h("span", {}, "Запусков: " + bucket.count), h("small", {}, breakdown));
      tooltip.hidden = false;
    };
    mark.addEventListener("focus", show);
    mark.addEventListener("pointerenter", show);
    mark.addEventListener("pointerleave", () => { if (document.activeElement !== mark) tooltip.hidden = true; });
    mark.addEventListener("blur", () => { tooltip.hidden = true; });
    chart.append(mark);
  });
  host.append(axis, chart, tooltip);
  return host;
}

export function statusChart(data: ConversionAnalytics, total: number, link: Link): HTMLElement {
  if (!total) return h("p", { class: "analytics-empty" }, "Нет конвертаций за выбранный период.");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 144 144");
  const legend = h("div", { class: "analytics-legend" });
  const wrap = h("div", { class: "analytics-ring" }, svg,
    h("div", { class: "analytics-ring-total" }, h("b", {}, formatNumber(total)), h("small", {}, "запусков")));
  let offset = 0;
  for (const status of Object.keys(statuses) as JobStatus[]) {
    const count = data.status[status];
    const share = percent(count, total);
    const text = `${statuses[status]}: ${formatNumber(count)} (${percentLabel(count, total)})`;
    const href = link({ status });
    if (count) {
      const item = document.createElementNS(ns, "a");
      item.setAttribute("href", href);
      item.setAttribute("aria-label", text);
      const segment = document.createElementNS(ns, "circle");
      for (const [key, value] of Object.entries({ cx: 72, cy: 72, r: 61, pathLength: 100,
        "stroke-dasharray": `${share} ${100 - share}`, "stroke-dashoffset": -offset })) segment.setAttribute(key, String(value));
      segment.setAttribute("class", "analytics-ring-segment " + status);
      const title = document.createElementNS(ns, "title");
      title.textContent = text;
      item.append(segment, title);
      svg.append(item);
      offset += share;
    }
    legend.append(h("a", { href, title: text },
      h("i", { class: status }), h("span", {}, statuses[status]),
      h("b", {}, formatNumber(count)), h("small", {}, percentLabel(count, total))));
  }
  return h("div", { class: "analytics-chart-results" }, wrap, legend);
}
