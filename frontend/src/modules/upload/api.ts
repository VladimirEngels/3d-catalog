import { ApiError, request } from "@shared/api/http";
import type { ModelFormat, ModelVisibility } from "@modules/catalog/api";

export interface DuplicateModel {
  id: number;
  name: string;
  authorName: string;
  createdAt: string;
  format: string;
  triangles: number;
  hasPreview: boolean;
}

export class DuplicateModelError extends ApiError {
  duplicate: DuplicateModel;

  constructor(message: string, duplicate: DuplicateModel) {
    super(409, message);
    this.duplicate = duplicate;
  }
}

function sendForm<T>(
  url: string,
  form: FormData,
  onProgress: (percent: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.responseType = "json";

    xhr.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    });

    xhr.addEventListener("load", () => {
      const data = xhr.response ?? {};
      if (xhr.status === 201) {
        resolve(data);
      } else if (xhr.status === 401) {
        location.href = "/pages/login.html";
      } else if (xhr.status === 409 && data.duplicate) {
        reject(new DuplicateModelError(data.error, data.duplicate));
      } else {
        reject(
          new ApiError(xhr.status, data.error ?? "Не удалось загрузить файл. Попробуйте ещё раз"),
        );
      }
    });
    xhr.addEventListener("error", () =>
      reject(new ApiError(0, "Не удалось связаться с сервером. Проверьте подключение")),
    );

    xhr.send(form);
  });
}

export interface UploadFields {
  visibility: ModelVisibility;
  name: string;
  description: string;
  comment?: string;
  tags: string;
  collectionIds: number[];
}

export interface UploadAnalysis {
  format: ModelFormat;
  orientation: string;
  mainFile: string;
  triangles: number;
  vertices: number;
  materials: number;
  textures: number;
  hasSkeleton: boolean;
  hasAnimations?: boolean;
  size: number[];
}

export function inspectUpload(teamId: number, file: File, signal: AbortSignal): Promise<UploadAnalysis> {
  const form = new FormData();
  form.append("file", file);
  return request("POST", `/teams/${teamId}/models/inspect-upload`, form, signal);
}

export function getWorkspaceTags(teamId: number): Promise<string[]> {
  return request("GET", `/teams/${teamId}/model-tags`);
}

export function uploadModel(
  teamId: number,
  file: File,
  fields: UploadFields,
  onProgress: (percent: number) => void,
): Promise<{ modelId: number; versionId: number; textureCount: number }> {
  const form = new FormData();
  form.append("name", fields.name);
  form.append("visibility", fields.visibility);
  form.append("description", fields.description);
  if (fields.comment) form.append("comment", fields.comment);
  form.append("tags", fields.tags);
  for (const id of fields.collectionIds) form.append("collectionIds", String(id));
  form.append("file", file);
  return sendForm(`/api/teams/${teamId}/models`, form, onProgress);
}

export function uploadVersion(
  teamId: number,
  modelId: number,
  file: File,
  comment: string,
  makeCurrent: boolean,
  onProgress: (percent: number) => void,
): Promise<{ versionId: number; versionNumber: number }> {
  const form = new FormData();
  form.append("comment", comment);
  form.append("makeCurrent", String(makeCurrent));
  form.append("file", file);
  return sendForm(`/api/teams/${teamId}/models/${modelId}/versions`, form, onProgress);
}
