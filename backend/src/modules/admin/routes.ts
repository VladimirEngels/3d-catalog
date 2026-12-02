import { Router, type Request } from "express";
import { AppError } from "../../errors";
import { log } from "../../logger";
import { requireAuth, requireSystemAdmin } from "../../middleware/auth";
import { requireTeamRole } from "../../middleware/team-access";
import { readId, readText } from "../../validation";
import { readCalendarPeriod } from "../../calendar-period";
import { analyticsResources, conversionAnalytics, workspaceAnalytics } from "./workspace-analytics";
import * as repository from "./repository";

export const adminRouter = Router();

const PAGE_SIZE = 50;
const LOG_ACTIONS = ["login", "create", "update", "delete", "download", "convert", "invite"];
const ALLOWED_PERIODS = [14, 30, 90];
const DEFAULT_PERIOD = 14;

function readPage(req: Request): number {
  const text = readText(req.query.page);
  return /^\d{1,6}$/.test(text) ? Number(text) : 0;
}

function readPeriod(req: Request): number {
  const days = Number(req.query.days);
  return ALLOWED_PERIODS.includes(days) ? days : DEFAULT_PERIOD;
}

function readStatus(req: Request): string {
  const status = readText(req.query.status);
  return status === "active" || status === "blocked" ? status : "";
}

function readSmallNumber(value: unknown): number | null {
  const text = readText(value);
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
}

adminRouter.get("/teams/:teamId/log", requireAuth, requireTeamRole("owner"), async (req, res) => {
  const action = readText(req.query.action);
  const page = readPage(req);
  const rows = await repository.listTeamLog(res.locals.team.id, res.locals.user.id, {
    userId: readSmallNumber(req.query.user),
    action: LOG_ACTIONS.includes(action) ? action : null,
    days: readSmallNumber(req.query.days),
    period: readCalendarPeriod(req.query),
    query: readText(req.query.q).trim().slice(0, 200),
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });

  res.json({
    items: rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      action: row.action,
      details: row.details,
      modelId: row.model_link_id,
      modelName: row.model_name,
      currentModelName: row.model_name === null ? row.current_model_name : null,
      versionNumber: row.version_number,
      userName: row.user_name,
      userId: row.user_id,
      avatarRevision: row.avatar_revision,
    })),
    total: rows.length > 0 ? Number(rows[0].total) : 0,
    page,
    pageSize: PAGE_SIZE,
    authors: await repository.listLogAuthors(res.locals.team.id, res.locals.user.id),
  });
});

adminRouter.get(
  "/teams/:teamId/summary",
  requireAuth,
  requireTeamRole("owner"),
  async (req, res) => {
    res.json(await repository.getTeamSummary(res.locals.team.id, readPeriod(req), res.locals.user.id));
  },
);

adminRouter.get("/teams/:teamId/analytics/:section", requireAuth, requireTeamRole("owner"), async (req, res) => {
  const teamId = res.locals.team.id;
  res.set("Cache-Control", "private, no-store");
  if (req.params.section === "resources") {
    res.json(await analyticsResources(teamId, res.locals.user.id, req.query.sort === "triangles"));
    return;
  }
  const period = readCalendarPeriod(req.query);
  if (req.params.section === "workspace") res.json(await workspaceAnalytics(teamId, res.locals.user.id, period));
  else if (req.params.section === "conversions") res.json(await conversionAnalytics(teamId, res.locals.user.id, period));
  else throw new AppError(404, "Раздел аналитики не найден");
});

adminRouter.get("/admin/stats", requireAuth, requireSystemAdmin, async (req, res) => {
  res.json(await repository.getSystemStats(readPeriod(req)));
});

const userForClient = (row: Awaited<ReturnType<typeof repository.listUsers>>[number]) => ({
  id: row.id, name: row.name, email: row.email, isAdmin: row.is_system_admin, isBlocked: row.is_blocked,
  createdAt: row.created_at, teamCount: Number(row.team_count), lastLogin: row.last_login, avatarRevision: row.avatar_revision,
});
const teamForClient = (row: Awaited<ReturnType<typeof repository.listTeams>>[number]) => ({
  id: row.id, name: row.name, isBlocked: row.is_blocked, createdAt: row.created_at, ownerEmails: row.owner_emails, ownerNames: row.owner_names,
  memberCount: Number(row.member_count), modelCount: Number(row.model_count), diskBytes: Number(row.disk_bytes),
});

