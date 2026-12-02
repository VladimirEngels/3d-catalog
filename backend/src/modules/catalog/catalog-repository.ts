import { db } from "../../db";
import type { PoolClient } from "pg";
import { calendarWhere, type readCalendarPeriod } from "../../calendar-period";

import { modelVisibleTo, type ModelVisibility } from "./model-access";

export interface CatalogFilters {
  visibility: ModelVisibility | null;
  query: string;
  formats: string[];
  sourceOnly: boolean;
  hasSkeleton: boolean | null;
  hasTextures: boolean | null;
  minTriangles: number | null;
  maxTriangles: number | null;
  quality: "good" | "review" | "scored" | "unscored" | null;
  minQuality: number | null;
  maxQuality: number | null;
  tags: string[];
  anyTag: boolean;
  period: ReturnType<typeof readCalendarPeriod>;
  authorId: number | null;
  collectionId: number | null;
  days: number | null;
  sort: "new" | "name" | "size" | "quality" | "triangles";
  limit: number;
  offset: number;
}

export interface CatalogRow {
  visibility: ModelVisibility;
  id: number;
  name: string;
  author_name: string;
  created_at: Date;
  format: string;
  triangles_count: number;
  has_preview: boolean;
  has_skeleton: boolean;
  has_textures: boolean;
  size_bytes: string;
  quality: string | null;
  tags: string[];
  total: string;
}

const CURRENT_VERSION = `
  JOIN LATERAL (
    SELECT * FROM model_versions WHERE model_id = m.id ORDER BY is_current DESC, version_number DESC LIMIT 1
  ) v ON true`;

const QUALITY = `
  (SELECT q.similarity_percent
   FROM conversion_jobs j
   JOIN quality_checks q ON q.job_id = j.id
   WHERE j.version_id = v.id
     AND EXISTS (
       SELECT 1 FROM files f
       WHERE f.job_id = j.id
         AND f.storage_path LIKE '%/converted-' || j.id || '-%/model.%'
     )
   ORDER BY q.created_at DESC, q.id DESC
   LIMIT 1)`;

const SIZE = `(SELECT COALESCE(sum(f.size_bytes), 0) FROM files f WHERE f.version_id = v.id)`;

const SORTS: Record<CatalogFilters["sort"], string> = {
  new: "m.created_at DESC, m.id DESC",
  name: "m.name, m.id",
  size: `${SIZE} DESC, m.id DESC`,
  quality: `${QUALITY} DESC NULLS LAST, m.id DESC`,
  triangles: "v.triangles_count DESC, m.id DESC",
};

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}

