import { request } from "@shared/api/http";

export interface QualityReport {
  jobId: number;
  sourceVersionNumber: number;
  sourceFormat: string;
  targetFormat: string;
  finishedAt: string | null;
  similarity: number | null;
  method: "demo" | "structure" | "visual";
  canExplainVisual?: boolean;
  visual?:
    | {
        status: "done";
        method: string;
        score: number;
        threshold: number;
        views: { name: string; score: number | null; index: number }[];
      }
    | { status: "unavailable"; message: string };
  before?: GeometrySummary;
  after?: GeometrySummary;
  needsReview: boolean;
  upscale?: {
    model: string;
    message?: string;
    items: {
      status: "done" | "skipped";
      width: number;
      height: number;
      outputWidth?: number;
      outputHeight?: number;
      reason?: string;
    }[];
  };
  losses: string[];
  defects: string[];
}

export interface GeometrySummary {
  vertices: number;
  triangles: number;
  meshes: number;
  size: number[];
  hasUv: boolean;
  hasTextures: boolean;
  hasSkeleton: boolean;
}

export function getQualityReports(teamId: number, modelId: number): Promise<QualityReport[]> {
  return request("GET", `/teams/${teamId}/models/${modelId}/quality`);
}

export function explainVisualReport(teamId: number, modelId: number, jobId: number) {
  return request<{ text: string }>(
    "POST", `/teams/${teamId}/models/${modelId}/quality/${jobId}/explanation`,
  );
}

export function getSourceReport(teamId: number, modelId: number, version: number) {
  return request<{ warnings: string[]; highlights: { boundary: number[]; zeroArea: number[] } } | { message: string }>(
    "GET", `/teams/${teamId}/models/${modelId}/quality/source/${version}`,
  );
}
