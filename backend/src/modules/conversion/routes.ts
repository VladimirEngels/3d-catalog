import { modelVisibleTo } from "../catalog/model-access";
import { logModelAction } from "../catalog/model-repository";
import { Router } from "express";
import { access, readFile } from "node:fs/promises";
import { posix, resolve } from "node:path";
import { db, transaction } from "../../db";
import { AppError } from "../../errors";
import { log } from "../../logger";
import { requireAuth } from "../../middleware/auth";
import { checkTeamRole, requireTeamRole } from "../../middleware/team-access";
import { readId, readText } from "../../validation";
import { lockTeam } from "../accounts/team-repository";
import { absolutePath } from "../../storage";
import { readStructuralReport } from "../quality/report";
import { ERROR_CATEGORIES, ERROR_CODE, historyConditions, JOB_FORMATS, JOB_STATUSES, readHistoryFilters } from "./history-filters";

export const conversionRouter = Router();

const TEXTURE_FORMATS = ["OBJ", "GLB"];
const FORMATS = JOB_FORMATS;
const MAX_MODELS_AT_ONCE = 200;
const PAGE_SIZE = 50;

const STATUS_GROUPS: Record<string, string[]> = {
  active: ["queued", "running"],
  done: ["done"],
  failed: ["failed"],
};

interface ModelToConvert {
  id: number;
  name: string;
  version_id: number;
  version_number: number;
  format: string;
  has_same_job: boolean;
}

