import type { Response } from "express";
import { db } from "../../db";
import { AppError } from "../../errors";

export type ModelVisibility = "shared" | "private";

export function readModelVisibility(value: unknown): ModelVisibility {
  if (value === "shared" || value === "private") return value;
  throw new AppError(400, "Выберите общий или личный доступ");
}

export function modelVisibleTo(alias: string, user: string): string {
  return `(${alias}.visibility = 'shared' OR ${alias}.author_id = ${user})`;
}

export async function requireModelAccess(res: Response, modelId: number): Promise<void> {
  const found = await db.query(
    `SELECT 1 FROM models m JOIN teams t ON t.id = m.team_id
     JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = $3 JOIN users u ON u.id = tm.user_id
     WHERE m.id = $1 AND m.team_id = $2 AND NOT t.is_blocked AND NOT u.is_blocked AND ${modelVisibleTo("m", "$3")}`,
    [modelId, res.locals.team.id, res.locals.user.id],
  );
  if (!found.rowCount) throw new AppError(404, "Модель не найдена");
}

export function logVisibleTo(user: string): string {
  return `((l.model_id IS NOT NULL AND (l.private_model_owner_id IS NULL OR l.private_model_owner_id = ${user}) AND (EXISTS (
      SELECT 1 FROM models m WHERE m.id = l.model_id AND m.team_id = l.team_id AND ${modelVisibleTo("m", user)}
    ) OR (l.model_name IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM models m WHERE m.id = l.model_id
    )))) OR (l.model_id IS NULL AND (l.action IN ('login', 'invite')
      OR l.details ~ '^(Создана команда «|Изменена роль участника [0-9]+: |Исключён участник [0-9]+$)'
      OR l.details IN ('Участник вышел из команды', 'Приглашение отозвано', 'Участник принял приглашение',
        'Создана общая коллекция', 'Переименована общая коллекция', 'Удалена общая коллекция',
        'Модель убрана из общей коллекции', 'Удалена общая модель')
      OR l.details ~ '^В общую коллекцию добавлено моделей: [0-9]+$')))`;
}
