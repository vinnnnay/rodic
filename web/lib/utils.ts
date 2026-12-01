export function cn(...values: (string | false | null | undefined)[]) {
  return values.filter(Boolean).join(" ");
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function relativeDays(value: string | null | undefined): string {
  if (!value) return "—";
  const days = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000));
  if (days === 0) return "today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

export function statusLabel(status: string): string {
  return status.replaceAll("_", " ").toLowerCase();
}

export function statusTone(status: string): string {
  switch (status) {
    case "APPROVED":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "PARTLY_APPROVED":
      return "bg-lime-100 text-lime-800 border-lime-200";
    case "REJECTED":
      return "bg-rose-100 text-rose-800 border-rose-200";
    case "SUBMITTED":
      return "bg-amber-100 text-amber-900 border-amber-200";
    case "SCHEDULED":
      return "bg-sky-100 text-sky-800 border-sky-200";
    case "INSPECTED":
      return "bg-violet-100 text-violet-800 border-violet-200";
    case "DRAFT":
      return "bg-slate-100 text-slate-700 border-slate-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

export function todayInput(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseChainage(value: string): number | null {
  const compact = value.trim();
  const plus = compact.match(/^(\d+)\s*\+\s*(\d{1,3})$/);
  if (plus) return Number(plus[1]) * 1000 + Number(plus[2]);
  if (/^\d+$/.test(compact)) return Number(compact);
  return null;
}
