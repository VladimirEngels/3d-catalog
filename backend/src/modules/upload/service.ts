import { findModel, logModelAction } from "../catalog/model-repository";
import { readModelVisibility } from "../catalog/model-access";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import type { PoolClient } from "pg";

import { join, posix } from "node:path";
import { db, transaction } from "../../db";
import { AppError } from "../../errors";
import { log } from "../../logger";
import { checkTeamRole, type Role } from "../../middleware/team-access";
import { absolutePath, createVersionFolder, removeFolder } from "../../storage";
import type { UserRow } from "../accounts/repository";
import { readId, readText } from "../../validation";
import { getExtension, prepareSource } from "./archive";
import { readImageInfo } from "./image-size";
import { parseModel } from "./parse-model";
import type { ParsedModel, TextureSource } from "./parsers/types";
import * as repository from "./repository";
import type { DuplicateRow, NewFile, NewTexture } from "./repository";
import { uploadTempFolder } from "./temporary-files";

const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 50;
const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 5000;
const HEAVY_MODEL_TRIANGLES = 100000;
const MAX_PREVIEW_SIDE = 4096;

export interface UploadedFile {
  originalName: string;
  path: string;
}

export interface UploadRequest {
  file: UploadedFile;
  name: unknown;
  description: unknown;
  comment?: unknown;
  tags: unknown;
  collectionId: unknown;
  collectionIds?: unknown;
  visibility?: unknown;
  frontZ?: unknown;
}

export function readFrontZ(value: unknown): number {
  if (value === "1" || value === "-1") return Number(value);
  throw new AppError(400, "Неверное направление модели");
}

interface PreparedVersion {
  parsed: Awaited<ReturnType<typeof parseModel>>;
  fileName: string;
  format: string;
  checksum: string;
  files: NewFile[];
  textures: NewTexture[];
}

export async function inspectUpload(file: UploadedFile) {
  const workFolder = await mkdtemp(join(uploadTempFolder, "inspect-"));
  try {
    const source = await prepareSource(file.originalName, file.path, workFolder);
    const parsed = await parseModel(source);
    let textures = 0;
    for (const texture of parsed.textures) {
      const info = readImageInfo("bytes" in texture ? texture.bytes : await readFile(texture.path));
      if (info && info.width > 0 && info.height > 0) textures++;
    }
    return {
      format: source.format, mainFile: source.fileName, triangles: parsed.triangles,
      vertices: parsed.vertices, materials: parsed.materials.length, textures,
      hasSkeleton: parsed.hasSkeleton, hasAnimations: parsed.hasAnimations, size: parsed.size,
      orientation: parsed.orientation,
    };
  } finally {
    await rm(workFolder, { recursive: true, force: true });
  }
}

async function storeFile<T>(
  teamId: number,
  userId: number,
  file: UploadedFile,
  writeToDatabase: (client: PoolClient, prepared: PreparedVersion, role: Role) => Promise<T>,
): Promise<T> {
  const workFolder = await mkdtemp(join(uploadTempFolder, "unpacked-"));
  try {
    const source = await prepareSource(file.originalName, file.path, workFolder);
    const parsed = await parseModel(source);
    const checksum = await calculateChecksum(source.path);

    const duplicate = await repository.findDuplicate(db, teamId, checksum, userId);
    if (duplicate) {
      throw duplicateError(duplicate);
    }

    const folder = await createVersionFolder();
    try {
      const mainFile = await saveMainFile(
        source.path,
        source.fileName,
        source.format,
        checksum,
        folder,
      );
      const companions = await saveCompanions(parsed, source.format, folder);
      const textures = await saveTextures(parsed.textures, folder);

      return await transaction(async (client) => {
        await repository.lockTeam(client, teamId);

        const role = await checkTeamRole(teamId, userId, "member", client);
        const lateDuplicate = await repository.findDuplicate(client, teamId, checksum, userId);
        if (lateDuplicate) {
          throw duplicateError(lateDuplicate);
        }
        return writeToDatabase(client, {
          parsed,
          fileName: source.fileName,
          format: source.format,
          checksum,
          files: [mainFile, ...companions],
          textures,
        }, role);
      });
    } catch (error) {
      await removeFolder(folder);
      throw error;
    }
  } finally {
    await rm(workFolder, { recursive: true, force: true });
  }
}

async function insertPreparedVersion(
  client: PoolClient,
  modelId: number,
  number: number,
  comment: string | null,
  prepared: PreparedVersion,
  frontZ: number,
  authorId: number,
  makeCurrent = true,
): Promise<number> {
  const { parsed } = prepared;
  const versionId = await repository.insertVersion(client, {
    modelId,
    number,
    comment,
    triangles: parsed.triangles,
    vertices: parsed.vertices,
    hasSkeleton: parsed.hasSkeleton,
    size: parsed.size,
    frontZ,
    orientation: parsed.orientation,
  });

  if (makeCurrent) await client.query("UPDATE model_versions SET is_current = false WHERE model_id = $1 AND is_current", [modelId]);
  await client.query("UPDATE model_versions SET uploaded_by = $1, is_current = $3 WHERE id = $2", [authorId, versionId, makeCurrent]);

  for (const file of prepared.files) {
    await repository.insertFile(client, versionId, file);
  }
  for (const texture of prepared.textures) {
    await repository.insertTexture(client, versionId, texture);
  }
  for (const material of parsed.materials) {
    await repository.insertMaterial(client, versionId, material.slice(0, 100));
  }
  return versionId;
}

