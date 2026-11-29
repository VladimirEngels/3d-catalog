import { Router } from "express";
import { db } from "../../db";
import { AppError } from "../../errors";
import { requireAuth } from "../../middleware/auth";
import { requireTeamRole } from "../../middleware/team-access";
import { readId } from "../../validation";
import { readStructuralReport } from "./report";
import { getSourceReport } from "./source-report";
import { explainVisualReport } from "./visual-explanation";
import { posix } from "node:path";
import { absolutePath } from "../../storage";

export const qualityRouter = Router();

async function findResultPath(teamId: number, modelId: number, jobId: number): Promise<string | undefined> {
  const { rows } = await db.query<{ storage_path: string }>(
    `SELECT f.storage_path FROM files f JOIN conversion_jobs j ON j.id=f.job_id
     JOIN model_versions v ON v.id=j.version_id JOIN models m ON m.id=v.model_id
     WHERE j.id=$1 AND m.id=$2 AND m.team_id=$3 AND j.status='done' ORDER BY f.id LIMIT 1`,
    [jobId, modelId, teamId],
  );
  return rows[0]?.storage_path;
}

qualityRouter.get(
  "/teams/:teamId/models/:modelId/quality/source/:versionNumber",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json(await getSourceReport(
      res.locals.team.id, readId(req.params.modelId), readId(req.params.versionNumber),
    ));
  },
);

interface CheckRow {
  job_id: number;
  source_version_number: number;
  target_format: string;
  source_format: string;
  finished_at: Date | null;
  similarity_percent: string;
  needs_review: boolean;
  check_id: number;
}

qualityRouter.get(
  "/teams/:teamId/models/:modelId/quality",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const modelId = readId(req.params.modelId);
    const teamId = res.locals.team.id;
    const canExplainVisual = res.locals.team.role === "owner" && Boolean(process.env.OPENAI_API_KEY?.trim());

    const model = await db.query("SELECT 1 FROM models WHERE id = $1 AND team_id = $2", [
      modelId,
      teamId,
    ]);
    if (model.rows.length === 0) {
      throw new AppError(404, "Модель не найдена");
    }

    const checks = await db.query<CheckRow>(
      `SELECT j.id AS job_id, v.version_number AS source_version_number,
            j.target_format, j.finished_at, q.id AS check_id, q.similarity_percent, q.needs_review,
            (SELECT f.format FROM files f WHERE f.version_id = v.id ORDER BY f.id LIMIT 1) AS source_format
     FROM model_versions v
     JOIN conversion_jobs j ON j.version_id = v.id
     JOIN quality_checks q ON q.job_id = j.id
     WHERE v.model_id = $1
     ORDER BY q.created_at DESC, q.id DESC`,
      [modelId],
    );

    const issues = await db.query<{ check_id: number; kind: "loss" | "defect"; message: string }>(
      "SELECT check_id, kind, message FROM quality_issues WHERE check_id = ANY($1) ORDER BY id",
      [checks.rows.map((check) => check.check_id)],
    );

    const structural = await db.query<{
      job_id: number;
      source_version_number: number;
      target_format: string;
      source_format: string;
      finished_at: Date;
      storage_path: string;
    }>(
      `SELECT j.id AS job_id, v.version_number AS source_version_number,
        j.target_format, j.finished_at, f.storage_path,
        (SELECT original.format FROM files original WHERE original.version_id=v.id ORDER BY original.id LIMIT 1) AS source_format
       FROM model_versions v JOIN conversion_jobs j ON j.version_id=v.id
       JOIN LATERAL (SELECT storage_path FROM files WHERE job_id=j.id ORDER BY id LIMIT 1) f ON true
       WHERE v.model_id=$1 AND j.status='done'
       ORDER BY j.finished_at DESC`,
      [modelId],
    );
    const generated = await Promise.all(
      structural.rows.map(async (row) => {
        const report = await readStructuralReport(row.storage_path);
        return report
          ? {
              jobId: row.job_id,
              sourceVersionNumber: row.source_version_number,
              sourceFormat: row.source_format,
              targetFormat: row.target_format,
              finishedAt: row.finished_at,
              similarity: report.visual?.status === "done" ? report.visual.score : null,
              method: report.visual?.status === "done" ? "visual" : "structure",
              canExplainVisual: report.visual?.status === "done" && canExplainVisual,
              ...report,
            }
          : null;
      }),
    );
    const legacy = checks.rows.map((check) => {
      const own = issues.rows.filter((issue) => issue.check_id === check.check_id);
      return {
        jobId: check.job_id,
        sourceVersionNumber: check.source_version_number,
        sourceFormat: check.source_format,
        targetFormat: check.target_format,
        finishedAt: check.finished_at,
        similarity: Number(check.similarity_percent),
        method: "demo",
        needsReview: check.needs_review,
        losses: own.filter((issue) => issue.kind === "loss").map((issue) => issue.message),
        defects: own.filter((issue) => issue.kind === "defect").map((issue) => issue.message),
      };
    });
    const measured = generated.filter((report) => report !== null);
    const measuredIds = new Set(measured.map((report) => report.jobId));
    const reports = [...measured, ...legacy.filter((report) => !measuredIds.has(report.jobId))];
    reports.sort(
      (a, b) => new Date(b.finishedAt ?? 0).getTime() - new Date(a.finishedAt ?? 0).getTime(),
    );
    res.json(reports);
  },
);

qualityRouter.post(
  "/teams/:teamId/models/:modelId/quality/:jobId/explanation",
  requireAuth,
  requireTeamRole("owner"),
  async (req, res) => {
    const path = await findResultPath(
      res.locals.team.id, readId(req.params.modelId), readId(req.params.jobId),
    );
    if (!path) throw new AppError(404, "Результат конвертации не найден");
    const report = await readStructuralReport(path);
    if (report?.visual?.status !== "done") throw new AppError(422, "Визуальное сравнение недоступно");
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ text: await explainVisualReport(path, report.visual) });
  },
);

qualityRouter.get(
  [
    "/teams/:teamId/models/:modelId/quality/:jobId/images/:side/:view",
    "/teams/:teamId/models/:modelId/quality/:jobId/textures/:side/:view",
  ],
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const modelId = readId(req.params.modelId);
    const jobId = readId(req.params.jobId);
    const side = req.params.side;
    const view = String(req.params.view);
    const texture = req.path.includes("/textures/");
    if (
      !["before", "after"].includes(String(side)) ||
      !(texture ? /^\d{1,3}$/ : /^[0-5]$/).test(view)
    )
      throw new AppError(404, "Изображение не найдено");
    const path = await findResultPath(res.locals.team.id, modelId, jobId);
    if (!path) throw new AppError(404, "Изображение не найдено");
    const report = await readStructuralReport(path);
    if (
      texture
        ? report?.upscale?.items[Number(view)]?.status !== "done"
        : report?.visual?.status !== "done"
    )
      throw new AppError(404, "Визуальное сравнение недоступно");
    res.setHeader("Cache-Control", "private, no-store");
    res.sendFile(
      absolutePath(
        posix.join(
          posix.dirname(path),
          texture ? "textures" : "images",
          `${side}-${Number(view)}.png`,
        ),
      ),
    );
  },
);
