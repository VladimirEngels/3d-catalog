import { readStructuralReport } from "../quality/report";
import { Router, type Response } from "express";
import { access } from "node:fs/promises";
import type { Readable } from "node:stream";
import { posix } from "node:path";
import yazl from "yazl";
import { AppError } from "../../errors";
import { db, transaction } from "../../db";
import { addTag, removeAutoTags, touchModel } from "../upload/repository";
import { getAutoTags } from "../upload/service";
import { lockTeam } from "../accounts/team-repository";
import { log } from "../../logger";
import { requireAuth } from "../../middleware/auth";
import { checkTeamRole, requireTeamRole } from "../../middleware/team-access";
import { absolutePath, removeFolder, removeFoldersOfFiles, verifyStoredFile } from "../../storage";
import { readId, readText } from "../../validation";
import { readModelVisibility, requireModelAccess } from "./model-access";
import * as repository from "./model-repository";
import type { CardFileRow, FileRow, ModelRow, TextureRow } from "./model-repository";

export const modelRouter = Router();

const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 50;

async function requireModel(res: Response, modelIdValue: unknown): Promise<ModelRow> {
  const model = await repository.findModel(res.locals.team.id, readId(modelIdValue), res.locals.user.id);
  if (!model) {
    throw new AppError(404, "Модель не найдена");
  }
  return model;
}

function canEdit(res: Response, model: ModelRow): boolean {
  const role = res.locals.team.role;
  return role === "owner" || (role === "member" && model.author_id === res.locals.user.id);
}

function canRemoveVersion(role: string, model: ModelRow, userId: number, uploaderId: number | null): boolean {
  if (role !== "member" && role !== "owner") return false;
  if (model.author_id === userId) return true;
  return model.visibility === "shared" && (role === "owner" || uploaderId === userId);
}

function fileForClient(file: CardFileRow) {
  return {
    id: file.id,
    name: file.file_name,
    format: file.format,
    sizeBytes: Number(file.size_bytes),
    converted: file.job_id !== null,
    jobId: file.job_id,
    sourceVersionNumber: file.source_version_number,
    sourceFormat: file.source_format,
    comment: file.conversion_comment,
    initiator: file.initiator_id ? { id: file.initiator_id, name: file.initiator, avatarRevision: file.avatar_revision } : null,
    similarity: file.similarity === null ? null : Number(file.similarity),
    createdAt: file.created_at,
  };
}

function texturesForClient(textures: TextureRow[]) {
  return textures
    .filter((texture) => texture.source_texture_id === null)
    .map((texture) => ({
      id: texture.id,
      name: texture.file_name,
      width: texture.width,
      height: texture.height,
      sizeBytes: Number(texture.size_bytes),
    }));
}

