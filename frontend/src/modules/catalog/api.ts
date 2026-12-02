import { request } from "@shared/api/http";

export type ModelFormat = "OBJ" | "STL" | "PLY" | "GLTF" | "GLB";
export type CatalogSort = "new" | "name" | "size" | "quality" | "triangles";

export type ModelVisibility = "shared" | "private";

export interface CatalogFilters {
  visibility: ModelVisibility | "";
  query: string;
  formats: ModelFormat[];
  scope: "" | "source";
  skeleton: "" | "1" | "0";
  textures: "" | "1" | "0";
  minTriangles: string;
  maxTriangles: string;
  quality: "" | "good" | "review" | "scored" | "unscored";
  minQuality: string;
  maxQuality: string;
  from: string;
  to: string;
  tz: string;
  tags: string[];
  tagMode: "" | "any";
  author: string;
  collection: string;
  days: string;
  sort: CatalogSort;
}

export interface CatalogItem {
  visibility: ModelVisibility;
  id: number;
  name: string;
  authorName: string;
  createdAt: string;
  format: ModelFormat;
  triangles: number;
  hasPreview: boolean;
  hasSkeleton: boolean;
  hasTextures: boolean;
  sizeBytes: number;
  quality: number | null;
  tags: string[];
}

export interface CatalogResponse {
  items: CatalogItem[];
  found: number;
  pageSize: number;
  teamTotal: number;
  facets: {
    withSkeleton: number;
    withTextures: number;
    formats: Partial<Record<ModelFormat, number>>;
    authors: { id: number; name: string }[];
    tags: string[];
  };
}

export interface ModelView {
  format: ModelFormat;
  mainUrl: string;
  assets: { name: string; url: string }[];
  archive?: boolean;
  frontZ?: number;
  orientation?: string | null;
}

export function catalogParams(filters: CatalogFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.visibility) params.set("visibility", filters.visibility);
  if (filters.sort !== "new") params.set("sort", filters.sort);
  if (filters.query.trim() !== "") params.set("q", filters.query.trim());
  if (filters.formats.length > 0) params.set("formats", filters.formats.join(","));
  for (const key of ["scope", "skeleton", "textures", "minTriangles", "maxTriangles",
    "quality", "minQuality", "maxQuality", "from", "to", "author", "collection", "days", "tagMode"] as const) {
    if (filters[key]) params.set(key, filters[key]);
  }
  if (filters.from || filters.to) params.set("tz", filters.tz);
  for (const tag of filters.tags) params.append("tag", tag);
  return params;
}

export function getModels(teamId: number, filters: CatalogFilters, page: number): Promise<CatalogResponse> {
  const params = catalogParams(filters);
  params.set("page", String(page));
  return request("GET", `/teams/${teamId}/models?${params}`);
}

export function getModelView(teamId: number, modelId: number, versionId?: number): Promise<ModelView & { versionId: number; frontZ: number }> {
  const version = versionId === undefined ? "" : `?version=${versionId}`;
  return request("GET", `/teams/${teamId}/models/${modelId}/view${version}`);
}

export type CollectionVisibility = "shared" | "private";

export interface Collection {
  id: number;
  name: string;
  modelCount: number;
  previewModels: number[];
  visibility: CollectionVisibility;
  createdAt: string;
  canManage: boolean;
  canChangeVisibility: boolean;
}

export function getCollections(teamId: number): Promise<Collection[]> {
  return request("GET", `/teams/${teamId}/collections`);
}

export function createCollection(
  teamId: number,
  name: string,
  visibility: CollectionVisibility,
): Promise<{ id: number; name: string }> {
  return request("POST", `/teams/${teamId}/collections`, { name, visibility });
}

export function setCollectionVisibility(teamId: number, id: number, visibility: CollectionVisibility, removePrivateModels = false): Promise<void> {
  return request("PATCH", `/teams/${teamId}/collections/${id}`, { visibility, removePrivateModels });
}

export function renameCollection(
  teamId: number,
  collectionId: number,
  name: string,
): Promise<void> {
  return request("PATCH", `/teams/${teamId}/collections/${collectionId}`, { name });
}

export function deleteCollection(teamId: number, collectionId: number): Promise<void> {
  return request("DELETE", `/teams/${teamId}/collections/${collectionId}`);
}

export function addModelsToCollection(
  teamId: number,
  collectionId: number,
  modelIds: number[],
): Promise<void> {
  return request("POST", `/teams/${teamId}/collections/${collectionId}/models`, { modelIds });
}