adminRouter.get("/admin/users", requireAuth, requireSystemAdmin, async (req, res) => {
  const page = readPage(req);
  const role = req.query.role === "admin" || req.query.role === "user" ? req.query.role : "";
  const [rows, counts] = await Promise.all([
    repository.listUsers(readText(req.query.q).trim().slice(0, 200), readStatus(req), PAGE_SIZE,
      page * PAGE_SIZE, role, readText(req.query.sort)),
    repository.adminCounts("user"),
  ]);
  res.json({ items: rows.map(userForClient), total: Number(rows[0]?.total ?? 0), page, pageSize: PAGE_SIZE, counts });
});

adminRouter.get("/admin/teams", requireAuth, requireSystemAdmin, async (req, res) => {
  const page = readPage(req);
  const [rows, counts] = await Promise.all([
    repository.listTeams(readText(req.query.q).trim().slice(0, 200), readStatus(req), PAGE_SIZE,
      page * PAGE_SIZE, readText(req.query.sort)),
    repository.adminCounts("team"),
  ]);
  res.json({ items: rows.map(teamForClient), total: Number(rows[0]?.total ?? 0), page, pageSize: PAGE_SIZE, counts });
});

function auditFilters(req: Request, limit: number) {
  const action = readText(req.query.action);
  const kind: "user" | "team" | undefined = req.query.kind === "user" || req.query.kind === "team" ? req.query.kind : undefined;
  const targetId = kind ? readSmallNumber(req.query.target) ?? undefined : undefined;
  return { kind: targetId === undefined ? undefined : kind, targetId, query: readText(req.query.q).trim().slice(0, 200), action: ["login", "block", "unblock"].includes(action) ? action : "",
    actorId: readSmallNumber(req.query.actor), days: [7, 30, 90].find(days => String(days) === req.query.days), period: readCalendarPeriod(req.query), page: readPage(req), limit };
}

adminRouter.get("/admin/audit", requireAuth, requireSystemAdmin, async (req, res) => {
  const [audit, actors] = await Promise.all([
    repository.listSystemAudit(auditFilters(req, PAGE_SIZE)), repository.listAuditActors(),
  ]);
  res.json({ ...audit, actors });
});

adminRouter.get("/admin/users/:userId", requireAuth, requireSystemAdmin, async (req, res) => {
  const id = readId(req.params.userId);
  const [users, memberships, audit] = await Promise.all([
    repository.listUsers("", "", 1, 0, "", "", id),
    repository.listMemberships("user", id),
    repository.listSystemAudit({ ...auditFilters(req, 8), page: 0, kind: "user", targetId: id }),
  ]);
  if (!users[0]) throw new AppError(404, "Пользователь не найден");
  res.json({ ...userForClient(users[0]), memberships, audit: audit.items });
});

adminRouter.get("/admin/teams/:teamId", requireAuth, requireSystemAdmin, async (req, res) => {
  const id = readId(req.params.teamId);
  const [teams, memberships, audit] = await Promise.all([
    repository.listTeams("", "", 1, 0, "", id),
    repository.listMemberships("team", id),
    repository.listSystemAudit({ ...auditFilters(req, 8), page: 0, kind: "team", targetId: id }),
  ]);
  if (!teams[0]) throw new AppError(404, "Команда не найдена");
  res.json({ ...teamForClient(teams[0]), memberships, audit: audit.items });
});

function readReason(value: unknown, blocked: boolean): string | null {
  const reason = readText(value).trim();
  if ((blocked && !reason) || reason.length > 500) throw new AppError(400, "Укажите причину блокировки длиной до 500 символов");
  return reason || null;
}

function readBlocked(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new AppError(400, "Неверное значение блокировки");
  }
  return value;
}

adminRouter.patch("/admin/users/:userId", requireAuth, requireSystemAdmin, async (req, res) => {
  const userId = readId(req.params.userId);
  const blocked = readBlocked(req.body?.blocked);
  if (userId === res.locals.user.id) {
    throw new AppError(400, "Нельзя заблокировать самого себя");
  }
  if (!(await repository.setBlocked("user", userId, blocked, res.locals.user.id, readReason(req.body?.reason, blocked)))) {
    throw new AppError(404, "Пользователь не найден");
  }
  log(
    "INFO",
    `Пользователь ${userId}: ${blocked ? "заблокирован" : "разблокирован"}, администратор ${res.locals.user.email}`,
  );
  res.status(204).end();
});

adminRouter.patch("/admin/teams/:teamId", requireAuth, requireSystemAdmin, async (req, res) => {
  const teamId = readId(req.params.teamId);
  const blocked = readBlocked(req.body?.blocked);
  if (!(await repository.setBlocked("team", teamId, blocked, res.locals.user.id, readReason(req.body?.reason, blocked)))) {
    throw new AppError(404, "Команда не найдена");
  }
  log(
    "INFO",
    `Команда ${teamId}: ${blocked ? "заблокирована" : "разблокирована"}, администратор ${res.locals.user.email}`,
  );
  res.status(204).end();
});
