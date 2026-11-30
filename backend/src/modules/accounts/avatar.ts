import { createHash } from "node:crypto";
import sharp from "sharp";
import { logVisibleTo } from "../catalog/model-access";
import { db } from "../../db";
import { AppError } from "../../errors";

export const AVATAR_UPLOAD_LIMIT = 5 * 1024 * 1024;

export async function saveAvatar(userId: number, upload: Buffer | undefined): Promise<string> {
  if (!upload?.length) throw new AppError(400, "Выберите изображение");
  let image: Buffer;
  try {
    const input = sharp(upload, { limitInputPixels: 16_000_000 });
    const info = await input.metadata();
    if (!info.format || !["jpeg", "png", "webp"].includes(info.format) || (info.pages ?? 1) > 1 ||
        !info.width || !info.height || info.width > 4096 || info.height > 4096) {
      throw new Error();
    }
    image = await input.rotate().resize(256, 256, { fit: "cover", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
  } catch {
    throw new AppError(400, "Выберите статичное изображение JPEG, PNG или WebP до 4096 × 4096 пикселей");
  }
  const revision = createHash("sha256").update(image).digest("hex");
  await db.query(
    `INSERT INTO user_avatars(user_id,image,revision) VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE SET image = EXCLUDED.image, revision = EXCLUDED.revision`,
    [userId, image, revision],
  );
  return revision;
}

export async function avatarRevision(userId: number): Promise<string | null> {
  const result = await db.query<{ revision: string }>("SELECT revision FROM user_avatars WHERE user_id = $1", [userId]);
  return result.rows[0]?.revision ?? null;
}

export async function avatarImage(userId: number, teamId?: number, historyViewer: number | null = null): Promise<Buffer | undefined> {
  const result = await db.query<{ image: Buffer }>(
    `SELECT image FROM user_avatars WHERE user_id = $1 AND (
      $2::int IS NULL OR EXISTS (SELECT 1 FROM team_members WHERE team_id = $2 AND user_id = $1)
      OR ($3::int IS NOT NULL AND EXISTS (SELECT 1 FROM action_log l
        WHERE l.team_id = $2 AND l.user_id = $1 AND ${logVisibleTo("$3")})))`,
    [userId, teamId ?? null, historyViewer],
  );
  return result.rows[0]?.image;
}

export async function deleteAvatar(userId: number): Promise<void> {
  await db.query("DELETE FROM user_avatars WHERE user_id = $1", [userId]);
}
