import { request } from "@shared/api/http";

export type TargetFormat = "OBJ" | "GLB" | "STL" | "PLY";
export type JobStatus = "queued" | "running" | "done" | "failed";

export interface ConversionResult {
  created: number[];
  skipped: { name: string; reason: string }[];
}

export interface Job {
  id: number;
  modelId: number;
  modelName: string;
  sourceVersionId: number;
  sourceVersionNumber: number;
  hasPreview: boolean;
  sourceFormat: string;
  targetFormat: string;
  upscaleTextures: boolean;
  status: JobStatus;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  quality: number | null;
  needsReview: boolean | null;
  resultFileId: number | null;
  jobsBefore: number;
  warnings: string[];
}

export interface JobsResponse {
  items: Job[];
  page: number;
  pageSize: number;
  total: number;
  counts: { all: number; active: number; done: number; failed: number };
}

export function createConversions(
  teamId: number,
  modelIds: number[],
  targetFormat: TargetFormat,
  upscaleTextures: boolean,
  versionId?: number,
  comment?: string,
): Promise<ConversionResult> {
  return request("POST", `/teams/${teamId}/conversions`, {
    modelIds,
    targetFormat,
    upscaleTextures,
    versionId,
    comment,
  });
}

export function getJobs(teamId: number, status: string, page: number, filters: URLSearchParams): Promise<JobsResponse> {
  const params = new URLSearchParams(filters);
  params.set("status", status);
  params.set("page", String(page));
  return request("GET", `/teams/${teamId}/jobs?${params}`);
}

export function cancelJob(teamId: number, jobId: number): Promise<void> {
  return request("DELETE", `/teams/${teamId}/jobs/${jobId}`);
}