export async function listModels(teamId: number, filters: CatalogFilters, userId: number): Promise<CatalogRow[]> {
  const params: unknown[] = [teamId, userId];
  const conditions = ["m.team_id = $1", modelVisibleTo("m", "$2")];
  if (filters.visibility) conditions.push(`m.visibility = ${param(filters.visibility)}`);

  function param(value: unknown): string {
    params.push(value);
    return `$${params.length}`;
  }

  if (filters.query !== "") {
    const search = param(`%${escapeLike(filters.query)}%`);
    conditions.push(
      `(m.name ILIKE ${search} OR m.description ILIKE ${search} OR EXISTS (
         SELECT 1 FROM model_tags mt JOIN tags t ON t.id = mt.tag_id
         WHERE mt.model_id = m.id AND t.name ILIKE ${search}))`,
    );
  }
  if (filters.formats.length > 0) {
    const formats = param(filters.formats);
    const technical = filters.hasSkeleton !== null || filters.hasTextures !== null ||
      filters.minTriangles !== null || filters.maxTriangles !== null || filters.quality !== null ||
      filters.minQuality !== null || filters.maxQuality !== null;
    const matchingVersion = technical ? " AND mv.id = v.id" : "";
    conditions.push(
      `EXISTS (
        SELECT 1 FROM model_versions mv JOIN files f ON f.version_id = mv.id
        WHERE mv.model_id = m.id AND f.format = ANY(${formats})${matchingVersion}
        ${filters.sourceOnly ? "" : `UNION ALL
          SELECT 1 FROM model_versions mv JOIN conversion_jobs j ON j.version_id = mv.id
          JOIN files f ON f.job_id = j.id
          WHERE mv.model_id = m.id AND j.status = 'done' AND f.format = ANY(${formats})${matchingVersion}`})`,
    );
  }
  if (filters.hasSkeleton !== null) {
    conditions.push(`v.has_skeleton = ${param(filters.hasSkeleton)}`);
  }
  if (filters.hasTextures !== null) {
    conditions.push(`${filters.hasTextures ? "" : "NOT "}EXISTS (SELECT 1 FROM textures t WHERE t.version_id = v.id)`);
  }
  if (filters.minTriangles !== null) {
    conditions.push(`v.triangles_count >= ${param(filters.minTriangles)}`);
  }
  if (filters.maxTriangles !== null) {
    conditions.push(`v.triangles_count <= ${param(filters.maxTriangles)}`);
  }
  if (filters.quality === "good") {
    conditions.push(`${QUALITY} >= 80`);
  } else if (filters.quality === "review") {
    conditions.push(`${QUALITY} < 80`);
  } else if (filters.quality === "scored") {
    conditions.push(`${QUALITY} IS NOT NULL`);
  } else if (filters.quality === "unscored") {
    conditions.push(`${QUALITY} IS NULL`);
  }
  if (filters.quality !== "unscored") {
    if (filters.minQuality !== null) conditions.push(`${QUALITY} >= ${param(filters.minQuality)}`);
    if (filters.maxQuality !== null) conditions.push(`${QUALITY} <= ${param(filters.maxQuality)}`);
  }
  if (filters.tags.length) {
    const count = filters.anyTag ? 1 : filters.tags.length;
    conditions.push(`(SELECT count(*) FROM model_tags mt JOIN tags t ON t.id = mt.tag_id
      WHERE mt.model_id = m.id AND t.team_id = m.team_id AND t.name = ANY(${param(filters.tags)})) >= ${param(count)}`);
  }
  conditions.push(...calendarWhere("m.created_at", filters.period, param));
  if (filters.authorId !== null) {
    conditions.push(`m.author_id = ${param(filters.authorId)}`);
  }
  if (filters.collectionId !== null) {
    conditions.push(
      `EXISTS (SELECT 1 FROM collection_models cm JOIN collections c ON c.id = cm.collection_id
        WHERE cm.model_id = m.id AND c.team_id = m.team_id AND c.id = ${param(filters.collectionId)}
          AND (c.visibility = 'shared' OR c.creator_id = ${param(userId)}))`,
    );
  }
  if (filters.days !== null) {
    conditions.push(`m.created_at >= now() - ${param(filters.days)} * interval '1 day'`);
  }

  const result = await db.query<CatalogRow>(
    `SELECT m.id, m.name, m.visibility, u.name AS author_name, m.created_at, v.triangles_count,
            v.preview_path IS NOT NULL AS has_preview, v.has_skeleton,
            EXISTS (SELECT 1 FROM textures t WHERE t.version_id = v.id) AS has_textures,
            (SELECT f.format FROM files f WHERE f.version_id = v.id ORDER BY f.id LIMIT 1) AS format,
            ${SIZE} AS size_bytes,
            ${QUALITY} AS quality,
            ARRAY(
              SELECT t.name FROM model_tags mt JOIN tags t ON t.id = mt.tag_id
              WHERE mt.model_id = m.id ORDER BY t.name
            ) AS tags,
            count(*) OVER () AS total
     FROM models m
     JOIN users u ON u.id = m.author_id
     ${CURRENT_VERSION}
     WHERE ${conditions.join(" AND ")}
     ORDER BY ${SORTS[filters.sort]}
     LIMIT ${param(filters.limit)} OFFSET ${param(filters.offset)}`,
    params,
  );
  return result.rows;
}

