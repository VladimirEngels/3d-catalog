import { logVisibleTo, modelVisibleTo } from "../catalog/model-access";
import { calendarWhere, type readCalendarPeriod } from "../../calendar-period";
import { db, transaction } from "../../db";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { storageRoot } from "../../storage";
import { ERROR_CATEGORIES, ERROR_CODE } from "../conversion/history-filters";

export interface LogFilters {
  userId: number | null;
  action: string | null;
  days: number | null;
  period: ReturnType<typeof readCalendarPeriod>;
  query: string;
  limit: number;
  offset: number;
}

export interface LogRow {
  id: number;
  created_at: Date;
  action: string;
  details: string | null;
  model_name: string | null;
  current_model_name: string | null;
  version_number: number | null;
  model_link_id: number | null;
  user_name: string;
  user_id: number;
  avatar_revision: string | null;
  total: string;
}

export async function listTeamLog(teamId: number, viewerId: number, filters: LogFilters): Promise<LogRow[]> {
  const params: unknown[] = [teamId, viewerId];
  const conditions = [
    logVisibleTo("$2"),
    `(l.team_id = $1 OR (l.team_id IS NULL AND l.action = 'login' AND EXISTS (
        SELECT 1 FROM team_members m
        WHERE m.team_id = $1 AND m.user_id = l.user_id AND m.joined_at <= l.created_at)))`,
  ];

  function param(value: unknown): string {
    params.push(value);
    return `$${params.length}`;
  }

  if (filters.userId !== null) {
    conditions.push(`l.user_id = ${param(filters.userId)}`);
  }
  if (filters.action !== null) {
    conditions.push(`l.action = ${param(filters.action)}`);
  }
  if (filters.days !== null) {
    conditions.push(`l.created_at >= now() - ${param(filters.days)} * interval '1 day'`);
  }
  conditions.push(...calendarWhere("l.created_at", filters.period, param));
  if (filters.query !== "") {
    const escaped = filters.query.replace(/[\\%_]/g, "\\$&");
    conditions.push(`concat_ws(' ', l.model_name, CASE WHEN l.version_number IS NOT NULL THEN 'v' || l.version_number END, l.details) ILIKE ${param(`%${escaped}%`)}`);
  }

  const result = await db.query<LogRow>(
    `SELECT l.id, l.created_at, l.action, l.details, l.model_name, l.version_number, m.id AS model_link_id, m.name AS current_model_name, u.name AS user_name, u.id AS user_id,
            av.revision AS avatar_revision, count(*) OVER () AS total
     FROM action_log l
     LEFT JOIN models m ON m.id = l.model_id AND m.team_id = l.team_id
     JOIN users u ON u.id = l.user_id
     LEFT JOIN user_avatars av ON av.user_id = u.id
     WHERE ${conditions.join(" AND ")}
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT ${param(filters.limit)} OFFSET ${param(filters.offset)}`,
    params,
  );
  return result.rows;
}

export async function listLogAuthors(teamId: number, viewerId: number): Promise<{ id: number; name: string }[]> {
  const result = await db.query<{ id: number; name: string }>(
    `SELECT DISTINCT u.id, u.name
     FROM users u
     WHERE u.id IN (SELECT user_id FROM team_members WHERE team_id = $1)
        OR u.id IN (SELECT l.user_id FROM action_log l WHERE l.team_id = $1 AND ${logVisibleTo("$2")})
     ORDER BY u.name`,
    [teamId, viewerId],
  );
  return result.rows;
}

export interface DayCount {
  day: string;
  count: number;
}

