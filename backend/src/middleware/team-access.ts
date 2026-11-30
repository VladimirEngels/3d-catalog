import type { PoolClient } from "pg";
import type { NextFunction, Request, Response } from "express";
import { db } from "../db";
import { AppError } from "../errors";
import { readId } from "../validation";

export type Role = "viewer" | "member" | "owner";

const roleRank: Record<Role, number> = { viewer: 1, member: 2, owner: 3 };

declare global {
  namespace Express {
    interface Locals {
      team: { id: number; role: Role };
    }
  }
}

export async function checkTeamRole(teamId: number, userId: number, minRole: Role, client?: PoolClient): Promise<Role> {
  const { rows: [membership] } = await (client ?? db).query<{ role: Role; team_blocked: boolean; user_blocked: boolean }>(
    `SELECT m.role, t.is_blocked AS team_blocked, u.is_blocked AS user_blocked
     FROM team_members m JOIN teams t ON t.id = m.team_id JOIN users u ON u.id = m.user_id
     WHERE m.team_id = $1 AND m.user_id = $2 ${client ? "FOR SHARE OF u" : ""}`,
    [teamId, userId],
  );
  if (!membership) throw new AppError(404, "Команда не найдена");
  if (membership.user_blocked) throw new AppError(401, "Нужно войти в систему");
  if (membership.team_blocked) throw new AppError(403, "Команда заблокирована администратором");
  if (roleRank[membership.role] < roleRank[minRole]) throw new AppError(403, "Для этого действия не хватает прав");
  return membership.role;
}

export function requireTeamRole(minRole: Role) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const id = readId(req.params.teamId);
    res.locals.team = { id, role: await checkTeamRole(id, res.locals.user.id, minRole) };
    next();
  };
}
