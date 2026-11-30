import { Router, type Response } from "express";
import { requireAuth, requireSystemAdmin, SESSION_COOKIE } from "../../middleware/auth";
import { findUserBySession } from "./repository";
import * as service from "./service";
import { limitLogin } from "./login-limit";
import multer from "multer";
import { AppError } from "../../errors";
import { db } from "../../db";
import { readId, readText } from "../../validation";
import { saveAppearance } from "./appearance";
import { requireTeamRole } from "../../middleware/team-access";
import { AVATAR_UPLOAD_LIMIT, avatarImage, deleteAvatar, saveAvatar } from "./avatar";
import { provisionDemoCatalog } from "./demo-catalog";

export const accountsRouter = Router();

const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: service.SESSION_LIFETIME_MS });
}

async function sendMe(res: Response, token: string, status: number): Promise<void> {
  const user = await findUserBySession(service.hashToken(token));
  res.status(status).json(await service.getMe(user!));
}

accountsRouter.post("/auth/register", async (req, res) => {
  const { email, password, name } = req.body ?? {};
  const token = await service.register(email, password, name);
  if (process.env.DEMO_CATALOG === "1") {
    const user = await findUserBySession(service.hashToken(token));
    if (user) await provisionDemoCatalog(user);
  }
  setSessionCookie(res, token);
  await sendMe(res, token, 201);
});

accountsRouter.post("/auth/login", limitLogin, async (req, res) => {
  const { email, password } = req.body ?? {};
  const token = await service.login(email, password);
  setSessionCookie(res, token);
  await sendMe(res, token, 200);
});

accountsRouter.post("/auth/logout", async (req, res) => {
  const token: unknown = req.cookies[SESSION_COOKIE];
  if (typeof token === "string") {
    await service.logout(token);
  }
  res.clearCookie(SESSION_COOKIE, cookieOptions);
  res.status(204).end();
});

accountsRouter.post("/auth/change-password", requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  const token = await service.changePassword(res.locals.user.id, currentPassword, newPassword);
  setSessionCookie(res, token);
  res.status(204).end();
});

accountsRouter.get("/appearance/bootstrap.js", async (req, res) => {
  const token: unknown = req.cookies[SESSION_COOKIE];
  const user = typeof token === "string" ? await findUserBySession(service.hashToken(token)) : undefined;
  res.set({ "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff" });
  const appearance = JSON.stringify(user?.appearance ?? null).replace(/</g, "\\u003c");
  res.type("application/javascript").send(`window.siteSettings.bindAccount(${user?.id ?? "null"}, ${appearance});`);
});

accountsRouter.patch("/me/appearance", requireAuth, async (req, res) => {
  const id = res.locals.user.id;
  if (req.body?.accountId !== id) throw new AppError(409, "Учётная запись изменилась. Обновите страницу.");
  await saveAppearance(id, req.body?.changes);
  res.status(204).end();
});

accountsRouter.get("/me", requireAuth, async (_req, res) => {
  res.json(await service.getMe(res.locals.user));
});

accountsRouter.patch("/me", requireAuth, async (req, res) => {
  const name = readText(req.body?.name).trim();
  if (!name || name.length > 100) throw new AppError(400, "Укажите имя длиной до 100 символов");
  await db.query("UPDATE users SET name = $1 WHERE id = $2", [name, res.locals.user.id]);
  res.json({ name });
});

const avatarUpload = multer({ limits: { fileSize: AVATAR_UPLOAD_LIMIT, files: 1, fields: 0, parts: 2 } }).single("avatar");
accountsRouter.put("/me/avatar", requireAuth, (req, res, next) => {
  avatarUpload(req, res, (error) => {
    next(error instanceof multer.MulterError ? new AppError(400, "Загрузите одно изображение размером до 5 МБ") : error);
  });
}, async (req, res) => {
  res.json({ avatarRevision: await saveAvatar(res.locals.user.id, req.file?.buffer) });
});
accountsRouter.delete("/me/avatar", requireAuth, async (_req, res) => {
  await deleteAvatar(res.locals.user.id);
  res.status(204).end();
});
function sendAvatar(res: Response, image: Buffer | undefined): void {
  res.set("Cache-Control", "private, no-store");
  if (!image) throw new AppError(404, "Фото не найдено");
  res.set("X-Content-Type-Options", "nosniff").type("image/webp").send(image);
}
accountsRouter.get("/me/avatar", requireAuth, async (_req, res) => {
  sendAvatar(res, await avatarImage(res.locals.user.id));
});
accountsRouter.get("/teams/:teamId/avatars/:userId", requireAuth, requireTeamRole("viewer"), async (req, res) => {
  sendAvatar(res, await avatarImage(readId(req.params.userId), res.locals.team.id,
    res.locals.team.role === "owner" ? res.locals.user.id : null));
});

accountsRouter.get("/admin/users/:userId/avatar", requireAuth, requireSystemAdmin, async (req, res) => {
  sendAvatar(res, await avatarImage(readId(req.params.userId)));
});