export async function addModel(user: UserRow, teamId: number, request: UploadRequest) {
  const name = readText(request.name).trim();
  const description = readText(request.description).trim();
  const comment = readText(request.comment).trim();
  if (comment.length > 500) throw new AppError(400, "Комментарий должен быть не длиннее 500 символов");
  const manualTags = readManualTags(request.tags);
  const visibility = readModelVisibility(request.visibility ?? "shared");
  const frontZ = readFrontZ(request.frontZ ?? "1");
  const selected = request.collectionIds ?? request.collectionId;
  const collectionIds = selected === "" || selected === undefined || selected === null
    ? [] : [...new Set((Array.isArray(selected) ? selected : [selected]).map(readId))];

  if (name === "" || name.length > MAX_NAME_LENGTH) {
    throw new AppError(400, `Укажите название модели длиной до ${MAX_NAME_LENGTH} символов`);
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new AppError(400, `Описание должно быть не длиннее ${MAX_DESCRIPTION_LENGTH} символов`);
  }

  return storeFile(teamId, user.id, request.file, async (client, prepared) => {
    if (collectionIds.length) {
      const { rows } = await client.query(
        `SELECT id FROM collections WHERE id = ANY($1) AND team_id = $2
         AND (($4 = 'shared' AND visibility = 'shared') OR visibility = 'private' AND creator_id = $3) FOR UPDATE`,
        [collectionIds, teamId, user.id, visibility],
      );
      if (rows.length !== collectionIds.length) throw new AppError(404, "Коллекция не найдена");
    }

    const modelId = await repository.insertModel(
      client,
      teamId,
      user.id,
      name,
      description || null,
      visibility,
    );
    const versionId = await insertPreparedVersion(client, modelId, 1, comment || null, prepared, frontZ, user.id);

    for (const tag of getAutoTags(prepared.parsed)) {
      await repository.addTag(client, teamId, modelId, tag, true);
    }
    for (const tag of manualTags) {
      await repository.addTag(client, teamId, modelId, tag, false);
    }
    for (const collectionId of collectionIds) {
      await repository.addToCollection(client, collectionId, modelId);
    }
    await logModelAction(
      user.id,
      teamId,
      modelId,
      "create",
      `Загружена исходная модель (${prepared.fileName})`, client, 1,
    );

    log(
      "INFO",
      `Модель добавлена: ${modelId}, команда ${teamId}, ${prepared.format}, треугольников ${prepared.parsed.triangles}`,
    );
    return { modelId, versionId, textureCount: prepared.textures.length };
  });
}

export async function addVersion(
  user: UserRow,
  teamId: number,
  modelId: number,
  file: UploadedFile,
  commentValue: unknown,
  makeCurrent = true,
) {
  const comment = readText(commentValue).trim();
  if (!comment) throw new AppError(400, "Укажите, что изменилось");
  if (comment.length > 500) {
    throw new AppError(400, "Комментарий должен быть не длиннее 500 символов");
  }

  if (!await findModel(teamId, modelId, user.id)) throw new AppError(404, "Модель не найдена");
  return storeFile(teamId, user.id, file, async (client, prepared, role) => {
    const model = await findModel(teamId, modelId, user.id, client);
    if (!model) {
      throw new AppError(404, "Модель не найдена");
    }
    if (model.author_id !== user.id && role !== "owner") {
      throw new AppError(403, "Новую версию может добавить автор модели или владелец команды");
    }

    const previous = await repository.getLatestVersion(client, modelId);
    const sequence = await client.query<{ next_version_number: number }>(
      "UPDATE models SET next_version_number = GREATEST(next_version_number, $2) + 1 WHERE id = $1 RETURNING next_version_number",
      [modelId, (previous?.version_number ?? 0) + 1],
    );
    const number = sequence.rows[0].next_version_number - 1;
    const versionId = await insertPreparedVersion(client, modelId, number, comment, prepared, 1, user.id, makeCurrent);

    if (makeCurrent) {
      await repository.removeAutoTags(client, modelId);
      for (const tag of getAutoTags(prepared.parsed)) {
        await repository.addTag(client, teamId, modelId, tag, true);
      }
      await repository.touchModel(client, modelId);
    }
    await logModelAction(
      user.id,
      teamId,
      modelId,
      "update",
      `Загружена новая версия · ${makeCurrent ? "назначена текущей" : "сохранена в истории"}`, client, number,
    );

    log("INFO", `Новая версия: модель ${modelId}, версия ${number}`);
    return { versionId, versionNumber: number };
  });
}

export function getAutoTags(parsed: Pick<ParsedModel, "hasSkeleton" | "triangles">): string[] {
  const tags: string[] = [];
  if (parsed.hasSkeleton) {
    tags.push("персонаж");
  }
  if (parsed.triangles > HEAVY_MODEL_TRIANGLES) {
    tags.push("тяжёлая модель");
  }
  return tags;
}

