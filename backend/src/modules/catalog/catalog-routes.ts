import { Router, type Request, type Response } from "express";
import { requireModelAccess } from "./model-access";
import { findVersion } from "./model-repository";
import { extname } from "node:path";
import { AppError } from "../../errors";
import { readCalendarPeriod } from "../../calendar-period";
import { db } from "../../db";
import { requireAuth } from "../../middleware/auth";
import { requireTeamRole } from "../../middleware/team-access";
import { absolutePath } from "../../storage";
import { readId, readText } from "../../validation";
import * as repository from "./catalog-repository";
import type { CatalogFilters } from "./catalog-repository";

export const catalogRouter = Router();

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".bmp": "image/bmp",
};

const PAGE_SIZE = 48;
const FORMATS = ["OBJ", "STL", "PLY", "GLTF", "GLB"];
const SORTS = ["new", "name", "size", "quality", "triangles"];

function readNumber(value: unknown): number | null {
  const text = readText(value);
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const number = Number(text);
  return number <= 2147483647 ? number : null;
}

function readFilters(req: Request, userId: number): CatalogFilters {
  const { query } = req;
  const days = readNumber(query.days);
  const page = readNumber(query.page) ?? 0;
  const sort = readText(query.sort);
  const quality = readText(query.quality);
  const presence = (value: unknown) => value === "1" ? true : value === "0" ? false : null;
  function score(value: unknown): number | null {
    if (value === undefined || value === "") return null;
    const text = readText(value);
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(text) || Number(text) > 100) {
      throw new AppError(400, "Укажите оценку от 0 до 100");
    }
    return Number(text);
  }
  const minQuality = score(query.minQuality);
  const maxQuality = score(query.maxQuality);
  const minTriangles = readNumber(query.minTriangles);
  const maxTriangles = readNumber(query.maxTriangles);
  if ((minQuality !== null && maxQuality !== null && minQuality > maxQuality) ||
      (minTriangles !== null && maxTriangles !== null && minTriangles > maxTriangles)) {
    throw new AppError(400, "Нижняя граница превышает верхнюю");
  }
  const tags = [...new Set((Array.isArray(query.tag) ? query.tag : [query.tag])
    .map((tag) => readText(tag).trim().toLowerCase()).filter((tag) => tag && tag.length <= 50))];

  return {
    visibility: query.visibility === "shared" || query.visibility === "private" ? query.visibility : null,
    query: readText(query.q).trim().slice(0, 200),
    formats: readText(query.formats)
      .split(",")
      .filter((format) => FORMATS.includes(format)),
    sourceOnly: query.scope === "source",
    hasSkeleton: presence(query.skeleton),
    hasTextures: presence(query.textures),
    minTriangles,
    maxTriangles,
    quality: quality === "good" || quality === "review" || quality === "scored" || quality === "unscored" ? quality : null,
    minQuality,
    maxQuality,
    tags: tags.slice(0, 100),
    anyTag: query.tagMode === "any",
    period: readCalendarPeriod(query),
    authorId: query.author === "me" ? userId : readNumber(query.author),
    collectionId: readNumber(query.collection),
    days: days !== null && days <= 36500 ? days : null,
    sort: SORTS.includes(sort) ? (sort as CatalogFilters["sort"]) : "new",
    limit: PAGE_SIZE,
    offset: Math.min(page, 1000000) * PAGE_SIZE,
  };
}

