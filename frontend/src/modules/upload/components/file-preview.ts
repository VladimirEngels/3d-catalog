import type { ModelView } from "@modules/catalog/api";
import type { UploadAnalysis } from "../api";

// The server supports larger archives. Keep the browser's decompression allocation bounded.
const MAX_PREVIEW_BYTES = 128 * 1024 * 1024;

export async function prepareFilePreview(file: File, analysis: UploadAnalysis, signal: AbortSignal) {
  const assets: ModelView["assets"] = [];
  const release = () => assets.forEach((asset) => URL.revokeObjectURL(asset.url));
  try {
    if (file.name.toLowerCase().endsWith(".zip")) {
      const { unzip } = await import("fflate");
      const bytes = new Uint8Array(await file.arrayBuffer());
      signal.throwIfAborted();
      const files = await new Promise<Record<string, Uint8Array<ArrayBuffer>>>((resolve, reject) => {
        let total = 0;
        let tooLarge = false;
        const stop = unzip(bytes, { filter: (entry) => {
          if (entry.name.endsWith("/") || entry.name.startsWith("__MACOSX/")) return false;
          total += entry.originalSize;
          if (total > MAX_PREVIEW_BYTES) tooLarge = true;
          return !tooLarge;
        } }, (error, result) => {
          signal.removeEventListener("abort", abort);
          if (tooLarge) reject(new Error("Архив слишком большой для предпросмотра в браузере"));
          else if (error) reject(new Error("Не удалось распаковать ZIP для предпросмотра"));
          else resolve(result as Record<string, Uint8Array<ArrayBuffer>>);
        });
        function abort(): void { stop(); reject(signal.reason); }
        signal.addEventListener("abort", abort, { once: true });
      });
      signal.throwIfAborted();
      for (const [name, buffer] of Object.entries(files)) {
        const suffix = name.toLowerCase().split(".").pop();
        const mime = suffix === "png" ? "image/png" : suffix === "jpg" || suffix === "jpeg" ? "image/jpeg" : "";
        assets.push({ name, url: URL.createObjectURL(new Blob([buffer], { type: mime })) });
      }
    } else {
      assets.push({ name: analysis.mainFile, url: URL.createObjectURL(file) });
    }
    const main = assets.find((asset) => asset.name === analysis.mainFile);
    if (!main) throw new Error("В архиве не удалось найти модель для предпросмотра");
    return { view: { format: analysis.format, mainUrl: main.url, assets }, release };
  } catch (error) {
    release();
    throw error;
  }
}
