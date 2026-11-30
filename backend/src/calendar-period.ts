import { AppError } from "./errors";
import { readText } from "./validation";

export function readCalendarPeriod(query: Record<string, unknown>) {
  function boundary(value: unknown): string | null {
    if (value === undefined || value === "") return null;
    const text = readText(value);
    const date = new Date(text + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || text < "0100-01-01" ||
        !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
      throw new AppError(400, "Укажите корректную дату");
    }
    return text;
  }
  const from = boundary(query.from);
  const to = boundary(query.to);
  const tz = readText(query.tz) || "UTC";
  if (from && to && from > to) throw new AppError(400, "Начало периода позже окончания");
  try {
    if (!/^[A-Za-z0-9_+\/-]{1,64}$/.test(tz)) throw new RangeError();
    new Intl.DateTimeFormat("en", { timeZone: tz });
  } catch {
    throw new AppError(400, "Укажите корректный часовой пояс");
  }
  return { from, to, tz };
}

export function calendarWhere(
  column: string, period: ReturnType<typeof readCalendarPeriod>, param: (value: unknown) => string,
): string[] {
  if (!period.from && !period.to) return [];
  const zone = param(period.tz);
  const bounds: string[] = [];
  if (period.from) bounds.push(`${column} >= (${param(period.from)}::date::timestamp AT TIME ZONE ${zone}::text)`);
  if (period.to) bounds.push(`${column} < ((${param(period.to)}::date + 1)::timestamp AT TIME ZONE ${zone}::text)`);
  return bounds;
}
