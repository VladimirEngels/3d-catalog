import { modelVisibleTo } from "../catalog/model-access";
import { calendarWhere, type readCalendarPeriod } from "../../calendar-period";
import { db } from "../../db";
import { ERROR_CATEGORIES, ERROR_CODE, JOB_STATUSES, QUALITY_THRESHOLD } from "../conversion/history-filters";

type Period = ReturnType<typeof readCalendarPeriod>;
type Status = typeof JOB_STATUSES[number];
type Counts = Record<Status, number>;
type Day = { day: string; count: number; status: Counts };
const blank = (): Counts => ({ queued: 0, running: 0, done: 0, failed: 0 });
const date = (value: string) => new Date(value + "T00:00:00Z");
const iso = (day: Date) => day.toISOString().slice(0, 10);
const delta = (from: string, to: string) => (date(to).getTime() - date(from).getTime()) / 86_400_000 + 1;

function withParams(teamId: number, viewerId: number) {
  const params: unknown[] = [teamId, viewerId];
  return { params, param: (value: unknown) => "$" + params.push(value) };
}

function activity(days: Day[], from: string, to: string) {
  const dayCount = Math.max(0, delta(from, to));
  if (!dayCount || !days.length) return { buckets: [], dayCount, activeDays: 0, peak: 0 };
  const unit = dayCount <= 35 ? "day" : dayCount <= 126 ? "week" : "month";
  const startMonth = date(from), endMonth = date(to);
  const months = (endMonth.getUTCFullYear() - startMonth.getUTCFullYear()) * 12 + endMonth.getUTCMonth() - startMonth.getUTCMonth() + 1;
  const monthStep = Math.max(1, Math.ceil(months / 32));
  const buckets = [];
  let cursor = 0;
  for (let first = from; first <= to;) {
    const end = date(first);
    if (unit === "month") end.setUTCMonth(end.getUTCMonth() + monthStep, 0);
    else end.setUTCDate(end.getUTCDate() + (unit === "day" ? 0 : (7 - (end.getUTCDay() || 7))));
    const last = end > date(to) ? to : iso(end);
    const count = blank();
    while (cursor < days.length && days[cursor].day <= last) {
      for (const status of JOB_STATUSES) count[status] += days[cursor].status[status] ?? 0;
      cursor++;
    }
    buckets.push({ from: first, to: last, status: count, count: Object.values(count).reduce((sum, n) => sum + n, 0) });
    if (last === to) break;
    end.setUTCDate(end.getUTCDate() + 1);
    first = iso(end);
  }
  return { buckets, dayCount, activeDays: days.length, peak: days.reduce((max, { count }) => Math.max(max, count), 0) };
}

export async function conversionAnalytics(teamId: number, viewerId: number, period: Period) {
  const { params, param } = withParams(teamId, viewerId);
  const zone = param(period.tz);
  const filter = ["m.team_id = $1", modelVisibleTo("m", "$2"), ...calendarWhere("j.created_at", period, param)].join(" AND ");
  const result = await db.query<{
    today: string; days: Day[]; status: Counts; formats: { format: string; count: number }[];
    errors: { code: keyof typeof ERROR_CATEGORIES; count: number }[];
    quality: { average: number | null; scored: number; unscored: number; low: number; good: number };
  }>(`
    WITH jobs AS MATERIALIZED (
      SELECT j.status, j.target_format, CASE WHEN j.status='failed' THEN ${ERROR_CODE} END AS error_code,
        (j.created_at AT TIME ZONE ${zone}::text)::date AS day, q.similarity_percent AS score
      FROM conversion_jobs j JOIN model_versions v ON v.id = j.version_id JOIN models m ON m.id = v.model_id
      LEFT JOIN quality_checks q ON q.job_id = j.id
      WHERE ${filter}
    ), by_day_status AS (
      SELECT day, status, count(*)::int AS count FROM jobs GROUP BY day,status
    ), by_day AS (
      SELECT day, sum(count)::int AS count, jsonb_object_agg(status,count) AS status
      FROM by_day_status GROUP BY day
    ), by_format AS (
      SELECT target_format AS format,count(*)::int AS count FROM jobs GROUP BY target_format
    ), by_error AS (
      SELECT error_code AS code,count(*)::int AS count FROM jobs WHERE status='failed' GROUP BY error_code
    )
    SELECT to_char((now() AT TIME ZONE ${zone}::text)::date,'YYYY-MM-DD') AS today,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('day',to_char(day,'YYYY-MM-DD'),'count',count,'status',status) ORDER BY day) FROM by_day),'[]') AS days,
      COALESCE((SELECT jsonb_object_agg(status,count) FROM (SELECT status,count(*)::int AS count FROM jobs GROUP BY status) s),'{}') AS status,
      COALESCE((SELECT jsonb_agg(by_format ORDER BY count DESC, format) FROM by_format),'[]') AS formats,
      COALESCE((SELECT jsonb_agg(by_error ORDER BY count DESC, code) FROM by_error),'[]') AS errors,
      (SELECT jsonb_build_object('average',round(avg(score),2),'scored',count(score),'unscored',count(*) FILTER(WHERE score IS NULL),
        'low',count(*) FILTER(WHERE score < ${QUALITY_THRESHOLD}),'good',count(*) FILTER(WHERE score >= ${QUALITY_THRESHOLD}))
        FROM jobs WHERE status='done') AS quality
  `, params);
  const { today, days, status, formats, errors, quality } = result.rows[0];
  const from = period.from ?? days[0]?.day ?? period.to ?? today;
  const lastActivity = days.at(-1)?.day ?? today;
  const to = period.to ?? (today > lastActivity ? today : lastActivity);
  return {
    ...activity(days, from, to), status: { ...blank(), ...status }, formats,
    errors: errors.map((row) => ({ ...row, reason: ERROR_CATEGORIES[row.code] })),
    quality: { ...quality, threshold: QUALITY_THRESHOLD },
  };
}