async function countJobsByDay(teamId: number | null, days: number, viewerId: number | null = null): Promise<DayCount[]> {
  const result = await db.query<{ day: string; count: string }>(
    `SELECT to_char(d, 'DD.MM') AS day, count(j.id) AS count
     FROM generate_series(current_date - ($2::int - 1), current_date, interval '1 day') d
     LEFT JOIN (
       SELECT j.id, j.created_at
       FROM conversion_jobs j
       JOIN model_versions v ON v.id = j.version_id
       JOIN models m ON m.id = v.model_id
       WHERE $1::int IS NULL OR (m.team_id = $1 AND ${modelVisibleTo("m", "$3")})
     ) j ON j.created_at >= d AND j.created_at < d + interval '1 day'
     GROUP BY d
     ORDER BY d`,
    [teamId, days, viewerId],
  );
  return result.rows.map((row) => ({ day: row.day, count: Number(row.count) }));
}

export async function getTeamSummary(teamId: number, days: number, viewerId: number) {
  const totals = await db.query<{
    models: string;
    members: string;
    new_models: string;
    new_members: string;
  }>(
    `SELECT (SELECT count(*) FROM models m WHERE m.team_id = $1 AND ${modelVisibleTo("m", "$3")}) AS models,
            (SELECT count(*) FROM team_members WHERE team_id = $1) AS members,
            (SELECT count(*) FROM models m WHERE m.team_id = $1 AND ${modelVisibleTo("m", "$3")} AND created_at >= now() - $2::int * interval '1 day') AS new_models,
            (SELECT count(*) FROM team_members WHERE team_id = $1 AND joined_at >= now() - $2::int * interval '1 day') AS new_members`,
    [teamId, days, viewerId],
  );

  const teamJobs = `
    FROM conversion_jobs j
    JOIN model_versions v ON v.id = j.version_id
    JOIN models m ON m.id = v.model_id
    WHERE m.team_id = $1 AND ${modelVisibleTo("m", "$3")} AND j.created_at >= now() - $2::int * interval '1 day'`;

  const jobs = await db.query<{ total: string; failed: string }>(
    `SELECT count(*) AS total, count(*) FILTER (WHERE j.status = 'failed') AS failed ${teamJobs}`,
    [teamId, days, viewerId],
  );
  const reasons = await db.query<{ reason: string; count: string }>(
    `SELECT j.error_message AS reason, count(*) AS count
     ${teamJobs} AND j.status = 'failed'
     GROUP BY j.error_message
     ORDER BY count(*) DESC, j.error_message
     LIMIT 8`,
    [teamId, days, viewerId],
  );
  const formats = await db.query<{ format: string; count: string }>(
    `SELECT j.target_format AS format, count(*) AS count
     ${teamJobs}
     GROUP BY j.target_format
     ORDER BY count(*) DESC, j.target_format`,
    [teamId, days, viewerId],
  );
  const largest = await db.query<{
    id: number;
    name: string;
    author_name: string;
    triangles_count: number;
    size_bytes: string;
  }>(
    `SELECT m.id, m.name, u.name AS author_name, v.triangles_count,
            (SELECT COALESCE(sum(f.size_bytes), 0) FROM files f WHERE f.version_id = v.id) AS size_bytes
     FROM models m
     JOIN users u ON u.id = m.author_id
     JOIN LATERAL (
       SELECT * FROM model_versions WHERE model_id = m.id ORDER BY is_current DESC, version_number DESC LIMIT 1
     ) v ON true
     WHERE m.team_id = $1 AND ${modelVisibleTo("m", "$2")}
     ORDER BY size_bytes DESC, m.id
     LIMIT 5`,
    [teamId, viewerId],
  );

  return {
    models: Number(totals.rows[0].models),
    members: Number(totals.rows[0].members),
    newModels: Number(totals.rows[0].new_models),
    newMembers: Number(totals.rows[0].new_members),
    jobs: Number(jobs.rows[0].total),
    failedJobs: Number(jobs.rows[0].failed),
    jobsByDay: await countJobsByDay(teamId, days, viewerId),
    errorReasons: reasons.rows.map((row) => ({ reason: row.reason, count: Number(row.count) })),
    formats: formats.rows.map((row) => ({ format: row.format, count: Number(row.count) })),
    largestModels: largest.rows.map((row) => ({
      id: row.id,
      name: row.name,
      authorName: row.author_name,
      triangles: row.triangles_count,
      sizeBytes: Number(row.size_bytes),
    })),
  };
}