modelRouter.get(
  "/teams/:teamId/models/:modelId",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const model = await requireModel(res, req.params.modelId);
    const versions = await repository.listVersions(model.id);
    const current = versions.find((version) => version.is_current) ?? versions[0];
    const selected = req.query.version === undefined ? current
      : versions.find((version) => version.id === readId(req.query.version));
    if (!selected) throw new AppError(404, "Версия не найдена");

    res.set("Cache-Control", "private, no-store");
    const [tags, collections, materials, files, textures] = await Promise.all([
      repository.listTags(model.id),
      repository.listModelCollections(model.id, res.locals.team.id, res.locals.user.id),
      repository.listMaterials(selected.id),
      repository.listCardFiles(model.id, selected.id),
      repository.listAllVersionTextures(selected.id),
    ]);
    await requireModelAccess(res, model.id);

    res.json({
      id: model.id,
      name: model.name,
      description: model.description,
      authorName: model.author_name,
      createdAt: model.created_at,
      updatedAt: model.updated_at,
      visibility: model.visibility,
      canChangeVisibility: canEdit(res, model) && model.author_id === res.locals.user.id,
      canEdit: canEdit(res, model),
      canDelete: res.locals.team.role === "owner",
      tags: tags.map((tag) => ({ name: tag.name, isAuto: tag.is_auto })),
      collections,
      catalogSize: [current.size_x, current.size_y, current.size_z],
      currentVersionId: current.id,
      currentVersionNumber: current.version_number,
      nextVersionNumber: model.next_version_number,
      current: {
        versionId: selected.id,
        versionNumber: selected.version_number,
        format: selected.format,
        triangles: selected.triangles_count,
        vertices: selected.vertices_count,
        hasSkeleton: selected.has_skeleton,
        size: [selected.size_x, selected.size_y, selected.size_z],
        sizeBytes: Number(selected.size_bytes),
        hasPreview: selected.preview_path !== null,
        materials,
      },
      files: files.map(fileForClient),
      textures: texturesForClient(textures),
      versions: versions.map((version) => ({
        id: version.id,
        number: version.version_number,
        canRemove: version.version_number > 1 && canRemoveVersion(res.locals.team.role, model, res.locals.user.id, version.uploaded_by),
        frontZ: version.front_z,
        orientation: version.orientation,
        comment: version.comment,
        uploader: version.uploader && version.uploaded_by ? { id: version.uploaded_by, name: version.uploader, avatarRevision: version.avatar_revision } : null,
        format: version.format,
        triangles: version.triangles_count,
        sizeBytes: Number(version.size_bytes),
        createdAt: version.created_at,
      })),
    });
  },
);

modelRouter.patch(
  "/teams/:teamId/models/:modelId/versions/:versionId",
  requireAuth,
  requireTeamRole("member"),
  async (req, res) => {
    const { team, user } = res.locals;
    const modelId = readId(req.params.modelId);
    const versionId = readId(req.params.versionId);
    const restore = req.body?.makeCurrent === true;
    const comment = readText(restore ? req.body?.reason : req.body?.comment).trim();
    if (comment.length > 500 || (!restore && !comment)) {
      throw new AppError(400, "Введите комментарий длиной до 500 символов");
    }
    await transaction(async (client) => {
      await lockTeam(client, team.id);
      const role = await checkTeamRole(team.id, user.id, "member", client);
      const model = await repository.findModel(team.id, modelId, user.id, client);
      if (!model) throw new AppError(404, "Модель не найдена");
      if (role !== "owner" && model.author_id !== user.id) throw new AppError(403, "Недостаточно прав");
      const { rows: [version] } = await client.query<{ version_number: number; has_skeleton: boolean; triangles_count: number; comment: string | null }>(
        "SELECT version_number, has_skeleton, triangles_count, comment FROM model_versions WHERE id = $1 AND model_id = $2",
        [versionId, modelId],
      );
      if (!version) throw new AppError(404, "Версия не найдена");
      if (restore) {
        await client.query("UPDATE model_versions SET is_current = false WHERE model_id = $1 AND is_current", [modelId]);
        await client.query("UPDATE model_versions SET is_current = true WHERE id = $1", [versionId]);
        await removeAutoTags(client, modelId);
        for (const tag of getAutoTags({ hasSkeleton: version.has_skeleton, triangles: version.triangles_count })) {
          await addTag(client, team.id, modelId, tag, true);
        }
      } else {
        await client.query("UPDATE model_versions SET comment = $1 WHERE id = $2", [comment, versionId]);
      }
      await touchModel(client, modelId);
      await repository.logModelAction(user.id, team.id, modelId, "update",
        restore ? `Назначена текущей${comment ? `. Причина: ${comment}` : ""}`
          : `Изменён комментарий: «${version.comment ?? ""}» → «${comment}»`, client, version.version_number);
    });
    res.status(204).end();
  },
);

