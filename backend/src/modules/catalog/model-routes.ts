import { Router, type Response } from "express";
import { access } from "node:fs/promises";
import type { Readable } from "node:stream";
import { posix } from "node:path";
import yazl from "yazl";
import { AppError } from "../../errors";
import { transaction } from "../../db";
import { lockTeam } from "../accounts/team-repository";
import { log } from "../../logger";
import { requireAuth } from "../../middleware/auth";
import { checkTeamRole, requireTeamRole } from "../../middleware/team-access";
import { absolutePath, removeFoldersOfFiles, verifyStoredFile } from "../../storage";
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
    const current = versions[0];

    res.set("Cache-Control", "private, no-store");
    const [tags, collections, materials, files, textures] = await Promise.all([
      repository.listTags(model.id),
      repository.listModelCollections(model.id, res.locals.team.id, res.locals.user.id),
      repository.listMaterials(current.id),
      repository.listCardFiles(model.id, current.id),
      repository.listAllVersionTextures(current.id),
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
      current: {
        versionId: current.id,
        versionNumber: current.version_number,
        format: files[0].format,
        triangles: current.triangles_count,
        vertices: current.vertices_count,
        hasSkeleton: current.has_skeleton,
        size: [current.size_x, current.size_y, current.size_z],
        sizeBytes: Number(current.size_bytes),
        hasPreview: current.preview_path !== null,
        materials,
      },
      files: files.map(fileForClient),
      textures: texturesForClient(textures),
      versions: versions.map((version) => ({
        id: version.id,
        number: version.version_number,
        frontZ: version.front_z,
        orientation: version.orientation,
        comment: version.comment,
        triangles: version.triangles_count,
        sizeBytes: Number(version.size_bytes),
        createdAt: version.created_at,
      })),
    });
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
        changed ? `Изменён доступ к модели «${name ?? current.name}»: ${visibility === "private" ? "личная" : "общая"}`
          : `Изменена модель «${name ?? current.name}»`, client);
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
      await repository.deleteModel(model.id, client);
      if (current.visibility === "shared") {
        await repository.logModelAction(res.locals.user.id, res.locals.team.id, null, "delete", "Удалена общая модель", client);
      }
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
    for (const version of versions) {
      file = (await repository.listAllVersionFiles(version.id)).find((item) => item.id === fileId);
      if (file) {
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
      `Скачан файл ${fileName} модели «${model.name}»`,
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
      `Скачана версия ${version.version_number} модели «${model.name}»`,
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