export async function getSystemStats(days: number) {
  const result = await db.query<{
    users: string;
    new_users: string;
    teams: string;
    new_teams: string;
    disk_bytes: string;
    models: string;
    jobs: string;
    done_jobs: string;
    failed_jobs: string;
  }>(
    `SELECT (SELECT count(*) FROM users) AS users,
            (SELECT count(*) FROM users WHERE created_at >= now() - $1::int * interval '1 day') AS new_users,
            (SELECT count(*) FROM teams) AS teams,
            (SELECT count(*) FROM teams WHERE created_at >= now() - $1::int * interval '1 day') AS new_teams,
            (SELECT count(*) FROM models) AS models,
            (SELECT COALESCE(sum(size_bytes), 0) FROM files) + (SELECT COALESCE(sum(size_bytes), 0) FROM textures) AS disk_bytes,
            (SELECT count(*) FROM conversion_jobs WHERE created_at >= now() - $1::int * interval '1 day') AS jobs,
            (SELECT count(*) FROM conversion_jobs WHERE status = 'done' AND created_at >= now() - $1::int * interval '1 day') AS done_jobs,
            (SELECT count(*) FROM conversion_jobs WHERE status = 'failed' AND created_at >= now() - $1::int * interval '1 day') AS failed_jobs`,
    [days],
  );
  const row = result.rows[0];
  const [errors, processing, storage, storageTeams, jobsByDay] = await Promise.all([
    db.query<{ code: keyof typeof ERROR_CATEGORIES; count: number }>(
      `SELECT (${ERROR_CODE}) AS code, count(*)::int AS count FROM conversion_jobs j
       WHERE j.status='failed' AND j.created_at >= now() - $1::int * interval '1 day'
       GROUP BY 1 ORDER BY count DESC, code`, [days]),
    db.query<{ queued: number; running: number; oldestSeconds: number | null; worker: boolean }>(
      `SELECT count(*) FILTER (WHERE status='queued')::int AS queued,
        count(*) FILTER (WHERE status='running')::int AS running,
        floor(extract(epoch FROM now() - min(created_at) FILTER (WHERE status='queued')))::int AS "oldestSeconds",
        EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=300305 AND objid=1
          AND objsubid=2 AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS worker
        FROM conversion_jobs`),
    access(storageRoot(), constants.R_OK | constants.W_OK).then(() => true, () => false),
    db.query<{ name: string; bytes: string }>(
      `WITH usage AS (
        SELECT m.team_id, f.size_bytes FROM files f LEFT JOIN conversion_jobs j ON j.id=f.job_id
        JOIN model_versions v ON v.id=coalesce(f.version_id,j.version_id) JOIN models m ON m.id=v.model_id
        UNION ALL
        SELECT m.team_id, x.size_bytes FROM textures x LEFT JOIN textures source ON source.id=x.source_texture_id
        JOIN model_versions v ON v.id=coalesce(x.version_id,source.version_id) JOIN models m ON m.id=v.model_id
      )
      SELECT t.name, sum(size_bytes) AS bytes FROM usage JOIN teams t ON t.id=team_id
      GROUP BY t.id ORDER BY bytes DESC, t.id LIMIT 8`),
    countJobsByDay(null, days),
  ]);
  return {
    users: Number(row.users),
    newUsers: Number(row.new_users),
    teams: Number(row.teams),
    newTeams: Number(row.new_teams),
    models: Number(row.models),
    diskBytes: Number(row.disk_bytes),
    jobs: Number(row.jobs),
    failedJobs: Number(row.failed_jobs),
    doneJobs: Number(row.done_jobs),
    jobsByDay,
    errors: errors.rows.map(({ code, count }) => ({ reason: ERROR_CATEGORIES[code], count })),
    queue: processing.rows[0],
    storageAvailable: storage,
    storageTeams: storageTeams.rows.map(({ name, bytes }) => ({ name, bytes: Number(bytes) })),
  };
}

