import { h } from "./dom";
import { icon } from "./icons";
import { anchorPopover } from "./popover";
import "./compact-controls.css";
import "./date-range.css";

export type DateRange = { from: string; to: string };
const full = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortMonths = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const months = new Intl.DateTimeFormat("ru-RU", { month: "long", timeZone: "UTC" });
const FIRST_DATE = "0100-01-01", LAST_DATE = "9999-12-31";
const iso = (date: Date) => date.toISOString().slice(0, 10);
const at = (value: string) => new Date(value + "T00:00:00Z");
export function calendarToday(): string {
  const now = new Date();
  return iso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}
export function recentDays(days: number): DateRange {
  const to = calendarToday();
  const start = at(to);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { from: iso(start), to };
}
export function dateRangeLabel({ from, to }: DateRange): string {
  const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(at(value).valueOf()) &&
    iso(at(value)) === value;
  from = isDate(from) ? from : "";
  to = isDate(to) ? to : "";
  const short = (value: string) => `${Number(value.slice(-2))} ${shortMonths[Number(value.slice(5, 7)) - 1]} ${value.slice(0, 4)}`;
  if (!from && !to) return "За всё время";
  if (from === to) return short(from);
  if (!from) return "До " + short(to);
  if (!to) return "С " + short(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return Number(from.slice(-2)) + "–" + short(to);
  const start = short(from);
  return (from.slice(0, 4) === to.slice(0, 4) ? start.slice(0, -5) : start) + " – " + short(to);
}

export function dateRangePicker(options: {
  title: string; value: DateRange; presets: { label: string; days: number | null }[];
  side?: "left" | "below"; change: (range: DateRange) => void;
}) {
  let value = { ...options.value };
  let month = at(value.from || value.to || calendarToday());
  let awaitingEnd = false;
  const caption = h("span", {}, dateRangeLabel(value));
  const trigger = h("button", { class: "date-range-trigger", type: "button" }, icon("calendar"), caption, icon("down"));
  const panel = h("section", { class: "date-range-panel", "aria-label": options.title });
  const button = (label: string, click: () => void, className = "") => {
    const element = h("button", { type: "button", class: className }, label);
    element.addEventListener("click", click);
    return element;
  };
  const from = h("input", { type: "date", "aria-label": "Начало периода" }) as HTMLInputElement;
  const to = h("input", { type: "date", "aria-label": "Конец периода" }) as HTMLInputElement;
  const days = h("div", { class: "date-range-days" });
  const monthSelect = h("select", { "aria-label": "Месяц" }) as HTMLSelectElement;
  const yearSelect = h("select", { "aria-label": "Год" }) as HTMLSelectElement;
  for (let i = 0; i < 12; i++) monthSelect.append(h("option", { value: String(i) }, months.format(new Date(Date.UTC(2020, i, 1)))));
  const preview = h("div", { class: "date-range-preview", "aria-live": "polite" });
  const close = button("×", () => dismiss(), "date-range-close");
  close.setAttribute("aria-label", "Закрыть календарь");
  const apply = button("Применить", () => commit(), "btn small primary") as HTMLButtonElement;
  const previous = button("‹", () => move(-1)) as HTMLButtonElement;
  const next = button("›", () => move(1)) as HTMLButtonElement;
  previous.setAttribute("aria-label", "Предыдущий месяц");
  next.setAttribute("aria-label", "Следующий месяц");
  const draft = () => ({ from: from.value, to: to.value });
  function dismiss(): void { panel.hidePopover(); trigger.focus(); }
  function set(range: DateRange): void {
    value = { ...range };
    caption.textContent = dateRangeLabel(value);
  }
  function commit(): void {
    if (apply.disabled) return;
    set(draft());
    dismiss();
    options.change({ ...value });
  }
  function fill(range: DateRange): void {
    from.value = range.from;
    to.value = range.to;
    awaitingEnd = false;
    month = at(range.from || range.to || calendarToday());
    render();
  }
  function move(offset: number): void {
    month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + offset, 1));
    render();
  }
  function pick(day: string): void {
    if (awaitingEnd && from.value) {
      if (day < from.value) { to.value = from.value; from.value = day; }
      else to.value = day;
      awaitingEnd = false;
    } else {
      from.value = day;
      to.value = "";
      awaitingEnd = true;
    }
    render(day);
  }
  function render(focusDay?: string): void {
    const { from: first, to: last } = draft();
    apply.disabled = !from.validity.valid || !to.validity.valid || Boolean(first && last && first > last);
    preview.textContent = apply.disabled ? "Проверьте даты и порядок границ." : dateRangeLabel(draft());
    const year = month.getUTCFullYear();
    const index = month.getUTCMonth();
    monthSelect.value = String(index);
    if (!yearSelect.options.length || !Array.from(yearSelect.options).some((option) => Number(option.value) === year)) {
      yearSelect.replaceChildren();
      for (let y = Math.max(100, year - 50); y <= Math.min(9999, year + 50); y++) {
        yearSelect.append(h("option", { value: String(y) }, String(y)));
      }
    }
    yearSelect.value = String(year);
    previous.disabled = year === 100 && index === 0;
    next.disabled = year === 9999 && index === 11;
    const offset = (new Date(Date.UTC(year, index, 1)).getUTCDay() + 6) % 7;
    days.replaceChildren(...Array.from({ length: offset }, () => h("span")));
    let currentDay: HTMLElement | undefined;
    const prefix = iso(new Date(Date.UTC(year, index, 1))).slice(0, 7);
    const focusable = focusDay ?? [first, last, calendarToday()].find((value) => value.startsWith(prefix)) ?? prefix + "-01";
    for (let day = 1; day <= new Date(Date.UTC(year, index + 1, 0)).getUTCDate(); day++) {
      const date = iso(new Date(Date.UTC(year, index, day)));
      const item = button(String(day), () => pick(date));
      item.dataset.date = date;
      item.tabIndex = date === focusable ? 0 : -1;
      item.setAttribute("aria-label", full.format(at(date)));
      const edge = date === first || date === last;
      item.setAttribute("aria-pressed", String(edge));
      item.classList.toggle("in-range", Boolean(first && last && date > first && date < last));
      if (date === focusDay) currentDay = item;
      days.append(item);
    }
    currentDay?.focus();
  }
  days.addEventListener("keydown", (event) => {
    const date = (event.target as HTMLElement).dataset.date;
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!date || offset === undefined) return;
    event.preventDefault();
    const day = at(date);
    day.setUTCDate(day.getUTCDate() + offset);
    if (day < at(FIRST_DATE) || day > at(LAST_DATE)) return;
    month = day;
    render(iso(day));
  });
  for (const select of [monthSelect, yearSelect]) {
    select.addEventListener("change", () => {
      month = new Date(Date.UTC(Number(yearSelect.value), Number(monthSelect.value), 1));
      render();
    });
  }
  for (const field of [from, to]) {
    field.addEventListener("input", () => {
      awaitingEnd = false;
      if (field.value && field.validity.valid) month = at(field.value);
      render();
    });
    field.min = FIRST_DATE;
    field.max = LAST_DATE;
  }
  panel.append(
    h("header", {}, h("strong", {}, options.title), close),
    h("div", { class: "date-range-presets" }, ...options.presets.map(({ label, days }) =>
      button(label, () => fill(days === null ? { from: "", to: "" } : recentDays(days)), "btn small"))),
    h("div", { class: "date-range-month" }, previous, monthSelect, yearSelect, next),
    h("div", { class: "date-range-days date-range-week", "aria-hidden": "true" },
      ...["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((day) => h("span", {}, day))),
    days,
    h("div", { class: "date-range-fields" }, preview,
      h("div", { class: "compact-range" }, h("label", {}, "С", from), h("label", {}, "По", to))),
    h("footer", {}, button("Отмена", dismiss, "btn small"), apply),
  );
  panel.addEventListener("beforetoggle", (event) => {
    if (event.newState === "open") fill(value);
  });
  const dispose = anchorPopover(trigger, panel, options.side);
  return { trigger, set, dispose };
}
