import { db } from "../../db";
import { AppError } from "../../errors";

const choices = {
  theme: ["light", "dark", "system"],
  scale: [90, 100, 110, 125, 150],
  menu: ["left", "right"],
  tiles: ["small", "medium", "large"],
  catalogView: ["grid", "table"],
  motion: ["on", "off", "system"],
  palette: ["default", "ocean", "graphite", "plum", "rust", "custom"],
} as const;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function saveAppearance(userId: number, value: unknown): Promise<void> {
  const invalid = () => new AppError(400, "Неверные настройки оформления");
  if (!record(value) || !Object.keys(value).length) throw invalid();

  for (const [key, setting] of Object.entries(value)) {
    if (key === "customColors") {
      if (!record(setting) || Object.keys(setting).length !== 3 ||
        !["accent", "menu", "highlight"].every(color => typeof setting[color] === "string" && /^#[\da-f]{6}$/i.test(setting[color]))) {
        throw invalid();
      }
    } else if (!Object.hasOwn(choices, key) ||
      !(choices[key as keyof typeof choices] as readonly unknown[]).includes(setting)) {
      throw invalid();
    }
  }

  await db.query("UPDATE users SET appearance = COALESCE(appearance, '{}'::jsonb) || $2::jsonb WHERE id = $1",
    [userId, JSON.stringify(value)]);
}