conversionRouter.post(
  "/teams/:teamId/conversions",
  requireAuth,
  requireTeamRole("member"),
  async (req, res) => {
    const value: unknown = req.body?.modelIds;
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MODELS_AT_ONCE) {
      throw new AppError(400, "Выберите модели для смены формата");
    }
    const modelIds = [...new Set(value.map(readId))];
    const versionId = req.body?.versionId === undefined ? null : readId(req.body.versionId);
    if (versionId !== null && modelIds.length !== 1) throw new AppError(400, "Выберите одну модель для указанной версии");

    const comment = readText(req.body?.comment).trim();
    if (comment.length > 500) throw new AppError(400, "Комментарий должен быть не длиннее 500 символов");
    const targetFormat = readText(req.body?.targetFormat);
    if (!FORMATS.includes(targetFormat)) {
      throw new AppError(400, "Выберите формат: OBJ, GLB, STL или PLY");
    }
    const upscaleTextures = req.body?.upscaleTextures === true;
    if (upscaleTextures && !TEXTURE_FORMATS.includes(targetFormat)) {
      throw new AppError(400, "Увеличение текстур доступно для результатов OBJ и GLB");
    }
    if (upscaleTextures) {
      const modelPath =
        process.env.UPSCALE_MODEL_PATH ??
        resolve(import.meta.dirname, "../../../storage/ai/general-x4v3.onnx");
      try {
        await access(modelPath);
      } catch {
        throw new AppError(503, "Модель увеличения текстур не установлена на сервере");
      }
    }

    const { user, team } = res.locals;

    const result = await transaction(async (client) => {
      await lockTeam(client, team.id);
      await checkTeamRole(team.id, user.id, "member", client);
      const models = await client.query<ModelToConvert>(
        `SELECT m.id, m.name, v.id AS version_id, v.version_number,
              (SELECT f.format FROM files f WHERE f.version_id = v.id ORDER BY f.id LIMIT 1) AS format,
              EXISTS (
                SELECT 1 FROM conversion_jobs j
                WHERE j.version_id = v.id AND j.target_format = $3 AND j.upscale_textures=$4 AND j.status IN ('queued', 'running')
              ) AS has_same_job
       FROM models m
       JOIN LATERAL (
         SELECT * FROM model_versions WHERE model_id = m.id AND ($6::integer IS NULL OR id = $6) ORDER BY is_current DESC, version_number DESC LIMIT 1
       ) v ON true
       WHERE m.id = ANY($1) AND m.team_id = $2 AND ${modelVisibleTo("m", "$5")}`,
        [modelIds, team.id, targetFormat, upscaleTextures, user.id, versionId],
      );
      if (models.rows.length !== modelIds.length) {
        throw new AppError(404, "Модель не найдена");
      }

      const created: number[] = [];
      const skipped: { name: string; reason: string }[] = [];

      for (const model of models.rows) {
        if (!FORMATS.includes(model.format)) {
          skipped.push({ name: model.name, reason: "Исходная модель должна быть в формате OBJ, GLB, STL или PLY" });
        } else if (upscaleTextures && !TEXTURE_FORMATS.includes(model.format)) {
          skipped.push({ name: model.name, reason: "Увеличение текстур доступно для исходников OBJ и GLB" });
        } else if (model.format === targetFormat && !upscaleTextures) {
          skipped.push({ name: model.name, reason: `модель уже в формате ${targetFormat}` });
        } else if (model.has_same_job) {
          skipped.push({ name: model.name, reason: "модель с этим форматом уже в очереди" });
        } else {
          const job = await client.query<{ id: number }>(
            `INSERT INTO conversion_jobs (version_id, created_by, target_format, upscale_textures, comment)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [model.version_id, user.id, targetFormat, upscaleTextures, comment || null],
          );
          created.push(job.rows[0].id);
          await logModelAction(user.id, team.id, model.id, "convert",
            `Конвертация №${job.rows[0].id} добавлена в очередь: ${model.format} → ${targetFormat}`, client, model.version_number);
        }
      }
      return { created, skipped };
    });

    log(
      "INFO",
      `Добавлено конвертаций в очередь: ${result.created.length}, команда ${team.id}, формат ${targetFormat}`,
    );
    res.status(201).json(result);
  },
);

interface JobRow {
  id: number;
  model_id: number;
  source_version_id: number;
  source_version_number: number;
  model_name: string;
  has_preview: boolean;
  source_format: string;
  target_format: string;
  upscale_textures: boolean;
  status: string;
  error_message: string | null;
  error_code: keyof typeof ERROR_CATEGORIES;
  score: string | null;
  created_at: Date;
  finished_at: Date | null;
  result_file_id: number | null;
  result_file_path: string | null;
  jobs_before: string;
}

conversionRouter.get(
  "/teams/:teamId/jobs",
  requireAuth,
  requireTeamRole("member"),
  async (req, res) => {
    const { user, team } = res.locals;
    const filters = readHistoryFilters(req.query);
    if (filters.scope && team.role !== "owner") throw new AppError(403, "Общая история доступна владельцу команды");
    const status = filters.status;
    const group = status === "active" ? STATUS_GROUPS.active : JOB_STATUSES.some((value) => value === status) ? [status] : null;
    const pageText = readText(req.query.page);
    const page = /^\d{1,6}$/.test(pageText) ? Number(pageText) : 0;

    const params: unknown[] = [team.id, user.id];
    const param = (value: unknown) => "$" + params.push(value);
    const conditions = ["m.team_id = $1", modelVisibleTo("m", "$2")];
    if (!filters.scope) conditions.push(`j.created_by = ${param(user.id)}`);
    conditions.push(...historyConditions(filters, param));
    const fromJobs = `
    FROM conversion_jobs j
    JOIN model_versions v ON v.id = j.version_id
    JOIN models m ON m.id = v.model_id
    LEFT JOIN quality_checks q ON q.job_id = j.id
    WHERE ${conditions.join(" AND ")}`;
    const countsParams = [...params];
    const statusWhere = group ? `AND j.status = ANY(${param(group)}::text[])` : "";

    const rows = await db.query<JobRow>(
      `SELECT j.id, m.id AS model_id, m.name AS model_name, v.id AS source_version_id, v.version_number AS source_version_number, v.preview_path IS NOT NULL AS has_preview,
            (SELECT f.format FROM files f WHERE f.version_id = v.id ORDER BY f.id LIMIT 1) AS source_format,
            j.target_format, j.upscale_textures, j.status, j.error_message, (${ERROR_CODE}) AS error_code,
            j.created_at, j.finished_at, q.similarity_percent AS score,
            (SELECT f.id FROM files f WHERE f.job_id = j.id ORDER BY f.id LIMIT 1) AS result_file_id,
            (SELECT f.storage_path FROM files f WHERE f.job_id = j.id ORDER BY f.id LIMIT 1) AS result_file_path,
            (SELECT count(*) FROM conversion_jobs older
              JOIN model_versions ov ON ov.id = older.version_id JOIN models om ON om.id = ov.model_id
              WHERE older.status = 'queued' AND older.id < j.id AND om.team_id = $1 AND ${modelVisibleTo("om", "$2")}
              ${filters.scope ? "" : "AND older.created_by = j.created_by"}) AS jobs_before
     ${fromJobs} ${statusWhere}
     ORDER BY j.created_at DESC, j.id DESC
     LIMIT ${param(PAGE_SIZE)} OFFSET ${param(page * PAGE_SIZE)}`,
      params,
    );

    const counts = await db.query<{ status: string; count: string }>(
      `SELECT j.status, count(*) AS count ${fromJobs} GROUP BY j.status`,
      countsParams,
    );
    const countOf = (statuses: string[]) =>
      counts.rows
        .filter((row) => statuses.includes(row.status))
        .reduce((sum, row) => sum + Number(row.count), 0);

    res.json({
      items: await Promise.all(
        rows.rows.map(async (row) => {
          const report =
            row.status === "done" && row.result_file_path
              ? await readStructuralReport(row.result_file_path)
              : null;
          const quality = row.score === null
            ? !filters.scope && report?.visual?.status === "done" ? report.visual.score : null
            : Number(row.score);
          return {
            id: row.id,
            modelId: row.model_id,
            modelName: row.model_name,
            sourceVersionId: row.source_version_id,
            sourceVersionNumber: row.source_version_number,
            hasPreview: row.has_preview,
            sourceFormat: row.source_format,
            targetFormat: row.target_format,
            upscaleTextures: row.upscale_textures,
            status: row.status,
            error: row.status === "failed" && filters.scope ? ERROR_CATEGORIES[row.error_code] : row.error_message,
            createdAt: row.created_at,
            finishedAt: row.finished_at,
            quality,
            needsReview: report?.needsReview ?? null,
            resultFileId: row.result_file_id,
            warnings:
              row.status === "done" && row.result_file_path
                ? await readWarnings(row.result_file_path)
                : [],
            jobsBefore: Number(row.jobs_before),
          };
        }),
      ),
      page,
      pageSize: PAGE_SIZE,
      total: countOf(group ?? [...JOB_STATUSES]),
      counts: {
        all: countOf(["queued", "running", "done", "failed"]),
        active: countOf(STATUS_GROUPS.active),
        done: countOf(STATUS_GROUPS.done),
        failed: countOf(STATUS_GROUPS.failed),
      },
    });
  },
);

conversionRouter.delete(
  "/teams/:teamId/jobs/:jobId",
  requireAuth,
  requireTeamRole("member"),
  async (req, res) => {
    const { user, team } = res.locals;
    await transaction(async (client) => {
      await lockTeam(client, team.id);
      const role = await checkTeamRole(team.id, user.id, "member", client);
      const job = await client.query<{
        id: number;
        status: string;
        created_by: number;
        version_number: number;
        model_id: number;
      }>(
        `SELECT j.id, j.status, j.created_by, m.id AS model_id, v.version_number
       FROM conversion_jobs j
       JOIN model_versions v ON v.id = j.version_id
       JOIN models m ON m.id = v.model_id
       WHERE j.id = $1 AND m.team_id = $2 AND ${modelVisibleTo("m", "$3")}`,
        [readId(req.params.jobId), team.id, user.id],
      );
      if (job.rows.length === 0) {
        throw new AppError(404, "Конвертация не найдена");
      }
      const found = job.rows[0];
      if (found.created_by !== user.id && role !== "owner") {
        throw new AppError(
          403,
          "Отменить конвертацию может тот, кто её запустил, или владелец команды",
        );
      }
      if (found.status !== "queued") {
        throw new AppError(409, "Отменить можно только конвертацию, которая ещё находится в очереди");
      }

      const deleted = await client.query(
        "DELETE FROM conversion_jobs WHERE id = $1 AND status = 'queued' RETURNING id",
        [found.id],
      );
      if (!deleted.rows.length) throw new AppError(409, "Конвертация уже началась; отменить её нельзя");
      await logModelAction(user.id, team.id, found.model_id, "convert",
        `Отменена конвертация №${found.id}`, client, found.version_number);
    });
    res.status(204).end();
  },
);

async function readWarnings(storagePath: string): Promise<string[]> {
  try {
    const report = JSON.parse(
      await readFile(absolutePath(posix.join(posix.dirname(storagePath), "report.json")), "utf8"),
    );
    if (
      !Array.isArray(report.losses) ||
      !report.losses.every((item: unknown) => typeof item === "string")
    )
      throw new Error("Неверный отчёт");
    return report.losses;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    return ["Не удалось прочитать предупреждения преобразования"];
  }
}