function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, "\\$&")}%`;
}

export async function listUsers(query: string, status: string, limit: number, offset: number,
  role = "", sort = "", id: number | null = null) {
  const result = await db.query<{
    id: number;
    name: string;
    email: string;
    is_system_admin: boolean;
    is_blocked: boolean;
    created_at: Date;
    team_count: string;
    last_login: Date | null;
    avatar_revision: string | null;
    total: string;
  }>(
    `SELECT u.id, u.name, u.email, u.is_system_admin, u.is_blocked, u.created_at, av.revision AS avatar_revision,
            (SELECT count(*) FROM team_members m WHERE m.user_id = u.id) AS team_count,
            (SELECT max(l.created_at) FROM action_log l WHERE l.user_id = u.id AND l.action = 'login') AS last_login,
            count(*) OVER () AS total
     FROM users u LEFT JOIN user_avatars av ON av.user_id=u.id
     WHERE (u.name ILIKE $1 OR u.email ILIKE $1)
       AND ($2 = '' OR ($2 = 'blocked' AND u.is_blocked) OR ($2 = 'active' AND NOT u.is_blocked))
       AND ($5 = '' OR u.is_system_admin = ($5 = 'admin'))
       AND ($6::int IS NULL OR u.id = $6)
     ORDER BY ${sort === "name" ? "lower(u.name), u.id" : sort === "login" ? "last_login DESC NULLS LAST, u.id DESC" : "u.created_at DESC, u.id DESC"}
     LIMIT $3 OFFSET $4`,
    [likePattern(query), status, limit, offset, role, id],
  );
  return result.rows;
}

export async function listTeams(query: string, status: string, limit: number, offset: number,
  sort = "", id: number | null = null) {
  const result = await db.query<{
    id: number;
    name: string;
    is_blocked: boolean;
    created_at: Date;
    owner_emails: string[];
    owner_names: string[];
    member_count: string;
    model_count: string;
    disk_bytes: string;
    total: string;
  }>(
    `SELECT t.id, t.name, t.is_blocked, t.created_at,
            ARRAY(
              SELECT u.email FROM team_members m JOIN users u ON u.id = m.user_id
              WHERE m.team_id = t.id AND m.role = 'owner' ORDER BY u.email
            ) AS owner_emails,
            ARRAY(SELECT u.name FROM team_members m JOIN users u ON u.id=m.user_id
              WHERE m.team_id=t.id AND m.role='owner' ORDER BY u.email) AS owner_names,
            (SELECT count(*) FROM team_members m WHERE m.team_id = t.id) AS member_count,
            (SELECT count(*) FROM models m WHERE m.team_id = t.id) AS model_count,
            (SELECT COALESCE(sum(f.size_bytes), 0)
             FROM files f
             LEFT JOIN conversion_jobs j ON j.id = f.job_id
             JOIN model_versions v ON v.id = COALESCE(f.version_id, j.version_id)
             JOIN models m ON m.id = v.model_id
             WHERE m.team_id = t.id)
            + (SELECT COALESCE(sum(x.size_bytes), 0)
               FROM textures x
               LEFT JOIN textures source ON source.id = x.source_texture_id
               JOIN model_versions v ON v.id = COALESCE(x.version_id, source.version_id)
               JOIN models m ON m.id = v.model_id
               WHERE m.team_id = t.id) AS disk_bytes,
            count(*) OVER () AS total
     FROM teams t
     WHERE (t.name ILIKE $1 OR EXISTS (
              SELECT 1 FROM team_members m JOIN users u ON u.id = m.user_id
              WHERE m.team_id = t.id AND m.role = 'owner' AND (u.email ILIKE $1 OR u.name ILIKE $1)))
       AND ($2 = '' OR ($2 = 'blocked' AND t.is_blocked) OR ($2 = 'active' AND NOT t.is_blocked))
       AND ($5::int IS NULL OR t.id = $5)
     ORDER BY ${sort === "name" ? "lower(t.name), t.id" : sort === "storage" ? "disk_bytes DESC, t.id DESC" : "t.created_at DESC, t.id DESC"}
     LIMIT $3 OFFSET $4`,
    [likePattern(query), status, limit, offset, id],
  );
  return result.rows;
}

export async function adminCounts(kind: "user" | "team") {
  const { rows } = await db.query<{ total: number; active: number; blocked: number }>(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT is_blocked)::int AS active,
       count(*) FILTER (WHERE is_blocked)::int AS blocked FROM ${kind === "user" ? "users" : "teams"}`);
  return rows[0];
}