modelRouter.get(
  "/teams/:teamId/models/:modelId/versions/:versionId/deletion",
  requireAuth,
  requireTeamRole("member"),
  async (req, res) => {
    const model = await requireModel(res, req.params.modelId);
    const version = (await repository.listVersions(model.id)).find(item => item.id === readId(req.params.versionId));
    if (!version) throw new AppError(404, "Версия не найдена");
    const { user, team } = res.locals;
    if (!canRemoveVersion(team.role, model, user.id, version.uploaded_by)) throw new AppError(403, "Недостаточно прав");
    if (version.version_number === 1 || version.is_current) throw new AppError(409, "Эту версию нельзя удалить");
    const { rows } = await db.query<{ status: string; created_by: number; storage_path: string | null }>(
      `SELECT j.status, j.created_by, (SELECT storage_path FROM files WHERE job_id = j.id ORDER BY id LIMIT 1) AS storage_path
       FROM conversion_jobs j WHERE j.version_id = $1`, [version.id],
    );
    if (rows.some(job => job.status === "queued" || job.status === "running")) {
      throw new AppError(409, "Дождитесь завершения конвертаций этой версии");
    }
    if (rows.some(job => job.created_by !== user.id) && team.role !== "owner" && model.author_id !== user.id) {
      throw new AppError(403, "Нет прав на удаление связанных конвертаций");
    }
    const reports = await Promise.all(rows.map(job => job.storage_path ? readStructuralReport(job.storage_path) : null));
    await requireModelAccess(res, model.id);
    res.set("Cache-Control", "private, no-store");
    res.json({ conversionCount: rows.length, reportCount: reports.filter(Boolean).length });
  },
);

modelRouter.delete(
  "/teams/:teamId/models/:modelId/versions/:versionId",
  requireAuth,
  requireTeamRole("member"),
  async (req, res) => {
    const { team, user } = res.locals;
    const modelId = readId(req.params.modelId);
    const versionId = readId(req.params.versionId);
    const reason = readText(req.body?.reason).trim();
    if (reason.length > 500) throw new AppError(400, "Причина должна быть не длиннее 500 символов");
    const paths = await transaction(async (client) => {
      await lockTeam(client, team.id);
      const role = await checkTeamRole(team.id, user.id, "member", client);
      const model = await repository.findModel(team.id, modelId, user.id, client);
      if (!model) throw new AppError(404, "Модель не найдена");
      const { rows } = await client.query<{ id: number; version_number: number; is_current: boolean; uploaded_by: number | null }>(
        "SELECT id, version_number, is_current, uploaded_by FROM model_versions WHERE model_id = $1 ORDER BY is_current DESC, version_number DESC",
        [modelId],
      );
      const version = rows.find((item) => item.id === versionId);
      if (!version) throw new AppError(404, "Версия не найдена");
      if (!canRemoveVersion(role, model, user.id, version.uploaded_by)) throw new AppError(403, "Недостаточно прав");
      if (version.version_number === 1) throw new AppError(409, "Версию v1 нельзя удалить отдельно от модели");
      if (rows[0].id === versionId) throw new AppError(409, "Сначала назначьте другую версию текущей");
      const { rows: jobs } = await client.query<{ status: string; created_by: number }>(
        "SELECT status, created_by FROM conversion_jobs WHERE version_id = $1 FOR UPDATE", [versionId],
      );
      if (jobs.some(({ status }) => status === "queued" || status === "running")) {
        throw new AppError(409, "Дождитесь завершения конвертаций этой версии");
      }
      if (jobs.some(job => job.created_by !== user.id) && role !== "owner" && model.author_id !== user.id) {
        throw new AppError(403, "Нет прав на удаление связанных конвертаций");
      }
      if (req.body?.confirm !== true || req.body?.conversionCount !== jobs.length) {
        throw new AppError(409, "Проверьте связанные конвертации и подтвердите удаление снова");
      }
      const { rows: files } = await client.query<{ storage_path: string }>(
        "SELECT storage_path FROM files WHERE version_id = $1", [versionId],
      );
      await client.query("DELETE FROM model_versions WHERE id = $1", [versionId]);
      await touchModel(client, modelId);
      await repository.logModelAction(user.id, team.id, modelId, "update",
        `Удалена версия${reason ? `. Причина: ${reason}` : ""}`, client, version.version_number);
      return files.map(({ storage_path }) => storage_path);
    });
    const folders = new Set(paths.map((path) => path.split("/").slice(0, 2).join("/")));
    for (const folder of folders) {
      if (!/^models\/[a-f0-9-]{36}$/.test(folder)) continue;
      await removeFolder(folder).catch(() => log("WARN", `Не удалось очистить папку версии ${versionId}`));
    }
    res.status(204).end();
  },
);

