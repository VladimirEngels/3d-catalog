import { Router, type Response } from "express";
import type { PoolClient } from "pg";
import { db, transaction } from "../../db";
import { AppError } from "../../errors";
import { requireAuth } from "../../middleware/auth";
import { checkTeamRole, requireTeamRole } from "../../middleware/team-access";
import { readId, readText } from "../../validation";
import { modelVisibleTo } from "./model-access";
import { lockTeam } from "../accounts/team-repository";

export const collectionRouter = Router();
const endpoint = "/teams/:teamId/collections";
const individual = endpoint + "/:collectionId";
type Visibility = "shared" | "private";

interface CollectionRow {
  id: number;
  name: string;
  visibility: Visibility;
  creator_id: number | null;
  created_at: Date;
  model_count: string;
  preview_models: number[];
}

const fields = `c.id, c.name, c.visibility, c.creator_id, c.created_at,
  (SELECT count(*) FROM collection_models cm JOIN models m ON m.id = cm.model_id
    WHERE cm.collection_id = c.id AND m.team_id = c.team_id AND ${modelVisibleTo("m", "$2")}) AS model_count,
  ARRAY(SELECT cm.model_id FROM collection_models cm
    JOIN models m ON m.id = cm.model_id AND m.team_id = c.team_id
    JOIN LATERAL (
      SELECT preview_path FROM model_versions WHERE model_id = cm.model_id
      ORDER BY is_current DESC, version_number DESC LIMIT 1
    ) v ON v.preview_path IS NOT NULL
    WHERE cm.collection_id = c.id AND ${modelVisibleTo("m", "$2")}
    ORDER BY cm.added_at DESC, cm.id DESC LIMIT 3) AS preview_models`;

function visibleTo(alias: string, userParameter: string): string {
  return `(${alias}.visibility = 'shared' OR ${alias}.creator_id = ${userParameter})`;
}

function readVisibility(value: unknown): Visibility {
  if (value === "shared" || value === "private") return value;
  throw new AppError(400, "Выберите личную или общую коллекцию");
}

async function readUniqueName(
  client: PoolClient, teamId: number, value: unknown, visibility: Visibility,
  userId: number, ownId: number | null,
): Promise<string> {
  const name = readText(value).trim();
  if (!name || name.length > 100) throw new AppError(400, "Укажите название коллекции длиной до 100 символов");
  const same = await client.query(
    `SELECT 1 FROM collections WHERE team_id = $1 AND lower(name) = lower($2)
     AND visibility = $3 AND ($3 = 'shared' OR creator_id = $4) AND id IS DISTINCT FROM $5`,
    [teamId, name, visibility, userId, ownId],
  );
  if (same.rows.length) throw new AppError(409, "Коллекция с таким названием уже есть");
  return name;
}

function canManageShared(res: Response): boolean { return res.locals.team.role !== "viewer"; }

function asCollection(row: CollectionRow, res: Response) {
  const creator = row.creator_id === res.locals.user.id;
  return {
    id: row.id, name: row.name, visibility: row.visibility, createdAt: row.created_at,
    modelCount: Number(row.model_count), previewModels: row.preview_models,
    canManage: row.visibility === "private" ? creator : canManageShared(res),
    canChangeVisibility: creator && canManageShared(res),
  };
}

async function getEditable(client: PoolClient, res: Response, value: unknown) {
  const { rows } = await client.query<Pick<CollectionRow, "id" | "name" | "visibility" | "creator_id">>(
    `SELECT id, name, visibility, creator_id FROM collections c
     WHERE c.id = $1 AND c.team_id = $2 AND ${visibleTo("c", "$3")} FOR UPDATE`,
    [readId(value), res.locals.team.id, res.locals.user.id],
  );
  const collection = rows[0];
  if (!collection) throw new AppError(404, "Коллекция не найдена");
  if (collection.visibility === "shared" && !canManageShared(res)) {
    throw new AppError(403, "Для этого действия не хватает прав");
  }
  return collection;
}

async function logShared(
  client: PoolClient, res: Response, visibility: Visibility, action: "create" | "update" | "delete", details: string,
): Promise<void> {
  if (visibility === "private") return;
  await client.query("INSERT INTO action_log (user_id, team_id, action, details) VALUES ($1, $2, $3, $4)",
    [res.locals.user.id, res.locals.team.id, action, details]);
}

