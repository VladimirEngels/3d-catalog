import { db } from "../../db";
import type { PoolClient } from "pg";
import { AppError } from "../../errors";
import { modelVisibleTo, type ModelVisibility } from "./model-access";

export interface ModelRow {
  id: number;
  name: string;
  description: string | null;
  author_id: number;
  next_version_number: number;
  visibility: ModelVisibility;
  author_name: string;
  created_at: Date;
  updated_at: Date;
}

export interface VersionRow {
  id: number;
  version_number: number;
  is_current: boolean;
  uploaded_by: number | null;
  uploader: string | null;
  avatar_revision: string | null;
  format: string;
  comment: string | null;
  triangles_count: number;
  vertices_count: number;
  has_skeleton: boolean;
  size_x: number;
  size_y: number;
  size_z: number;
  preview_path: string | null;
  front_z: number;
  orientation: string | null;
  created_at: Date;
  size_bytes: string;
}

export interface FileRow {
  id: number;
  file_name: string;
  format: string;
  size_bytes: string;
  version_id: number | null;
  job_id: number | null;
  storage_path: string;
  checksum: string;
  created_at: Date;
}

export interface CardFileRow extends FileRow {
  source_version_number: number;
  source_format: string;
  conversion_comment: string | null;
  initiator_id: number | null;
  initiator: string | null;
  avatar_revision: string | null;
  similarity: string | null;
}

export interface TextureRow {
  id: number;
  file_name: string;
  width: number;
  height: number;
  size_bytes: string;
  storage_path: string;
  source_texture_id: number | null;
}

export async function findModel(teamId: number, modelId: number, userId: number, client: PoolClient | typeof db = db): Promise<ModelRow | undefined> {
  const result = await client.query<ModelRow>(
    `SELECT m.id, m.name, m.description, m.visibility, m.next_version_number, m.author_id, u.name AS author_name, m.created_at, m.updated_at
     FROM models m
     JOIN users u ON u.id = m.author_id
     WHERE m.id = $1 AND m.team_id = $2 AND ${modelVisibleTo("m", "$3")}`,
    [modelId, teamId, userId],
  );
  return result.rows[0];
}

export async function listVersions(modelId: number): Promise<VersionRow[]> {
  const result = await db.query<VersionRow>(
    `SELECT v.*, u.name AS uploader, av.revision AS avatar_revision,
       (SELECT format FROM files WHERE version_id = v.id ORDER BY id LIMIT 1) AS format,
       (SELECT COALESCE(sum(f.size_bytes), 0) FROM files f WHERE f.version_id = v.id) AS size_bytes
     FROM model_versions v LEFT JOIN users u ON u.id = v.uploaded_by
     LEFT JOIN user_avatars av ON av.user_id = u.id
     WHERE v.model_id = $1
     ORDER BY v.version_number DESC`,
    [modelId],
  );
  return result.rows;
}

export async function listTags(modelId: number, client: PoolClient | typeof db = db): Promise<{ name: string; is_auto: boolean }[]> {
  const result = await client.query<{ name: string; is_auto: boolean }>(
    `SELECT t.name, mt.is_auto
     FROM model_tags mt
     JOIN tags t ON t.id = mt.tag_id
     WHERE mt.model_id = $1
     ORDER BY mt.is_auto DESC, t.name`,
    [modelId],
  );
  return result.rows;
}

export async function listModelCollections(
  modelId: number,
  teamId: number,
  userId: number,
  client: PoolClient | typeof db = db,
): Promise<{ id: number; name: string; visibility: "shared" | "private" }[]> {
  const result = await client.query<{ id: number; name: string; visibility: "shared" | "private" }>(
    `SELECT c.id, c.name, c.visibility
     FROM collection_models cm
     JOIN collections c ON c.id = cm.collection_id
     WHERE cm.model_id = $1 AND c.team_id = $2 AND (c.visibility = 'shared' OR c.creator_id = $3)
     ORDER BY c.name`,
    [modelId, teamId, userId],
  );
  return result.rows;
}

export async function listMaterials(versionId: number): Promise<string[]> {
  const result = await db.query<{ name: string }>(
    "SELECT name FROM materials WHERE version_id = $1 ORDER BY id",
    [versionId],
  );
  return result.rows.map((row) => row.name);
}

export async function listAllVersionFiles(versionId: number): Promise<FileRow[]> {
  const result = await db.query<FileRow>(
    `SELECT f.*
     FROM files f
     LEFT JOIN conversion_jobs j ON j.id = f.job_id
     WHERE f.version_id = $1 OR j.version_id = $1
     ORDER BY f.job_id NULLS FIRST, f.id`,
    [versionId],
  );
  return result.rows;
}

export async function listCardFiles(modelId: number, currentVersionId: number): Promise<CardFileRow[]> {
  const result = await db.query<CardFileRow>(
    `SELECT f.*, v.version_number AS source_version_number,
       j.comment AS conversion_comment, u.id AS initiator_id, u.name AS initiator, av.revision AS avatar_revision,
       (SELECT similarity_percent FROM quality_checks WHERE job_id = j.id ORDER BY id DESC LIMIT 1) AS similarity,
       (SELECT original.format FROM files original WHERE original.version_id=v.id ORDER BY original.id LIMIT 1) AS source_format
     FROM files f
     LEFT JOIN conversion_jobs j ON j.id=f.job_id
     LEFT JOIN users u ON u.id = j.created_by
     LEFT JOIN user_avatars av ON av.user_id = u.id
     JOIN model_versions v ON v.id=COALESCE(f.version_id, j.version_id)
     WHERE v.model_id=$1 AND ((f.job_id IS NULL AND f.version_id=$2) OR j.status='done')
     ORDER BY f.job_id NULLS FIRST, f.id`,
    [modelId, currentVersionId],
  );
  return result.rows;
}

