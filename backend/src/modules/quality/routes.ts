import { requireModelAccess } from "../catalog/model-access";
import { Router } from "express";
import { db } from "../../db";
import { AppError } from "../../errors";
import { requireAuth } from "../../middleware/auth";
import { requireTeamRole } from "../../middleware/team-access";
import { readId } from "../../validation";
import { orientVisualReport, readStructuralReport } from "./report";
import { getSourceReport } from "./source-report";
import { explainVisualReport } from "./visual-explanation";
import { posix } from "node:path";
import { absolutePath } from "../../storage";
import { comparisonViews } from "../../../../frontend/src/shared/model-orientation";
import sharp from "sharp";

export const qualityRouter = Router();

async function findResult(teamId: number, modelId: number, jobId: number) {
  const { rows } = await db.query<{ storage_path: string; front_z: number; orientation: string | null }>(
    `SELECT f.storage_path, v.front_z, v.orientation FROM files f JOIN conversion_jobs j ON j.id=f.job_id
     JOIN model_versions v ON v.id=j.version_id JOIN models m ON m.id=v.model_id
     WHERE j.id=$1 AND m.id=$2 AND m.team_id=$3 AND j.status='done' ORDER BY f.id LIMIT 1`,
    [jobId, modelId, teamId],
  );
  return rows[0];
}

qualityRouter.get(
  "/teams/:teamId/models/:modelId/quality/source/:versionNumber",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const modelId = readId(req.params.modelId);
    await requireModelAccess(res, modelId);
    const report = await getSourceReport(res.locals.team.id, modelId, readId(req.params.versionNumber));
    await requireModelAccess(res, modelId);
    res.json(report);
  },
);

qualityRouter.get(
  "/teams/:teamId/models/:modelId/quality",
  requireAuth,
  requireTeamRole("viewer"),
  async (req, res) => {
    const modelId = readId(req.params.modelId);
    const canExplainVisual = res.locals.team.role === "owner" && Boolean(process.env.OPENAI_API_KEY?.trim());

    await requireModelAccess(res, modelId);

    const structural = await db.query<{
      job_id: number;
      source_version_number: number;
      front_z: number;
      orientation: string | null;
      target_format: string;
      source_format: string;
      finished_at: Date;
      storage_path: string;
    }>(
      `SELECT j.id AS job_id, v.version_number AS source_version_number, v.front_z, v.orientation,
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
              visual: orientVisualReport(report.visual, row.front_z, row.orientation ?? undefined),
            }
          : null;
      }),
    );
    const reports = generated.filter((report) => report !== null);
    reports.sort(
      (a, b) => new Date(b.finishedAt ?? 0).getTime() - new Date(a.finishedAt ?? 0).getTime(),
    );
    await requireModelAccess(res, modelId);
    res.json(reports);
  },
);

qualityRouter.post(
  "/teams/:teamId/models/:modelId/quality/:jobId/explanation",
  requireAuth,
  requireTeamRole("owner"),
  async (req, res) => {
    await requireModelAccess(res, readId(req.params.modelId));
    const result = await findResult(
      res.locals.team.id, readId(req.params.modelId), readId(req.params.jobId),
    );
    if (!result) throw new AppError(404, "Результат конвертации не найден");
    const report = await readStructuralReport(result.storage_path);
    const visual = orientVisualReport(report?.visual, result.front_z, result.orientation ?? undefined);
    if (visual?.status !== "done") throw new AppError(422, "Визуальное сравнение недоступно");
    res.setHeader("Cache-Control", "private, no-store");
    const text = await explainVisualReport(result.storage_path, visual, result.front_z, result.orientation ?? undefined);
    await requireModelAccess(res, readId(req.params.modelId));
    res.json({ text });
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
    await requireModelAccess(res, readId(req.params.modelId));
    const result = await findResult(res.locals.team.id, modelId, jobId);
    if (!result) throw new AppError(404, "Изображение не найдено");
    const path = result.storage_path;
    const report = await readStructuralReport(path);
    if (
      texture
        ? report?.upscale?.items[Number(view)]?.status !== "done"
        : report?.visual?.status !== "done"
    )
      throw new AppError(404, "Визуальное сравнение недоступно");
    res.setHeader("Cache-Control", "private, no-store");
    const image = absolutePath(posix.join(posix.dirname(path), texture ? "textures" : "images", `${side}-${Number(view)}.png`));
    const angle = texture ? 0 : comparisonViews(result.orientation ?? undefined, result.front_z).find(item => item.index === Number(view))?.angle;
    if (angle) {
      res.type("png").send(await sharp(image).rotate(angle).png().toBuffer());
    } else {
      res.sendFile(image);
    }
  },
);