export async function workspaceAnalytics(teamId: number, viewerId: number, period: Period) {
  const { params, param } = withParams(teamId, viewerId);
  const modelsDate = calendarWhere("m.created_at", period, param).join(" AND ") || "true";
  const jobsDate = calendarWhere("j.created_at", period, param).join(" AND ") || "true";
  const memberDate = calendarWhere("tm.joined_at", period, param).join(" AND ") || "true";
  const result = await db.query(`
    WITH catalog AS MATERIALIZED (
      SELECT m.id, m.author_id, (${modelsDate}) AS in_period FROM models m
      WHERE m.team_id=$1 AND ${modelVisibleTo("m", "$2")} AND EXISTS (SELECT 1 FROM model_versions v WHERE v.model_id=m.id)
    ), job_activity AS (
      SELECT j.created_by AS user_id,count(*)::int AS jobs
      FROM conversion_jobs j JOIN model_versions v ON v.id=j.version_id JOIN catalog c ON c.id=v.model_id
      WHERE ${jobsDate} GROUP BY j.created_by
    ), model_activity AS (
      SELECT author_id AS user_id,count(*)::int AS models FROM catalog WHERE in_period GROUP BY author_id
    ), team_activity AS (
      SELECT u.id,u.name,av.revision AS "avatarRevision",COALESCE(ma.models,0) AS models,COALESCE(ja.jobs,0) AS jobs
      FROM model_activity ma FULL JOIN job_activity ja USING(user_id)
      JOIN users u ON u.id=COALESCE(ma.user_id,ja.user_id)
      LEFT JOIN user_avatars av ON av.user_id=u.id
    ), model_files AS (
      SELECT CASE WHEN f.job_id IS NULL THEN 'source' ELSE 'result' END AS kind,f.size_bytes AS bytes
      FROM files f
      LEFT JOIN conversion_jobs j ON j.id=f.job_id
      JOIN model_versions v ON v.id=COALESCE(f.version_id,j.version_id) JOIN catalog c ON c.id=v.model_id
    ), model_textures AS (
      SELECT DISTINCT t.storage_path, t.size_bytes AS bytes
      FROM textures t LEFT JOIN textures source ON source.id=t.source_texture_id
      JOIN model_versions v ON v.id=COALESCE(t.version_id,source.version_id) JOIN catalog c ON c.id=v.model_id
    )
    SELECT (SELECT count(*)::int FROM catalog) AS models,
      (SELECT count(*)::int FROM catalog WHERE in_period) AS "newModels",
      (SELECT count(*)::int FROM team_members tm WHERE tm.team_id=$1) AS members,
      (SELECT count(*)::int FROM team_members tm WHERE tm.team_id=$1 AND ${memberDate}) AS "newMembers",
      COALESCE((SELECT jsonb_agg(team_activity ORDER BY name,id) FROM team_activity),'[]') AS activity,
      jsonb_build_object('source',COALESCE((SELECT sum(bytes) FROM model_files WHERE kind='source'),0),
        'result',COALESCE((SELECT sum(bytes) FROM model_files WHERE kind='result'),0),
        'textures',COALESCE((SELECT sum(bytes) FROM model_textures),0)) AS storage
  `, params);
  return result.rows[0];
}

export async function analyticsResources(teamId: number, viewerId: number, byTriangles: boolean) {
  const result = await db.query(`
    SELECT m.id,m.name,u.name AS "authorName",v.triangles_count AS triangles,
      v.preview_path IS NOT NULL AS "hasPreview", f.format, f.bytes AS "sizeBytes"
    FROM models m JOIN users u ON u.id=m.author_id
    JOIN LATERAL (SELECT * FROM model_versions WHERE model_id=m.id ORDER BY is_current DESC, version_number DESC LIMIT 1) v ON true
    JOIN LATERAL (
      SELECT (array_agg(format ORDER BY id))[1] AS format,COALESCE(sum(size_bytes),0)::text AS bytes
      FROM files WHERE version_id=v.id
    ) f ON true
    WHERE m.team_id=$1 AND ${modelVisibleTo("m", "$2")}
    ORDER BY ${byTriangles ? "v.triangles_count" : "f.bytes::bigint"} DESC, m.id DESC
    LIMIT 8`, [teamId, viewerId]);
  return result.rows.map((row) => ({ ...row, sizeBytes: Number(row.sizeBytes) }));
}