export async function listAllVersionTextures(versionId: number): Promise<TextureRow[]> {
  const result = await db.query<TextureRow>(
    `SELECT tx.id, tx.file_name, tx.width, tx.height, tx.size_bytes, tx.storage_path, tx.source_texture_id
     FROM textures tx
     LEFT JOIN textures source ON source.id = tx.source_texture_id
     WHERE tx.version_id = $1 OR source.version_id = $1
     ORDER BY tx.id`,
    [versionId],
  );
  return result.rows;
}

export async function findVersion(
  teamId: number,
  modelId: number,
  versionId: number,
): Promise<{ id: number; version_number: number; model_name: string; front_z: number; orientation: string | null; preview_path: string | null } | undefined> {
  const result = await db.query<{ id: number; version_number: number; model_name: string; front_z: number; orientation: string | null; preview_path: string | null }>(
    `SELECT v.id, v.version_number, v.front_z, v.orientation, v.preview_path, m.name AS model_name
     FROM model_versions v
     JOIN models m ON m.id = v.model_id
     WHERE v.id = $1 AND m.id = $2 AND m.team_id = $3`,
    [versionId, modelId, teamId],
  );
  return result.rows[0];
}

export async function updateMetadata(
  client: PoolClient,
  modelId: number,
  name: string | null,
  description: string | null,
): Promise<void> {
  await client.query("UPDATE models SET name = COALESCE($1, name), description = $2, updated_at = now() WHERE id = $3",
    [name, description, modelId]);
}

export async function replaceManualTags(
  client: PoolClient,
  teamId: number,
  modelId: number,
  tags: string[],
): Promise<void> {
  await client.query("DELETE FROM model_tags WHERE model_id = $1 AND is_auto = false", [modelId]);
  for (const name of tags) {
    const tag = await client.query<{ id: number }>(
      `INSERT INTO tags (team_id, name) VALUES ($1, $2)
       ON CONFLICT (team_id, name) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [teamId, name],
    );
    await client.query(
      `INSERT INTO model_tags (model_id, tag_id, is_auto) VALUES ($1, $2, false)
       ON CONFLICT (model_id, tag_id) DO NOTHING`,
      [modelId, tag.rows[0].id],
    );
  }
}

export async function replaceModelCollections(
  client: PoolClient, teamId: number, modelId: number, userId: number, ids: number[], visibility: ModelVisibility,
): Promise<void> {
  const visible = await client.query<{ id: number }>(
    `SELECT c.id FROM collections c WHERE c.team_id = $1 AND (($5 = 'shared' AND c.visibility = 'shared') OR c.creator_id = $2 AND c.visibility = 'private')
     AND (c.id = ANY($3) OR EXISTS (SELECT 1 FROM collection_models cm WHERE cm.collection_id = c.id AND cm.model_id = $4))
     ORDER BY c.id FOR UPDATE`,
    [teamId, userId, ids, modelId, visibility],
  );
  const allowed = visible.rows.map(({ id }) => id);
  if (ids.some((id) => !allowed.includes(id))) throw new AppError(404, "Коллекция не найдена");
  await client.query("DELETE FROM collection_models WHERE model_id = $1 AND collection_id = ANY($2) AND NOT (collection_id = ANY($3))",
    [modelId, allowed, ids]);
  await client.query(`INSERT INTO collection_models (model_id, collection_id) SELECT $1, unnest($2::int[])
    ON CONFLICT (collection_id, model_id) DO NOTHING`, [modelId, ids]);
}

export async function listModelStoragePaths(
  modelId: number,
  client: PoolClient | typeof db = db,
): Promise<string[]> {
  const result = await client.query<{ storage_path: string }>(
    `SELECT f.storage_path
     FROM files f
     LEFT JOIN conversion_jobs j ON j.id = f.job_id
     JOIN model_versions v ON v.id = COALESCE(f.version_id, j.version_id)
     WHERE v.model_id = $1`,
    [modelId],
  );
  return result.rows.map((row) => row.storage_path);
}

export async function deleteModel(
  modelId: number,
  client: PoolClient | typeof db = db,
): Promise<void> {
  await client.query("DELETE FROM models WHERE id = $1", [modelId]);
}

export async function logModelAction(
  userId: number,
  teamId: number,
  modelId: number,
  action: "create" | "update" | "delete" | "download" | "convert",
  details: string,
  client: PoolClient | typeof db = db,
  versionNumber: number | null = null,
): Promise<void> {
  await client.query(
    `INSERT INTO action_log (user_id, team_id, action, details, model_id, model_name, version_number, private_model_owner_id)
     SELECT $1, $2, $3, $4, m.id, m.name, $6, CASE WHEN m.visibility = 'private' THEN m.author_id END
     FROM models m WHERE m.id = $5 AND m.team_id = $2`,
    [userId, teamId, action, details, modelId, versionNumber],
  );
}