modelRouter.delete(
  "/teams/:teamId/models/:modelId/results/:jobId",
  requireAuth,
  requireTeamRole("member"),
  async (req, res) => {
    const { team, user } = res.locals;
    const modelId = readId(req.params.modelId);
    const jobId = readId(req.params.jobId);
    const paths = await transaction(async (client) => {
      await lockTeam(client, team.id);
      const role = await checkTeamRole(team.id, user.id, "member", client);
      const model = await repository.findModel(team.id, modelId, user.id, client);
      if (!model) throw new AppError(404, "Модель не найдена");
      if (role !== "owner" && model.author_id !== user.id) throw new AppError(403, "Недостаточно прав");
      const result = await client.query<{ storage_path: string; version_number: number }>(
        `SELECT f.storage_path, v.version_number FROM files f JOIN conversion_jobs j ON j.id = f.job_id
         JOIN model_versions v ON v.id = j.version_id
         WHERE j.id = $1 AND v.model_id = $2 AND j.status = 'done' FOR UPDATE OF j`,
        [jobId, modelId],
      );
      if (!result.rowCount) throw new AppError(404, "Результат не найден");
      await client.query("DELETE FROM conversion_jobs WHERE id = $1", [jobId]);
      await repository.logModelAction(user.id, team.id, model.id, "update", `Удалён результат конвертации №${jobId}`, client, result.rows[0].version_number);
      return result.rows.map(({ storage_path }) => storage_path);
    });
    for (const folder of new Set(paths.map((path) => posix.dirname(path)))) {
      if (!posix.basename(folder).startsWith(`converted-${jobId}-`)) continue;
      await removeFolder(folder).catch(() => log("WARN", `Не удалось очистить папку конвертации ${jobId}`));
    }
    res.status(204).end();
  },
);

function readTags(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new AppError(400, "Неверный список тегов");
  }
  const tags = new Set<string>();
  for (const item of value) {
    const tag = readText(item).trim().toLowerCase();
    if (tag.length > MAX_TAG_LENGTH) {
      throw new AppError(400, `Тег должен быть не длиннее ${MAX_TAG_LENGTH} символов`);
    }
    if (tag !== "") {
      tags.add(tag);
    }
  }
  if (tags.size > MAX_TAGS) {
    throw new AppError(400, `Можно указать не больше ${MAX_TAGS} тегов`);
  }
  return [...tags];
}

