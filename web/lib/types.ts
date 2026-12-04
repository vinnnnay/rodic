export type Role = "contractor" | "engineer" | "pm" | "admin";

export type User = {
  id: number;
  name: string;
  email: string;
  role: Role;
  package_id: number | null;
  contractor_id: number | null;
  active: boolean;
};

export type Layer = {
  id: number;
  code: string;
  name: string;
  order_no: number;
};

export type Package = {
  id: number;
  code: string;
  name: string;
  start_m: number;
  end_m: number;
  start_ch: string;
  end_ch: string;
  layers: Layer[];
};

export type ChainageRange = {
  start_m: number;
  end_m: number;
  from_ch: string;
  to_ch: string;
  length_m: number;
};

export type Segment = {
  id: number;
  rfi_id: number;
  package_id: number;
  layer_id: number;
  span: ChainageRange | null;
  state: "OPEN" | "APPROVED" | "REJECTED" | "REVOKED";
  approved_at: string | null;
  rejected_at: string | null;
  revoked_at: string | null;
  at_risk: boolean;
  rfi_number?: string;
  rfi_status?: string;
};

export type Decision = {
  id: number;
  decision: string;
  reason: string;
  decided_by: number;
  decided_at: string;
  approved_ranges: ChainageRange[];
};

export type RFI = {
  id: number;
  number: string;
  seq_no: number;
  revision: number;
  status: "DRAFT" | "SUBMITTED" | "SCHEDULED" | "INSPECTED" | "APPROVED" | "REJECTED" | "PARTLY_APPROVED";
  package_id: number;
  layer_id: number;
  layer: Layer;
  raised_by: number;
  assigned_engineer: number | null;
  requested_span: ChainageRange;
  requested_ranges: ChainageRange[];
  description: string;
  submitted_at: string | null;
  scheduled_for: string | null;
  inspected_at: string | null;
  decided_at: string | null;
  version: number;
  parent_rfi_id: number | null;
  created_at: string;
  updated_at: string;
  segments: Segment[];
  decisions?: Decision[];
  revisions?: RFI[];
};

export type StripRange = {
  start_m: number;
  end_m: number;
  from_ch: string;
  to_ch: string;
  length_m: number;
  state: "APPROVED" | "OPEN" | "REJECTED" | "REVOKED" | "NOT_STARTED";
  rfi_id: number | null;
  number: string | null;
  rfi_status: string | null;
  at_risk: boolean;
  since?: string | null;
};

export type StripLayer = Layer & {
  km_done: number;
  ranges: StripRange[];
};

export type Strip = {
  package_id: number;
  package_code: string;
  package_name: string;
  start_m: number;
  end_m: number;
  as_on: string;
  layers: StripLayer[];
};

export type ExplainSegment = ChainageRange & {
  reason:
    | "BELOW_NOT_APPROVED"
    | "READY_NOT_REQUESTED"
    | "AWAITING_INSPECTION"
    | "REJECTED_NEEDS_RESUBMIT"
    | "AT_RISK"
    | "DONE";
  message: string;
  details: Record<string, unknown>;
};

export type Explain = {
  package_id: number;
  layer_id: number;
  layer_code: string;
  from_m: number;
  to_m: number;
  as_on: string;
  segments: ExplainSegment[];
};

export type Eligible = {
  package_id: number;
  layer_id: number;
  layer_code: string;
  lower_layer_code: string | null;
  as_on: string;
  ranges: (ChainageRange & { message: string })[];
};

export type Progress = {
  package_id: number;
  package_code: string;
  as_on: string;
  total_km_done: number;
  layers: (Layer & { km_done: number; approved_ranges: ChainageRange[] })[];
};

export type SeriesPoint = {
  date: string;
  planned_km: number;
  actual_km: number;
};

export type DashboardLayer = Layer & {
  planned_km: number;
  actual_km: number;
  variance_km: number;
  days_behind: number;
  approved_ranges: ChainageRange[];
  series: SeriesPoint[];
  has_plan: boolean;
};

export type Dashboard = {
  package_id: number;
  package_code: string;
  package_name: string;
  today: string;
  layers: DashboardLayer[];
};

export type StuckReport = {
  package_id: number;
  as_on: string;
  stuck_stretches: {
    kind: string;
    layer_code: string;
    lower_layer_code: string;
    from_m: number;
    to_m: number;
    from_ch: string;
    to_ch: string;
    message: string;
  }[];
  slow_rfis: {
    kind: string;
    rfi_id: number;
    number: string;
    status: string;
    submitted_at: string;
    hours_waiting: number | null;
    assigned_engineer: number | null;
    message: string;
  }[];
};

export type AuditRow = {
  id: number;
  at: string;
  actor_id: number | null;
  entity: string;
  entity_id: string;
  action: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  prev_hash: string | null;
  hash: string;
};

export type AuditVerify = {
  intact: boolean;
  rows: number;
  head?: string | null;
  broken_row_id?: number;
};

export type PlanUpload = {
  dry_run: boolean;
  valid?: boolean;
  rows?: number;
  saved?: number;
  errors: { line: number; message: string }[];
  preview?: {
    line: number;
    package: string;
    layer: string;
    month: string;
    planned_km: number;
  }[];
};

export type HeatmapBucket = {
  layer: string;
  layer_id: number;
  layer_name: string;
  order_no: number;
  from_m: number;
  to_m: number;
  from_ch: string;
  to_ch: string;
  rejections: number;
};

export type Heatmap = {
  package_id: number;
  package_code: string;
  package_name: string;
  start_m: number;
  end_m: number;
  bucket_m: number;
  as_on: string;
  max_rejections: number;
  buckets: HeatmapBucket[];
};

export type CrossStatus =
  | "APPROVED"
  | "UNDER_INSPECTION"
  | "REJECTED"
  | "NOT_STARTED"
  | "AT_RISK";

export type CrossSectionLayer = {
  layer: string;
  layer_id: number;
  layer_name: string;
  order_no: number;
  status: CrossStatus;
  rfi_number: string | null;
  since: string | null;
  blocked_reason: string | null;
};

export type CrossSection = {
  package_id: number;
  package_code: string;
  package_name: string;
  chainage: number;
  chainage_label: string;
  as_on: string;
  layers: CrossSectionLayer[];
};