collectionRouter.use(endpoint, (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

collectionRouter.get(endpoint, requireAuth, requireTeamRole("viewer"), async (_req, res) => {
  const { rows } = await db.query<CollectionRow>(
    `SELECT ${fields} FROM collections c WHERE c.team_id = $1 AND ${visibleTo("c", "$2")} ORDER BY lower(c.name), c.id`,
    [res.locals.team.id, res.locals.user.id],
  );
  res.json(rows.map((row) => asCollection(row, res)));
});

collectionRouter.get(individual, requireAuth, requireTeamRole("viewer"), async (req, res) => {
  const { rows } = await db.query<CollectionRow>(
    `SELECT ${fields} FROM collections c WHERE c.team_id = $1 AND ${visibleTo("c", "$2")} AND c.id = $3`,
    [res.locals.team.id, res.locals.user.id, readId(req.params.collectionId)],
  );
  if (!rows[0]) throw new AppError(404, "Коллекция не найдена");
  res.json(asCollection(rows[0], res));
});

collectionRouter.post(endpoint, requireAuth, requireTeamRole("viewer"), async (req, res) => {
  const visibility = readVisibility(req.body?.visibility ?? "shared");
  if (visibility === "shared" && !canManageShared(res)) {
    throw new AppError(403, "Для создания общей коллекции не хватает прав");
  }
  const teamId = res.locals.team.id;
  const userId = res.locals.user.id;
  const collection = await transaction(async (client) => {
    await lockTeam(client, teamId);
    res.locals.team.role = await checkTeamRole(teamId, userId, "viewer", client);
    if (visibility === "shared" && !canManageShared(res)) throw new AppError(403, "Для создания общей коллекции не хватает прав");
    const name = await readUniqueName(client, teamId, req.body?.name, visibility, userId, null);
    const { rows } = await client.query<{ id: number }>(
      "INSERT INTO collections (team_id, name, visibility, creator_id) VALUES ($1, $2, $3, $4) RETURNING id",
      [teamId, name, visibility, userId],
    );
    await logShared(client, res, visibility, "create", "Создана общая коллекция");
    return { id: rows[0].id, name, visibility };
  });
  res.status(201).json(collection);
});

collectionRouter.patch(individual, requireAuth, requireTeamRole("viewer"), async (req, res) => {
  const teamId = res.locals.team.id;
  const userId = res.locals.user.id;
  await transaction(async (client) => {
    await lockTeam(client, teamId);
    res.locals.team.role = await checkTeamRole(teamId, userId, "viewer", client);
    const collection = await getEditable(client, res, req.params.collectionId);
    const visibility = req.body?.visibility === undefined ? collection.visibility : readVisibility(req.body.visibility);
    if (visibility !== collection.visibility && (collection.creator_id !== userId || !canManageShared(res))) {
      throw new AppError(403, "Изменить видимость может создатель с правом управления общими коллекциями");
    }
    const name = await readUniqueName(client, teamId, req.body?.name ?? collection.name, visibility, userId, collection.id);
    if (collection.visibility === "private" && visibility === "shared") {
      const predicate = "cm.collection_id = $1 AND cm.model_id = m.id AND m.visibility = 'private'";
      if (req.body?.removePrivateModels === true) {
        await client.query(`DELETE FROM collection_models cm USING models m WHERE ${predicate}`, [collection.id]);
      } else {
        const personal = await client.query(`SELECT 1 FROM collection_models cm JOIN models m ON cm.model_id = m.id
          WHERE ${predicate} LIMIT 1`, [collection.id]);
        if (personal.rowCount) throw new AppError(409, "Исключите личные модели, чтобы открыть коллекцию", { privateModels: true });
      }
    }
    await client.query("UPDATE collections SET name = $1, visibility = $2 WHERE id = $3", [name, visibility, collection.id]);
    if (visibility === collection.visibility && name !== collection.name) {
      await logShared(client, res, visibility, "update", "Переименована общая коллекция");
    }
  });
  res.status(204).end();
});

collectionRouter.delete(individual, requireAuth, requireTeamRole("viewer"), async (req, res) => {
  await transaction(async (client) => {
    await lockTeam(client, res.locals.team.id);
    res.locals.team.role = await checkTeamRole(res.locals.team.id, res.locals.user.id, "viewer", client);
    const collection = await getEditable(client, res, req.params.collectionId);
    await client.query("DELETE FROM collections WHERE id = $1", [collection.id]);
    await logShared(client, res, collection.visibility, "delete", "Удалена общая коллекция");
  });
  res.status(204).end();
});

collectionRouter.post(individual + "/models", requireAuth, requireTeamRole("viewer"), async (req, res) => {
  await transaction(async (client) => {
    await lockTeam(client, res.locals.team.id);
    res.locals.team.role = await checkTeamRole(res.locals.team.id, res.locals.user.id, "viewer", client);
    const collection = await getEditable(client, res, req.params.collectionId);
    const value: unknown = req.body?.modelIds;
    if (!Array.isArray(value) || value.length === 0 || value.length > 500) {
      throw new AppError(400, "Укажите модели для добавления");
    }
    const modelIds = [...new Set(value.map(readId))];
    const found = await client.query<{ visibility: Visibility }>(
      `SELECT visibility FROM models m WHERE m.id = ANY($1) AND m.team_id = $2 AND ${modelVisibleTo("m", "$3")}`,
      [modelIds, res.locals.team.id, res.locals.user.id]);
    if (found.rows.length !== modelIds.length) throw new AppError(404, "Модель не найдена");
    if (collection.visibility === "shared" && found.rows.some((model) => model.visibility === "private")) {
      throw new AppError(409, "Личные модели можно добавить только в личную коллекцию");
    }
    const added = await client.query(
      `INSERT INTO collection_models (collection_id, model_id) SELECT $1, unnest($2::int[])
       ON CONFLICT (collection_id, model_id) DO NOTHING`,
      [collection.id, modelIds],
    );
    if (added.rowCount) await logShared(client, res, collection.visibility, "update",
      `В общую коллекцию добавлено моделей: ${added.rowCount}`);
  });
  res.status(204).end();
});

collectionRouter.delete(individual + "/models/:modelId", requireAuth, requireTeamRole("viewer"), async (req, res) => {
  await transaction(async (client) => {
    await lockTeam(client, res.locals.team.id);
    res.locals.team.role = await checkTeamRole(res.locals.team.id, res.locals.user.id, "viewer", client);
    const collection = await getEditable(client, res, req.params.collectionId);
    const result = await client.query(
      `DELETE FROM collection_models cm USING models m WHERE cm.collection_id = $1 AND cm.model_id = $2
       AND m.id = cm.model_id AND m.team_id = $3 AND ${modelVisibleTo("m", "$4")}`,
      [collection.id, readId(req.params.modelId), res.locals.team.id, res.locals.user.id]);
    if (!result.rowCount) throw new AppError(404, "Этой модели нет в коллекции");
    await logShared(client, res, collection.visibility, "update", "Модель убрана из общей коллекции");
  });
  res.status(204).end();
});