modelRouter.patch(
  "/teams/:teamId/models/:modelId",
  requireAuth,
  requireTeamRole("member"),
  async (req, res) => {
    const model = await requireModel(res, req.params.modelId);
    if (!canEdit(res, model)) {
      throw new AppError(403, "Изменять модель может её автор или владелец команды");
    }

    const body = req.body;
    const name = body?.name === undefined ? null : readText(body.name).trim();
    if (name !== null && (!name || name.length > 200)) {
      throw new AppError(400, "Укажите название модели длиной до 200 символов");
    }
    const description = readText(req.body?.description).trim();
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      throw new AppError(400, `Описание должно быть не длиннее ${MAX_DESCRIPTION_LENGTH} символов`);
    }
    const tags = readTags(req.body?.tags);
    const selected: unknown = body?.collectionIds;
    if (selected !== undefined && !Array.isArray(selected)) throw new AppError(400, "Неверный список коллекций");
    const ids = selected === undefined ? undefined : [...new Set(selected.map(readId))];
    const teamId = res.locals.team.id;
    const userId = res.locals.user.id;
    const requestedVisibility = body?.visibility === undefined ? undefined : readModelVisibility(body.visibility);
    const metadata = await transaction(async (client) => {
      await lockTeam(client, teamId);
      res.locals.team.role = await checkTeamRole(teamId, userId, "member", client);
      const current = await repository.findModel(teamId, model.id, userId, client);
      if (!current) throw new AppError(404, "Модель не найдена");
      if (!canEdit(res, current)) throw new AppError(403, "Изменять модель может её автор или владелец команды");
      const visibility = requestedVisibility ?? current.visibility;
      const changed = visibility !== current.visibility;
      if (changed && current.author_id !== userId) throw new AppError(403, "Доступ может изменить только автор модели");
      if (changed) {
        if (body?.confirmVisibility !== true || body?.previousVisibility !== current.visibility) {
          throw new AppError(409, "Подтвердите изменение актуального доступа к модели");
        }
        await client.query("UPDATE models SET visibility = $1 WHERE id = $2", [visibility, model.id]);
        if (visibility === "private") {
          await client.query(`DELETE FROM collection_models cm USING collections c
            WHERE cm.model_id = $1 AND c.id = cm.collection_id
              AND (c.visibility <> 'private' OR c.creator_id IS DISTINCT FROM $2)`, [model.id, userId]);
        }
      }
      if (ids) await repository.replaceModelCollections(client, teamId, model.id, userId, ids, visibility);
      await repository.updateMetadata(client, model.id, name, description || null);
      await repository.replaceManualTags(client, teamId, model.id, tags);
      await repository.logModelAction(userId, teamId, model.id, "update",
        [
          current.visibility === "shared" && name !== null && name !== current.name ? `Переименована из «${current.name}»` : null,
          changed ? `Изменён доступ: ${visibility === "private" ? "личная" : "общая"}` : null,
        ].filter(Boolean).join(". ") || "Изменены сведения о модели", client);
      if (name === null && ids === undefined && requestedVisibility === undefined) return null;
      const saved = await client.query<{ name: string }>("SELECT name FROM models WHERE id = $1", [model.id]);
      return {
        name: saved.rows[0].name, visibility, description: description || null,
        tags: (await repository.listTags(model.id, client)).map((tag) => ({ name: tag.name, isAuto: tag.is_auto })),
        collections: await repository.listModelCollections(model.id, teamId, userId, client),
      };
    });

    log("INFO", `Модель изменена: ${model.id}`);
    if (metadata) res.json(metadata);
    else res.status(204).end();
  },
);

modelRouter.delete(
  "/teams/:teamId/models/:modelId",
  requireAuth,
  requireTeamRole("owner"),
  async (req, res) => {
    const model = await requireModel(res, req.params.modelId);
    const paths = await transaction(async (client) => {
      await lockTeam(client, res.locals.team.id);
      await checkTeamRole(res.locals.team.id, res.locals.user.id, "owner", client);
      const current = await repository.findModel(res.locals.team.id, model.id, res.locals.user.id, client);
      if (!current) throw new AppError(404, "Модель не найдена");
      const paths = await repository.listModelStoragePaths(model.id, client);
      await repository.logModelAction(res.locals.user.id, res.locals.team.id, model.id, "delete", "Удалена модель", client);
      if (current.visibility === "private") {
        await client.query("UPDATE action_log SET private_model_owner_id = $1 WHERE model_id = $2 AND team_id = $3",
          [current.author_id, model.id, res.locals.team.id]);
      }
      await repository.deleteModel(model.id, client);
      return paths;
    });
    await removeFoldersOfFiles(paths);

    log("INFO", `Модель удалена: ${model.id}`);
    res.status(204).end();
  },
);

