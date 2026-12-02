import { request } from "@shared/api/http";
import type { JobStatus } from "@shared/api/types";
import type { AccountIdentity } from "@shared/ui/avatar";

export interface LogItem {
  id: number;
  createdAt: string;
  action: string;
  details: string | null;
  modelId: number | null;
  modelName: string | null;
  currentModelName: string | null;
  versionNumber: number | null;
  userName: string;
  userId: number;
  avatarRevision?: string | null;
}

export interface LogResponse {
  items: LogItem[];
  total: number;
  page: number;
  pageSize: number;
  authors: { id: number; name: string }[];
}

export interface LogFilters {
  user: string;
  action: string;
  days: string;
  query: string;
  from?: string;
  to?: string;
  tz?: string;
}

export function getTeamLog(
  teamId: number,
  filters: LogFilters,
  page: number,
): Promise<LogResponse> {
  const params = new URLSearchParams({ page: String(page) });
  if (filters.user !== "") params.set("user", filters.user);
  if (filters.action !== "") params.set("action", filters.action);
  if (filters.days !== "") params.set("days", filters.days);
  for (const key of ["from", "to", "tz"] as const) if (filters[key]) params.set(key, filters[key]);
  if (filters.query.trim() !== "") params.set("q", filters.query.trim());
  return request("GET", `/teams/${teamId}/log?${params}`);
}

export interface DayCount {
  day: string;
  count: number;
}

export interface WorkspaceAnalytics {
  models: number;
  newModels: number;
  members: number;
  newMembers: number;
  activity: (AccountIdentity & { models: number; jobs: number })[];
  storage: { source: number; result: number; textures: number };
}

export interface ConversionAnalytics {
  status: Record<JobStatus, number>;
  buckets: { from: string; to: string; count: number; status: Record<JobStatus, number> }[];
  dayCount: number;
  activeDays: number;
  peak: number;
  formats: { format: string; count: number }[];
  errors: { code: string; reason: string; count: number }[];
  quality: { average: number | null; scored: number; unscored: number; low: number; good: number; threshold: number };
}

export interface ResourceModel {
  id: number;
  name: string;
  authorName: string;
  hasPreview: boolean;
  format: string | null;
  triangles: number;
  sizeBytes: number;
}

export type AnalyticsSections = { workspace: WorkspaceAnalytics; conversions: ConversionAnalytics; resources: ResourceModel[] };

export function getAnalytics<K extends keyof AnalyticsSections>(
  teamId: number, section: K, params: URLSearchParams, signal?: AbortSignal,
): Promise<AnalyticsSections[K]> {
  return request("GET", `/teams/${teamId}/analytics/${section}?${params}`, undefined, signal);
}

export interface SystemStats {
  users: number;
  newUsers: number;
  teams: number;
  newTeams: number;
  diskBytes: number;
  models: number;
  jobs: number;
  doneJobs: number;
  errors: { reason: string; count: number }[];
  queue: { queued: number; running: number; oldestSeconds: number | null; worker: boolean };
  storageAvailable: boolean;
  storageTeams: { name: string; bytes: number }[];
  failedJobs: number;
  jobsByDay: DayCount[];
}

export interface AdminUser {
  id: number;
  name: string;
  email: string;
  isAdmin: boolean;
  isBlocked: boolean;
  createdAt: string;
  teamCount: number;
  lastLogin: string | null;
  avatarRevision: string | null;
}

export interface AdminTeam {
  id: number;
  name: string;
  isBlocked: boolean;
  createdAt: string;
  ownerEmails: string[];
  ownerNames: string[];
  memberCount: number;
  modelCount: number;
  diskBytes: number;
}

export interface PagedList<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminCounts { total: number; active: number; blocked: number }
export interface AdminAudit {
  id: number;
  action: "login" | "block" | "unblock";
  createdAt: string;
  targetKind: "user" | "team";
  targetLabel: string;
  targetId: number;
  actorName: string | null;
  reason: string | null;
}
export interface AdminDetails {
  memberships: { id: number; name: string; email?: string; avatarRevision?: string | null; role: "viewer" | "member" | "owner" }[];
  audit: AdminAudit[];
}

export function getAdminDetails<T extends AdminUser | AdminTeam>(kind: "users" | "teams", id: number): Promise<T & AdminDetails> {
  return request("GET", `/admin/${kind}/${id}`);
}

export function getAdminAudit(params: URLSearchParams): Promise<PagedList<AdminAudit> & { actors: { id: number; name: string }[] }> {
  return request("GET", `/admin/audit?${params}`);
}

export function getSystemStats(days: string): Promise<SystemStats> {
  return request("GET", `/admin/stats?days=${days}`);
}

export function getAdminUsers(params: URLSearchParams): Promise<PagedList<AdminUser> & { counts: AdminCounts }> {
  return request("GET", `/admin/users?${params}`);
}

export function getAdminTeams(params: URLSearchParams): Promise<PagedList<AdminTeam> & { counts: AdminCounts }> {
  return request("GET", `/admin/teams?${params}`);
}

export function setAdminBlocked(kind: "users" | "teams", id: number, blocked: boolean, reason?: string): Promise<void> {
  return request("PATCH", `/admin/${kind}/${id}`, { blocked, reason });
}
