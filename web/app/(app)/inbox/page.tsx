"use client";

import { AlertTriangle, CalendarClock, ChevronRight, Inbox, Timer } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { Card, Chainage, EmptyState, PageHeader, Skeleton, StatCard, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import type { RFI } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

export default function InspectionInboxPage() {
  const { user } = useAuth();
  const [rfis, setRfis] = useState<RFI[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    api
      .rfis("?status=SUBMITTED,SCHEDULED")
      .then((rows) => {
        if (active) setRfis(rows);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const sorted = useMemo(() => {
    return [...rfis].sort((a, b) => {
      const aTime = a.submitted_at ? new Date(a.submitted_at).getTime() : 0;
      const bTime = b.submitted_at ? new Date(b.submitted_at).getTime() : 0;
      return aTime - bTime;
    });
  }, [rfis]);

  const overdue = sorted.filter(
    (row) => row.submitted_at && Date.now() - new Date(row.submitted_at).getTime() > 48 * 3_600_000,
  );

  return (
    <div>
      <PageHeader
        eyebrow="Engineer workspace"
        title="Inspection inbox"
        description="Oldest first. Only the assigned engineer can schedule, inspect and decide. The API returns a precise 409 if another engineer gets there first."
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatCard label="Waiting" value={sorted.length} hint="Submitted or scheduled" icon={Inbox} />
        <StatCard label="Overdue > 48h" value={overdue.length} hint="Oldest first" icon={Timer} tone={overdue.length ? "red" : "default"} />
        <StatCard
          label="Scheduled"
          value={sorted.filter((row) => row.status === "SCHEDULED").length}
          hint="Slot already booked"
          icon={CalendarClock}
          tone="amber"
        />
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-28 w-full" />
          ))}
        </div>
      ) : sorted.length === 0 ? (
        <EmptyState icon={Inbox} title="Inbox is clear" description="No RFIs are waiting for inspection in your package." />
      ) : (
        <div className="space-y-3">
          {sorted.map((rfi) => {
            const isOverdue =
              rfi.submitted_at && Date.now() - new Date(rfi.submitted_at).getTime() > 48 * 3_600_000;
            return (
              <Link key={rfi.id} href={`/rfis/${rfi.id}`}>
                <Card className="group flex flex-col gap-4 transition hover:border-amber-300 sm:flex-row sm:items-center">
                  <div
                    className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold ${
                      isOverdue ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {rfi.layer.code}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-mono text-sm font-semibold text-slate-900">{rfi.number}</p>
                      <StatusBadge status={rfi.status} />
                      {isOverdue ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-1 text-[9px] font-bold uppercase text-rose-700">
                          <AlertTriangle className="h-3 w-3" /> Overdue
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1.5">
                      <Chainage from={rfi.requested_span.from_ch} to={rfi.requested_span.to_ch} />
                    </div>
                    <p className="mt-1 line-clamp-1 text-xs text-slate-500">{rfi.description || "No description"}</p>
                  </div>
                  <div className="text-left sm:text-right">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Submitted</p>
                    <p className="mt-1 text-xs text-slate-600">{formatDateTime(rfi.submitted_at)}</p>
                    {rfi.scheduled_for ? (
                      <p className="mt-1 text-[10px] text-sky-600">Slot {formatDateTime(rfi.scheduled_for)}</p>
                    ) : null}
                  </div>
                  <ChevronRight className="hidden h-5 w-5 text-slate-300 transition group-hover:text-amber-600 sm:block" />
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
