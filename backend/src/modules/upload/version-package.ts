import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { db } from "../../db";
import { absolutePath, verifyStoredFile } from "../../storage";

interface InputFile {
  file_name: string;
  storage_path: string;
  checksum: string | null;
}

export async function listPackageFiles(versionId: number): Promise<InputFile[]> {
  const { rows } = await db.query<InputFile>(
    "SELECT file_name,storage_path,checksum FROM files WHERE version_id=$1 ORDER BY id",
    [versionId],
  );
  return rows;
}

export async function copyVersionPackage(
  input: string,
  versionId: number,
  files: InputFile[],
  canWork = () => true,
): Promise<string> {
  const { rows: textures } = await db.query<InputFile>(
    "SELECT file_name,storage_path,NULL AS checksum FROM textures WHERE version_id=$1 ORDER BY id",
    [versionId],
  );
  await mkdir(input);
  const names = new Set<string>();
  let inputPath = "";
  for (const file of [...files, ...textures]) {
    if (!canWork()) return "";
    const name = file.file_name.replace(/\\/g, "/");
    const target = resolve(input, name);
    const key = process.platform === "win32" ? target.toLowerCase() : target;
    if (!target.startsWith(input + sep) || name.includes(":"))
      throw new Error("Неверный путь исходного файла");
    if (names.has(key)) throw new Error("В пакете совпадают имена файлов");
    names.add(key);
    if (file.checksum) await verifyStoredFile(file.storage_path, file.checksum);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(absolutePath(file.storage_path), target);
    if (!inputPath) inputPath = target;
  }
  return inputPath;
}
