import { readCalendarPeriod, calendarWhere } from "../../calendar-period";
import { AppError } from "../../errors";
import { readText } from "../../validation";

export const JOB_FORMATS = ["OBJ", "GLB", "STL", "PLY"];
export const JOB_STATUSES = ["queued", "running", "done", "failed"] as const;
export const QUALITY_THRESHOLD = 80;

export const ERROR_CATEGORIES = {
  timeout: "Превышено время выполнения",
  geometry: "Ошибка геометрии модели",
  assets: "Не удалось прочитать файлы модели",
  unsupported: "Формат или свойства не поддерживаются",
  limit: "Превышен допустимый размер",
  other: "Другая ошибка конвертации",
} as const;

export const ERROR_CODE = `CASE
  WHEN j.error_message ~* '(превышено время|timed out|timeout)' THEN 'timeout'
  WHEN j.error_message ~* '(нормал|геометр|вершин|треугольник|грань|скелет)' THEN 'geometry'
  WHEN j.error_message ~* '(ENOENT|файл не найден|ресурс.*не найден|отсутствует|путь)' THEN 'assets'
  WHEN j.error_message ~* '(не поддержив|неподдерживаем)' THEN 'unsupported'
  WHEN j.error_message ~* '(больше [0-9]|слишком больш|лимит)' THEN 'limit'
  ELSE 'other' END`;

export function readHistoryFilters(query: Record<string, unknown>) {
  const status = readText(query.status);
  const format = readText(query.format);
  const error = readText(query.error);
  const user = readText(query.user);
  const score = readText(query.score);
  const number = (key: string) => {
    const text = readText(query[key]);
    if (!text) return null;
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(text) || Number(text) > 100) throw new AppError(400, "Неверная граница SSIM");
    return Number(text);
  };
  const min = number("minScore");
  const max = number("maxScore");
  if (min !== null && max !== null && min > max) throw new AppError(400, "Неверный диапазон SSIM");
  return {
    period: readCalendarPeriod(query), scope: query.scope === "team", status,
    format: JOB_FORMATS.includes(format) ? format : "",
    error: Object.hasOwn(ERROR_CATEGORIES, error) ? error as keyof typeof ERROR_CATEGORIES : "",
    user: /^\d{1,10}$/.test(user) && +user > 0 && +user <= 2147483647 ? +user : null,
    score: ["scored", "unscored", "low", "good", "range"].includes(score) ? score : "",
    min, max,
  };
}

export function historyConditions(filters: ReturnType<typeof readHistoryFilters>, param: (value: unknown) => string): string[] {
  const conditions = calendarWhere("j.created_at", filters.period, param);
  if (filters.format) conditions.push(`j.target_format = ${param(filters.format)}`);
  if (filters.user !== null) conditions.push(`j.created_by = ${param(filters.user)}`);
  if (filters.error) conditions.push(`j.status = 'failed' AND (${ERROR_CODE}) = ${param(filters.error)}`);
  if (filters.score) {
    conditions.push("j.status = 'done'");
    if (filters.score === "scored" || filters.score === "range") conditions.push("q.similarity_percent IS NOT NULL");
    if (filters.score === "unscored") conditions.push("q.similarity_percent IS NULL");
    if (filters.score === "low") conditions.push(`q.similarity_percent < ${QUALITY_THRESHOLD}`);
    if (filters.score === "good") conditions.push(`q.similarity_percent >= ${QUALITY_THRESHOLD}`);
    if (filters.min !== null) conditions.push(`q.similarity_percent >= ${param(filters.min)}`);
    if (filters.max !== null) conditions.push(`q.similarity_percent <= ${param(filters.max)}`);
  }
  return conditions;
}