function readManualTags(value: unknown): string[] {
  const tags = new Set<string>();
  for (const part of readText(value).split(",")) {
    const tag = part.trim().toLowerCase();
    if (tag !== "") {
      tags.add(tag);
    }
  }
  for (const tag of tags) {
    if (tag.length > MAX_TAG_LENGTH) {
      throw new AppError(400, `Тег должен быть не длиннее ${MAX_TAG_LENGTH} символов`);
    }
  }
  if (tags.size > MAX_TAGS) {
    throw new AppError(400, `Можно указать не больше ${MAX_TAGS} тегов`);
  }
  return [...tags];
}

function duplicateError(duplicate: DuplicateRow): AppError {
  return new AppError(409, "Эта модель уже есть в каталоге", {
    duplicate: {
      id: duplicate.id,
      name: duplicate.name,
      authorName: duplicate.author_name,
      createdAt: duplicate.created_at,
      format: duplicate.format,
      triangles: duplicate.triangles_count,
      hasPreview: duplicate.has_preview,
    },
  });
}

async function calculateChecksum(path: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

async function saveMainFile(
  path: string,
  fileName: string,
  format: string,
  checksum: string,
  folder: string,
): Promise<NewFile> {
  const storagePath = posix.join(folder, `model.${format.toLowerCase()}`);
  await copyFile(path, absolutePath(storagePath));
  return {
    format,
    fileName: fileName.slice(-255),
    storagePath,
    sizeBytes: (await stat(path)).size,
    checksum,
  };
}

async function saveCompanions(
  parsed: ParsedModel,
  format: string,
  folder: string,
): Promise<NewFile[]> {
  const saved: NewFile[] = [];
  const seenPaths = new Set<string>();

  for (const file of parsed.companions) {
    if (seenPaths.has(file.path)) {
      continue;
    }
    seenPaths.add(file.path);

    const extension = getExtension(file.name) === "mtl" ? "mtl" : "bin";
    const storagePath = posix.join(folder, `part-${saved.length + 1}.${extension}`);
    await copyFile(file.path, absolutePath(storagePath));
    saved.push({
      format,
      fileName: file.name.slice(-255),
      storagePath,
      sizeBytes: (await stat(file.path)).size,
      checksum: await calculateChecksum(file.path),
    });
  }
  return saved;
}

async function saveTextures(sources: TextureSource[], folder: string): Promise<NewTexture[]> {
  const saved: NewTexture[] = [];

  for (const source of sources) {
    const data = "bytes" in source ? source.bytes : await readFile(source.path);
    const info = readImageInfo(data);
    if (!info || info.width <= 0 || info.height <= 0) {
      log("WARN", `Текстура пропущена: неизвестный формат картинки, папка ${folder}`);
      continue;
    }

    const baseName = "bytes" in source ? source.name.replace(/[\\/:*?"<>|]/g, "_") : source.name;
    const hasExtension = getExtension(baseName) !== "";
    const fileName = hasExtension ? baseName : `${baseName}.${info.extension}`;
    const storagePath = posix.join(folder, `texture-${saved.length + 1}.${info.extension}`);
    await writeFile(absolutePath(storagePath), data);

    saved.push({
      fileName: fileName.slice(-255),
      storagePath,
      width: info.width,
      height: info.height,
      sizeBytes: data.length,
    });
  }
  return saved;
}

export async function savePreview(
  user: UserRow,
  teamId: number,
  modelId: number,
  image: Buffer,
  view: { versionId: number; expectedFrontZ: number; frontZ: number },
): Promise<void> {
  const info = readImageInfo(image);
  if (
    !info ||
    info.extension !== "png" ||
    info.width > MAX_PREVIEW_SIDE ||
    info.height > MAX_PREVIEW_SIDE
  ) {
    throw new AppError(400, "Превью должно быть картинкой PNG");
  }

  await transaction(async (client) => {
    await repository.lockTeam(client, teamId);
    const role = await checkTeamRole(teamId, user.id, "member", client);
    const target = await repository.findPreviewTarget(teamId, modelId, view.versionId, user.id, client);
    if (!target) {
      throw new AppError(404, "Модель не найдена");
    }
    if (target.author_id !== user.id && role !== "owner") {
      throw new AppError(403, "Превью может обновить автор модели или владелец команды");
    }

    if (target.front_z !== view.expectedFrontZ) {
      throw new AppError(409, "Направление модели уже изменилось. Обновите страницу.");
    }
    const previewPath = posix.join(posix.dirname(target.file_path), view.frontZ === 1 ? "preview.png" : "preview-reversed.png");
    const tempPath = absolutePath(previewPath) + `.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, image);
      await rename(tempPath, absolutePath(previewPath));
    } finally {
      await rm(tempPath, { force: true });
    }
    await repository.setPreview(client, target.version_id, previewPath, view.frontZ);
    if (target.front_z !== view.frontZ) {
      await logModelAction(user.id, teamId, modelId, "update", "Изменена ориентация версии", client, target.version_number);
    }
  });
}