modelRouter.get(
  "/teams/:teamId/models/:modelId/files/:fileId/download",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const model = await requireModel(res, req.params.modelId);
    const fileId = readId(req.params.fileId);

    const versions = await repository.listVersions(model.id);
    let file: FileRow | undefined;
    let sourceVersionNumber: number | null = null;
    for (const version of versions) {
      file = (await repository.listAllVersionFiles(version.id)).find((item) => item.id === fileId);
      if (file) {
        sourceVersionNumber = version.version_number;
        break;
      }
    }
    if (!file) {
      throw new AppError(404, "Файл не найден");
    }

    await verifyStoredFile(file.storage_path, file.checksum);
    await requireModelAccess(res, model.id);
    const fileName = posix.basename(file.file_name);
    await repository.logModelAction(
      res.locals.user.id,
      res.locals.team.id,
      model.id,
      "download",
      file.job_id ? `Скачан результат конвертации №${file.job_id} (${fileName})` : `Скачан исходный файл ${fileName}`,
      undefined, sourceVersionNumber,
    );

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.attachment(fileName);
    res.type("application/octet-stream");
    res.sendFile(absolutePath(file.storage_path), { dotfiles: "allow" });
  },
);

function uniqueName(name: string, used: Set<string>): string {
  let result = name;
  let number = 2;
  while (used.has(result.toLowerCase())) {
    const dot = name.lastIndexOf(".");
    result = dot === -1 ? `${name}-${number}` : `${name.slice(0, dot)}-${number}${name.slice(dot)}`;
    number++;
  }
  used.add(result.toLowerCase());
  return result;
}

modelRouter.get(
  "/teams/:teamId/models/:modelId/versions/:versionId/download",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res, next) => {
    const model = await requireModel(res, req.params.modelId);
    const version = await repository.findVersion(
      res.locals.team.id,
      model.id,
      readId(req.params.versionId),
    );
    if (!version) {
      throw new AppError(404, "Версия не найдена");
    }

    const allFiles = await repository.listAllVersionFiles(version.id);
    const uploaded = allFiles.filter((file) => file.job_id === null);
    const textures =
      uploaded[0].format === "GLB"
        ? []
        : (await repository.listAllVersionTextures(version.id)).filter(
            (texture) => texture.source_texture_id === null,
          );

    for (const file of uploaded) {
      await verifyStoredFile(file.storage_path, file.checksum);
    await requireModelAccess(res, model.id);
    }

    await requireModelAccess(res, model.id);
    await repository.logModelAction(
      res.locals.user.id,
      res.locals.team.id,
      model.id,
      "download",
      "Скачана исходная версия",
      undefined, version.version_number,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (uploaded.length === 1 && textures.length === 0) {
      res.attachment(posix.basename(uploaded[0].file_name));
      res.type("application/octet-stream");
      res.sendFile(absolutePath(uploaded[0].storage_path), { dotfiles: "allow" });
      return;
    }

    await Promise.all(
      [...uploaded, ...textures].map((item) => access(absolutePath(item.storage_path))),
    );
    const archive = new yazl.ZipFile();
    const output = archive.outputStream as Readable;
    let failed = false;
    const failArchive = (error: Error) => {
      if (failed) return;
      failed = true;
      output.unpipe(res);
      output.destroy();
      next(error);
    };
    archive.on("error", failArchive);
    output.on("error", failArchive);
    res.on("close", () => output.destroy());
    const used = new Set<string>();
    for (const item of [...uploaded, ...textures]) {
      archive.addFile(absolutePath(item.storage_path), uniqueName(item.file_name, used));
    }
    archive.end();

    res.attachment(`${model.name.replace(/[\\/:*?"<>|]/g, "_")}-v${version.version_number}.zip`);
    res.type("application/zip");
    archive.outputStream.pipe(res);
  },
);