catalogRouter.get(
  "/teams/:teamId/models",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const teamId = res.locals.team.id;
    const filters = readFilters(req, res.locals.user.id);
    if (filters.collectionId !== null) {
      res.set("Cache-Control", "private, no-store");
      const collection = await db.query(
        "SELECT 1 FROM collections WHERE id = $1 AND team_id = $2 AND (visibility = 'shared' OR creator_id = $3)",
        [filters.collectionId, teamId, res.locals.user.id],
      );
      if (!collection.rows.length) throw new AppError(404, "Коллекция не найдена");
    }
    const rows = await repository.listModels(teamId, filters, res.locals.user.id);
    const facets = await repository.getFacets(teamId, res.locals.user.id, filters.visibility);

    res.json({
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        visibility: row.visibility,
        authorName: row.author_name,
        createdAt: row.created_at,
        format: row.format,
        triangles: row.triangles_count,
        hasPreview: row.has_preview,
        hasSkeleton: row.has_skeleton,
        hasTextures: row.has_textures,
        sizeBytes: Number(row.size_bytes),
        quality: row.quality === null ? null : Number(row.quality),
        tags: row.tags,
      })),
      found: rows.length > 0 ? Number(rows[0].total) : 0,
      pageSize: PAGE_SIZE,
      teamTotal: Number(facets.totals.total),
      facets: {
        withSkeleton: Number(facets.totals.with_skeleton),
        withTextures: Number(facets.totals.with_textures),
        formats: Object.fromEntries(facets.formats.map((row) => [row.format, Number(row.count)])),
        authors: facets.authors,
        tags: facets.tags,
      },
    });
  },
);

async function requireCurrentVersion(res: Response, modelId: number) {
  const version = await repository.findCurrentVersion(res.locals.team.id, modelId);
  if (!version) {
    throw new AppError(404, "Модель не найдена");
  }
  return version;
}

function sendStoredFile(res: Response, storagePath: string): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.type("application/octet-stream");
  res.sendFile(absolutePath(storagePath), { dotfiles: "allow" });
}

catalogRouter.get(
  "/teams/:teamId/models/:modelId/view",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const teamId = res.locals.team.id;
    const modelId = readId(req.params.modelId);
    await requireModelAccess(res, modelId);
    const version = req.query.version === undefined
      ? await requireCurrentVersion(res, modelId)
      : await findVersion(teamId, modelId, readId(req.query.version));
    if (!version) throw new AppError(404, "Версия модели не найдена");
    const files = await repository.listVersionFiles(version.id);
    if (!files.length) throw new AppError(404, "Исходный файл не найден");
    const textures = await repository.listVersionTextures(version.id);
    const base = `/api/teams/${teamId}/models/${modelId}`;

    res.json({
      format: files[0].format,
      versionId: version.id,
      frontZ: version.front_z,
      orientation: version.orientation,
      mainUrl: `${base}/files/${files[0].id}`,
      assets: [
        ...files
          .slice(1)
          .map((file) => ({ name: file.file_name, url: `${base}/files/${file.id}` })),
        ...textures.map((texture) => ({
          name: texture.file_name,
          url: `${base}/textures/${texture.id}`,
        })),
      ],
    });
  },
);

catalogRouter.get(
  "/teams/:teamId/models/:modelId/files/:fileId",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    await requireModelAccess(res, readId(req.params.modelId));
    const path = await repository.findTeamFile(
      res.locals.team.id,
      readId(req.params.modelId),
      readId(req.params.fileId),
    );
    if (!path) {
      throw new AppError(404, "Файл не найден");
    }
    sendStoredFile(res, path);
  },
);

catalogRouter.get(
  "/teams/:teamId/models/:modelId/textures/:textureId",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    await requireModelAccess(res, readId(req.params.modelId));
    const path = await repository.findTeamTexture(
      res.locals.team.id,
      readId(req.params.modelId),
      readId(req.params.textureId),
    );
    if (!path) {
      throw new AppError(404, "Текстура не найдена");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type(IMAGE_TYPES[extname(path)] ?? "application/octet-stream");
    res.sendFile(absolutePath(path), { dotfiles: "allow" });
  },
);

catalogRouter.get(
  "/teams/:teamId/models/:modelId/preview",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const modelId = readId(req.params.modelId);
    await requireModelAccess(res, modelId);
    const version = req.query.version === undefined ? await requireCurrentVersion(res, modelId)
      : await findVersion(res.locals.team.id, modelId, readId(req.query.version));
    if (!version?.preview_path) {
      throw new AppError(404, "Превью пока нет");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type("image/png");
    res.sendFile(absolutePath(version.preview_path), { dotfiles: "allow" });
  },
);
