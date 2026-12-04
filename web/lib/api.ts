import type {
  AuditRow,
  AuditVerify,
  CrossSection,
  Dashboard,
  Eligible,
  Explain,
  Heatmap,
  PlanUpload,
  Progress,
  RFI,
  StuckReport,
  Strip,
  User,
} from "./types";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000")
  .trim()
  .replace(/\/+$/, "");

const ACCESS_KEY = "rfi_access_token";
const REFRESH_KEY = "rfi_refresh_token";
const USER_KEY = "rfi_user";

export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getStoredUser(): User | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
}

export function storeUser(user: User) {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(ACCESS_KEY);
}

export function setTokens(access: string, refresh: string) {
  localStorage.setItem(ACCESS_KEY, access);
  localStorage.setItem(REFRESH_KEY, refresh);
}

export function clearSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(USER_KEY);
}

async function rawRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    cache: "no-store",
  });
  if (!response.ok) {
    let body: { code?: string; message?: string; details?: Record<string, unknown> } = {};
    try {
      body = await response.json();
    } catch {
      body = { message: response.statusText };
    }
    throw new ApiError(
      response.status,
      body.code || "REQUEST_FAILED",
      body.message || "Something went wrong",
      body.details || {},
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

async function refreshSession(): Promise<boolean> {
  const refresh = typeof window !== "undefined" ? localStorage.getItem(REFRESH_KEY) : null;
  if (!refresh) return false;
  try {
    const tokens = await rawRequest<{ access_token: string; refresh_token: string }>("/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refresh_token: refresh }),
    });
    setTokens(tokens.access_token, tokens.refresh_token);
    return true;
  } catch {
    clearSession();
    return false;
  }
}

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const token = getAccessToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  if (response.status === 401 && retry && (await refreshSession())) {
    return request<T>(path, init, false);
  }
  if (!response.ok) {
    let body: { code?: string; message?: string; details?: Record<string, unknown> } = {};
    try {
      body = await response.json();
    } catch {
      body = { message: response.statusText };
    }
    if (response.status === 401 && typeof window !== "undefined") {
      clearSession();
    }
    throw new ApiError(
      response.status,
      body.code || "REQUEST_FAILED",
      body.message || "Something went wrong",
      body.details || {},
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function json(body: unknown): RequestInit {
  return { body: JSON.stringify(body) };
}

function idempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function login(email: string, password: string): Promise<User> {
  const tokens = await rawRequest<{ access_token: string; refresh_token: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  setTokens(tokens.access_token, tokens.refresh_token);
  const user = await request<User>("/auth/me");
  storeUser(user);
  return user;
}

export async function refreshMe(): Promise<User> {
  const user = await request<User>("/auth/me");
  storeUser(user);
  return user;
}

export const api = {
  packages: () => request<import("./types").Package[]>("/packages"),
  layers: () => request<import("./types").Layer[]>("/packages/layers"),
  rfis: (query = "") => request<RFI[]>(`/rfis${query}`),
  rfi: (id: number | string) => request<RFI>(`/rfis/${id}`),
  createRfi: (body: Record<string, unknown>) =>
    request<RFI>("/rfis", { method: "POST", ...json(body) }),
  updateRfi: (id: number, body: Record<string, unknown>) =>
    request<RFI>(`/rfis/${id}`, { method: "PATCH", ...json(body) }),
  submit: (id: number, version?: number) =>
    request<RFI>(`/rfis/${id}/submit`, {
      method: "POST",
      ...json({ expected_version: version }),
      headers: { "Idempotency-Key": idempotencyKey() },
    }),
  schedule: (id: number, scheduledFor: string, version?: number) =>
    request<RFI>(`/rfis/${id}/schedule`, {
      method: "POST",
      ...json({ scheduled_for: scheduledFor, expected_version: version }),
    }),
  inspect: (id: number, version?: number, notes = "") =>
    request<RFI>(`/rfis/${id}/inspect`, {
      method: "POST",
      ...json({ expected_version: version, notes }),
    }),
  decide: (
    id: number,
    decision: "approve" | "reject" | "partial",
    reason: string,
    ranges: { from_ch: string; to_ch: string }[],
    version?: number,
  ) =>
    request<{ rfi: RFI; revision: RFI | null }>(`/rfis/${id}/decision`, {
      method: "POST",
      ...json({ decision, reason, approved_ranges: ranges, expected_version: version }),
      headers: { "Idempotency-Key": idempotencyKey() },
    }),
  resubmit: (id: number) => request<RFI>(`/rfis/${id}/resubmit`, { method: "POST" }),
  revokeSegment: (id: number, reason: string, version?: number) =>
    request<RFI>(`/segments/${id}/revoke`, {
      method: "POST",
      ...json({ reason, expected_version: version }),
    }),
  strip: (packageId: number, asOn?: string) =>
    request<Strip>(`/packages/${packageId}/strip${asOn ? `?as_on=${asOn}` : ""}`),
  heatmap: (packageId: number, bucketM = 100, asOn?: string, layer?: string) => {
    const params = new URLSearchParams({ bucket_m: String(bucketM) });
    if (asOn) params.set("as_on", asOn);
    if (layer) params.set("layer", layer);
    return request<Heatmap>(`/packages/${packageId}/heatmap?${params.toString()}`);
  },
  crossSection: (packageId: number, chainage: number, asOn?: string) => {
    const params = new URLSearchParams({ chainage: String(chainage) });
    if (asOn) params.set("as_on", asOn);
    return request<CrossSection>(`/packages/${packageId}/cross-section?${params.toString()}`);
  },
  stretch: (packageId: number, layer: string, fromCh: string, toCh: string) =>
    request<{ rfis: RFI[] }>(
      `/packages/${packageId}/stretch?layer=${encodeURIComponent(layer)}&from_ch=${encodeURIComponent(
        fromCh,
      )}&to_ch=${encodeURIComponent(toCh)}`,
    ),
  explain: (packageId: number, layer: string, fromCh: string, toCh: string, asOn?: string) =>
    request<Explain>(
      `/packages/${packageId}/stretch/explain?layer=${encodeURIComponent(layer)}&from_ch=${encodeURIComponent(
        fromCh,
      )}&to_ch=${encodeURIComponent(toCh)}${asOn ? `&as_on=${asOn}` : ""}`,
    ),
  eligible: (packageId: number, layer: string) =>
    request<Eligible>(`/packages/${packageId}/eligible?layer=${encodeURIComponent(layer)}`),
  progress: (packageCode: string, asOn?: string) =>
    request<Progress>(`/progress?package=${packageCode}${asOn ? `&as_on=${asOn}` : ""}`),
  dashboard: (packageId: number) => request<Dashboard>(`/dashboard/${packageId}`),
  stuck: (packageCode: string) => request<StuckReport>(`/stuck?package=${packageCode}`),
  audit: (query = "") => request<AuditRow[]>(`/audit${query}`),
  verifyAudit: () => request<AuditVerify>("/audit/verify"),
  uploadPlan: async (file: File, dryRun: boolean) => {
    const form = new FormData();
    form.append("file", file);
    return request<PlanUpload>(`/plans/upload?dry_run=${dryRun}`, { method: "POST", body: form });
  },
  adminUsers: () => request<User[]>("/admin/users"),
  adminPackages: () => request<import("./types").Package[]>("/admin/packages"),
  adminLayers: () => request<import("./types").Layer[]>("/admin/layers"),
  createUser: (body: Record<string, unknown>) =>
    request<User>("/admin/users", { method: "POST", ...json(body) }),
  updateUser: (id: number, body: Record<string, unknown>) =>
    request<User>(`/admin/users/${id}`, { method: "PATCH", ...json(body) }),
  createPackage: (body: Record<string, unknown>) =>
    request<{ id: number; code: string; name: string; start_m: number; end_m: number }>("/admin/packages", {
      method: "POST",
      ...json(body),
    }),
  createLayer: (body: Record<string, unknown>) =>
    request<{ id: number; code: string; name: string; order_no: number }>("/admin/layers", {
      method: "POST",
      ...json(body),
    }),
};
