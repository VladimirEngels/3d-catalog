import { request } from "@shared/api/http";
import type { JobStatus } from "@shared/api/types";
import type { AccountIdentity } from "@shared/ui/avatar";

export interface LogItem {
  id: number;
  createdAt: string;
  action: string;
  details: string | null;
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
  jobs: number;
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
}

export interface AdminTeam {
  id: number;
  name: string;
  isBlocked: boolean;
  createdAt: string;
  ownerEmails: string[];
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

export function getSystemStats(days: string): Promise<SystemStats> {
  return request("GET", `/admin/stats?days=${days}`);
}

function listQuery(query: string, status: string, page: number): string {
  return new URLSearchParams({ q: query.trim(), status, page: String(page) }).toString();
}

export function getAdminUsers(
  query: string,
  status: string,
  page: number,
): Promise<PagedList<AdminUser>> {
  return request("GET", `/admin/users?${listQuery(query, status, page)}`);
}

export function getAdminTeams(
  query: string,
  status: string,
  page: number,
): Promise<PagedList<AdminTeam>> {
  return request("GET", `/admin/teams?${listQuery(query, status, page)}`);
}

export function setUserBlocked(userId: number, blocked: boolean): Promise<void> {
  return request("PATCH", `/admin/users/${userId}`, { blocked });
}

export function setTeamBlocked(teamId: number, blocked: boolean): Promise<void> {
  return request("PATCH", `/admin/teams/${teamId}`, { blocked });
}