export async function getFacets(teamId: number, userId: number, visibility: ModelVisibility | null) {
  const scope = `m.team_id = $1 AND ${modelVisibleTo("m", "$2")} AND ($3::text IS NULL OR m.visibility = $3)`;
  const args = [teamId, userId, visibility];
  const totals = await db.query<{ total: string; with_skeleton: string; with_textures: string }>(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE v.has_skeleton) AS with_skeleton,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM textures t WHERE t.version_id = v.id)) AS with_textures
     FROM models m ${CURRENT_VERSION}
     WHERE ${scope}`,
    args,
  );
  const formats = await db.query<{ format: string; count: string }>(
    `SELECT format, count(DISTINCT model_id) AS count
     FROM (
       SELECT f.format, m.id AS model_id
       FROM models m ${CURRENT_VERSION}
       JOIN files f ON f.version_id = v.id
       WHERE ${scope}
       UNION ALL
       SELECT f.format, m.id AS model_id
       FROM models m ${CURRENT_VERSION}
       JOIN conversion_jobs j ON j.version_id = v.id
       JOIN files f ON f.job_id = j.id
       WHERE ${scope}
     ) model_files
     GROUP BY format`,
    args,
  );
  const authors = await db.query<{ id: number; name: string }>(
    `SELECT u.id, u.name FROM users u
     WHERE EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = $1 AND tm.user_id = u.id)
        OR EXISTS (SELECT 1 FROM models m WHERE ${scope} AND m.author_id = u.id)
     ORDER BY u.name, u.id`,
    args,
  );
  const tags = await db.query<{ name: string }>(
    `SELECT t.name FROM tags t WHERE t.team_id = $1 AND EXISTS (
      SELECT 1 FROM model_tags mt JOIN models m ON m.id = mt.model_id
      WHERE mt.tag_id = t.id AND ${scope}) ORDER BY t.name`, args,
  );
  return { totals: totals.rows[0], formats: formats.rows, authors: authors.rows, tags: tags.rows.map(({ name }) => name) };
}

export interface StoredFileRow {
  id: number;
  file_name: string;
  format: string;
  storage_path: string;
}

export interface StoredTextureRow {
  id: number;
  file_name: string;
  storage_path: string;
}

export async function findCurrentVersion(
  teamId: number,
  modelId: number,
): Promise<{ id: number; preview_path: string | null; front_z: number; orientation: string | null } | undefined> {
  const result = await db.query<{ id: number; preview_path: string | null; front_z: number; orientation: string | null }>(
    `SELECT v.id, v.preview_path, v.front_z, v.orientation
     FROM models m ${CURRENT_VERSION}
     WHERE m.id = $1 AND m.team_id = $2`,
    [modelId, teamId],
  );
  return result.rows[0];
}

export async function listVersionFiles(versionId: number): Promise<StoredFileRow[]> {
  const result = await db.query<StoredFileRow>(
    "SELECT id, file_name, format, storage_path FROM files WHERE version_id = $1 ORDER BY id",
    [versionId],
  );
  return result.rows;
}

export async function listVersionTextures(versionId: number): Promise<StoredTextureRow[]> {
  const result = await db.query<StoredTextureRow>(
    "SELECT id, file_name, storage_path FROM textures WHERE version_id = $1 ORDER BY id",
    [versionId],
  );
  return result.rows;
}

export async function findTeamFile(
  teamId: number,
  modelId: number,
  fileId: number,
): Promise<string | undefined> {
  const result = await db.query<{ storage_path: string }>(
    `SELECT f.storage_path
     FROM files f
     LEFT JOIN conversion_jobs j ON j.id = f.job_id
     JOIN model_versions v ON v.id = COALESCE(f.version_id, j.version_id)
     JOIN models m ON m.id = v.model_id
     WHERE f.id = $1 AND m.id = $2 AND m.team_id = $3`,
    [fileId, modelId, teamId],
  );
  return result.rows[0]?.storage_path;
}

export async function findTeamTexture(
  teamId: number,
  modelId: number,
  textureId: number,
): Promise<string | undefined> {
  const result = await db.query<{ storage_path: string }>(
    `SELECT tx.storage_path
     FROM textures tx
     LEFT JOIN textures source ON source.id = tx.source_texture_id
     JOIN model_versions v ON v.id = COALESCE(tx.version_id, source.version_id)
     JOIN models m ON m.id = v.model_id
     WHERE tx.id = $1 AND m.id = $2 AND m.team_id = $3`,
    [textureId, modelId, teamId],
  );
  return result.rows[0]?.storage_path;
}

export async function listTeamStoragePaths(
  teamId: number,
  client: PoolClient | typeof db = db,
): Promise<string[]> {
  const result = await client.query<{ path: string }>(
    `SELECT f.storage_path AS path
     FROM files f
     LEFT JOIN conversion_jobs j ON j.id = f.job_id
     JOIN model_versions v ON v.id = COALESCE(f.version_id, j.version_id)
     JOIN models m ON m.id = v.model_id
     WHERE m.team_id = $1`,
    [teamId],
  );
  return result.rows.map((row) => row.path);
}