export function removeModelFromCollection(
  teamId: number,
  collectionId: number,
  modelId: number,
): Promise<void> {
  return request("DELETE", `/teams/${teamId}/collections/${collectionId}/models/${modelId}`);
}

export function previewUrl(teamId: number, modelId: number): string {
  return `/api/teams/${teamId}/models/${modelId}/preview`;
}

export function savePreview(teamId: number, modelId: number, image: Blob, versionId: number, expectedFrontZ: number, frontZ: number): Promise<void> {
  const form = new FormData();
  form.append("preview", image, "preview.png");
  form.append("versionId", String(versionId));
  form.append("expectedFrontZ", String(expectedFrontZ));
  form.append("frontZ", String(frontZ));
  return request("POST", `/teams/${teamId}/models/${modelId}/preview`, form);
}

export interface ModelFile {
  id: number;
  name: string;
  format: ModelFormat;
  sizeBytes: number;
  converted: boolean;
  comment?: string | null;
  jobId: number | null;
  sourceVersionNumber: number;
  sourceFormat: ModelFormat;
  initiator: import("@shared/ui/avatar").AccountIdentity | null;
  similarity: number | null;
  createdAt: string;
}

export interface ModelTexture {
  id: number;
  name: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ModelVersion {
  id: number;
  number: number;
  frontZ: number;
  orientation: string | null;
  comment: string | null;
  canRemove: boolean;
  uploader: import("@shared/ui/avatar").AccountIdentity | null;
  format: ModelFormat;
  triangles: number;
  sizeBytes: number;
  createdAt: string;
}

export interface ModelCard {
  visibility: ModelVisibility;
  canChangeVisibility: boolean;
  id: number;
  name: string;
  description: string | null;
  authorName: string;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
  tags: { name: string; isAuto: boolean }[];
  collections: { id: number; name: string; visibility: CollectionVisibility }[];
  catalogSize: [number, number, number];
  currentVersionId: number;
  currentVersionNumber: number;
  nextVersionNumber: number;
  current: {
    versionId: number;
    versionNumber: number;
    format: ModelFormat;
    triangles: number;
    vertices: number;
    hasSkeleton: boolean;
    size: [number, number, number];
    sizeBytes: number;
    hasPreview: boolean;
    materials: string[];
  };
  files: ModelFile[];
  textures: ModelTexture[];
  versions: ModelVersion[];
}

export function getModel(teamId: number, modelId: number, versionId?: number): Promise<ModelCard> {
  return request("GET", `/teams/${teamId}/models/${modelId}${versionId ? `?version=${versionId}` : ""}`);
}

export function deleteConversionResult(teamId: number, modelId: number, jobId: number): Promise<void> {
  return request("DELETE", `/teams/${teamId}/models/${modelId}/results/${jobId}`);
}

export function getVersionDeletion(teamId: number, modelId: number, versionId: number): Promise<{ conversionCount: number; reportCount: number }> {
  return request("GET", `/teams/${teamId}/models/${modelId}/versions/${versionId}/deletion`);
}

export function deleteVersion(teamId: number, modelId: number, versionId: number, reason: string, conversionCount: number): Promise<void> {
  return request("DELETE", `/teams/${teamId}/models/${modelId}/versions/${versionId}`, { confirm: true, reason, conversionCount });
}

export function updateVersion(teamId: number, modelId: number, versionId: number, data: { makeCurrent: true; reason?: string } | { comment: string }): Promise<void> {
  return request("PATCH", `/teams/${teamId}/models/${modelId}/versions/${versionId}`, data);
}

export function updateModel(
  teamId: number,
  modelId: number,
  changes: { name: string; description: string; tags: string[]; collectionIds?: number[];
    visibility?: ModelVisibility; previousVisibility?: ModelVisibility; confirmVisibility?: boolean },
): Promise<Pick<ModelCard, "name" | "description" | "tags" | "collections" | "visibility">> {
  return request("PATCH", `/teams/${teamId}/models/${modelId}`, changes);
}

export function deleteModel(teamId: number, modelId: number): Promise<void> {
  return request("DELETE", `/teams/${teamId}/models/${modelId}`);
}

export function fileDownloadUrl(teamId: number, modelId: number, fileId: number): string {
  return `/api/teams/${teamId}/models/${modelId}/files/${fileId}/download`;
}

export function versionDownloadUrl(teamId: number, modelId: number, versionId: number): string {
  return `/api/teams/${teamId}/models/${modelId}/versions/${versionId}/download`;
}