export async function listMemberships(kind: "user" | "team", id: number) {
  return (await db.query(
    `SELECT ${kind === "user" ? "t.id,t.name" : 'u.id,u.name,u.email,av.revision AS "avatarRevision"'}, m.role, m.joined_at AS "joinedAt"
     FROM team_members m JOIN teams t ON t.id=m.team_id JOIN users u ON u.id=m.user_id
     LEFT JOIN user_avatars av ON av.user_id=u.id
     WHERE ${kind === "user" ? "u.id" : "t.id"}=$1 ORDER BY m.role='owner' DESC, 2, 1`, [id])).rows;
}

export async function setBlocked(kind: "user" | "team", id: number, blocked: boolean, actorId: number, reason: string | null) {
  return transaction(async (client) => {
    const table = kind === "user" ? "users" : "teams";
    const result = await client.query<{ name: string; is_blocked: boolean }>(
      `SELECT name,is_blocked FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
    const target = result.rows[0];
    if (!target) return false;
    if (target.is_blocked === blocked) return true;
    await client.query(`UPDATE ${table} SET is_blocked=$1 WHERE id=$2`, [blocked, id]);
    if (blocked && kind === "user") await client.query("DELETE FROM sessions WHERE user_id=$1", [id]);
    await client.query(
      "INSERT INTO system_audit (actor_id,action,target_kind,target_id,target_label,reason) VALUES ($1,$2,$3,$4,$5,$6)",
      [actorId, blocked ? "block" : "unblock", kind, id, target.name, reason]);
    return true;
  });
}

export async function listSystemAudit(filters: {
  query: string; action: string; actorId: number | null; page: number; limit: number;
  period: ReturnType<typeof readCalendarPeriod>; days?: number; kind?: "user" | "team"; targetId?: number;
}) {
  const params: unknown[] = [];
  const param = (value: unknown) => "$" + params.push(value);
  const conditions = calendarWhere("a.created_at", filters.period, param);
  if (filters.days) conditions.push(`a.created_at >= now() - ${param(filters.days)}::int * interval '1 day'`);
  if (filters.query) {
    const search = param(likePattern(filters.query));
    conditions.push(`(a.target_label ILIKE ${search} OR u.name ILIKE ${search} OR a.reason ILIKE ${search})`);
  }
  if (filters.action) conditions.push(`a.action = ${param(filters.action)}`);
  if (filters.actorId !== null) conditions.push(`a.actor_id = ${param(filters.actorId)}`);
  if (filters.kind) conditions.push(`a.target_kind = ${param(filters.kind)} AND a.target_id = ${param(filters.targetId)}`);
  const { rows } = await db.query(
    `SELECT a.id,a.action,a.created_at AS "createdAt",a.target_kind AS "targetKind",a.target_label AS "targetLabel",a.target_id AS "targetId",
       a.reason,u.name AS "actorName",count(*) OVER()::int AS total
     FROM system_audit a LEFT JOIN users u ON u.id=a.actor_id
     WHERE ${conditions.join(" AND ") || "true"} ORDER BY a.created_at DESC,a.id DESC
     LIMIT ${param(filters.limit)} OFFSET ${param(filters.page * filters.limit)}`, params);
  return { items: rows.map(({ total: _total, ...row }) => row), total: rows[0]?.total ?? 0,
    page: filters.page, pageSize: filters.limit };
}

export async function listAuditActors() {
  return (await db.query("SELECT id,name FROM users WHERE id IN (SELECT actor_id FROM system_audit) ORDER BY name,id")).rows;
}
