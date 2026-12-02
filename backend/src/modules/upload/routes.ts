import { Router } from "express";
import { rm } from "node:fs/promises";
import multer from "multer";
import { AppError } from "../../errors";
import { requireAuth } from "../../middleware/auth";
import { requireTeamRole } from "../../middleware/team-access";
import { readId } from "../../validation";
import * as service from "./service";
import { uploadTempFolder } from "./temporary-files";
import { getSourceReport } from "../quality/source-report";
import { modelVisibleTo } from "../catalog/model-access";
import { db } from "../../db";

export const uploadRouter = Router();

const MAX_MODEL_BYTES = 100 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;

const modelUpload = multer({
  dest: uploadTempFolder,
  limits: { fileSize: MAX_MODEL_BYTES, files: 1 },
  defParamCharset: "utf8",
});
const previewUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PREVIEW_BYTES, files: 1 },
});

uploadRouter.get(
  "/teams/:teamId/model-tags",
  requireAuth,
  requireTeamRole("member"),
  async (_req, res) => {
    const { rows } = await db.query<{ name: string }>(
      `SELECT t.name FROM tags t JOIN model_tags mt ON mt.tag_id = t.id
       JOIN models m ON m.id = mt.model_id AND m.team_id = t.team_id
       WHERE t.team_id = $1 AND ${modelVisibleTo("m", "$2")} GROUP BY t.id ORDER BY count(*) DESC, t.name`,
      [res.locals.team.id, res.locals.user.id],
    );
    res.json(rows.map(({ name }) => name));
  },
);

uploadRouter.post(
  "/teams/:teamId/models/inspect-upload",
  requireAuth,
  requireTeamRole("member"),
  modelUpload.single("file"),
  async (req, res) => {
    if (!req.file) throw new AppError(400, "Выберите файл модели");
    try {
      res.json(await service.inspectUpload({ originalName: req.file.originalname, path: req.file.path }));
    } finally {
      await rm(req.file.path, { force: true });
    }
  },
);

uploadRouter.post(
  "/teams/:teamId/models",
  requireAuth,
  requireTeamRole("member"),
  modelUpload.single("file"),
  async (req, res) => {
    if (!req.file) {
      throw new AppError(400, "Выберите файл модели");
    }
    try {
      const result = await service.addModel(res.locals.user, res.locals.team.id, {
        file: { originalName: req.file.originalname, path: req.file.path },
        name: req.body.name,
        description: req.body.description,
        comment: req.body.comment,
        tags: req.body.tags,
        collectionId: req.body.collectionId,
        collectionIds: req.body.collectionIds,
        visibility: req.body.visibility,
        frontZ: req.body.frontZ,
      });
      res.status(201).json(result);
      void getSourceReport(res.locals.team.id, result.modelId, 1).catch(() => {});
    } finally {
      await rm(req.file.path, { force: true });
    }
  },
);

uploadRouter.post(
  "/teams/:teamId/models/:modelId/versions",
  requireAuth,
  requireTeamRole("member"),
  modelUpload.single("file"),
  async (req, res) => {
    if (!req.file) {
      throw new AppError(400, "Выберите файл модели");
    }
    try {
      const team = res.locals.team;
      const modelId = readId(req.params.modelId);
      const file = { originalName: req.file.originalname, path: req.file.path };
      const makeCurrent = req.body.makeCurrent;
      if (makeCurrent !== undefined && makeCurrent !== "true" && makeCurrent !== "false") {
        throw new AppError(400, "Недопустимое значение переключателя текущей версии");
      }
      const result = await service.addVersion(
        res.locals.user,
        team.id,
        modelId,
        file,
        req.body.comment,
        makeCurrent !== "false",
      );
      res.status(201).json(result);
      void getSourceReport(team.id, modelId, result.versionNumber).catch(() => {});
    } finally {
      await rm(req.file.path, { force: true });
    }
  },
);

uploadRouter.post(
  "/teams/:teamId/models/:modelId/preview",
  requireAuth,
  requireTeamRole("member"),
  previewUpload.single("preview"),
  async (req, res) => {
    if (!req.file) {
      throw new AppError(400, "Нет картинки превью");
    }
    const team = res.locals.team;
    await service.savePreview(
      res.locals.user,
      team.id,
      readId(req.params.modelId),
      req.file.buffer,
      {
        versionId: readId(req.body.versionId),
        expectedFrontZ: service.readFrontZ(req.body.expectedFrontZ),
        frontZ: service.readFrontZ(req.body.frontZ),
      },
    );
    res.status(204).end();
  },
);
