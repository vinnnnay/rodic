"use client";

import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  FilePlus2,
  Gauge,
  Route,
  Timer,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { Card, Chainage, PageHeader, Skeleton, StatCard, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import type { Package, RFI, StuckReport, Strip } from "@/lib/types";
import { formatDateTime, relativeDays } from "@/lib/utils";

export default function OverviewPage() {
  const { user } = useAuth();
  const [packages, setPackages] = useState<Package[]>([]);
  const [packageRow, setPackageRow] = useState<Package | null>(null);
  const [strip, setStrip] = useState<Strip | null>(null);
  const [rfis, setRfis] = useState<RFI[]>([]);
  const [stuck, setStuck] = useState<StuckReport | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    api
      .packages()
      .then(async (rows) => {
        if (!active) return;
        setPackages(rows);
        const selected = rows.find((row) => row.id === user.package_id) || rows[0];
        setPackageRow(selected || null);
        if (!selected) return;
        const [stripData, rfiData] = await Promise.all([api.strip(selected.id), api.rfis(`?package_id=${selected.id}`)]);
        if (!active) return;
        setStrip(stripData);
        setRfis(rfiData);
        if (["pm", "engineer", "admin"].includes(user.role)) {
          const stuckData = await api.stuck(selected.code).catch(() => null);
          if (active) setStuck(stuckData);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const stats = useMemo(() => {
    const totalKm = strip?.layers.reduce((sum, layer) => sum + layer.km_done, 0) ?? 0;
    const active = rfis.filter((row) => !["APPROVED", "REJECTED"].includes(row.status)).length;
    const waiting = rfis.filter((row) => ["SUBMITTED", "SCHEDULED"].includes(row.status)).length;
    const overdue = rfis.filter(
      (row) =>
        ["SUBMITTED", "SCHEDULED"].includes(row.status) &&
        row.submitted_at &&
        Date.now() - new Date(row.submitted_at).getTime() > 48 * 3_600_000,
    ).length;
    return { totalKm, active, waiting, overdue };
  }, [strip, rfis]);

  const recent = useMemo(
    () => rfis.filter((row) => row.status !== "DRAFT").slice(0, 6),
    [rfis],
  );

  if (!user) return null;

  return (
    <div>
      <PageHeader
        eyebrow={packageRow ? `${packageRow.code} · ${packageRow.name}` : "Portfolio"}
        title={`Good ${greeting()}, ${user.name.split(" ")[0]}.`}
        description={
          user.role === "contractor"
            ? "Raise only what is eligible. Every stretch is checked against the approved layer below before it reaches the engineer."
            : user.role === "engineer"
              ? "Inspect, approve or reject against the exact chainage interval. A decision here is the only thing that moves progress."
              : "A live read on approved length, inspection ageing and the stretches that are holding up the next layer."
        }
        actions={
          <>
            {user.role === "contractor" ? (
              <Link
                href="/rfis/new"
                className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
              >
                <FilePlus2 className="h-4 w-4" /> Raise RFI
              </Link>
            ) : null}
            <Link
              href="/strip"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-slate-400"
            >
              <Route className="h-4 w-4" /> Open strip view
            </Link>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Approved length"
          value={loading ? <Skeleton className="h-7 w-24" /> : `${stats.totalKm.toFixed(2)} km`}
          hint="Across all layers, overlaps counted once"
          icon={Gauge}
          tone="green"
        />
        <StatCard
          label="Active RFIs"
          value={loading ? <Skeleton className="h-7 w-16" /> : stats.active}
          hint={`${rfis.length} in the register`}
          icon={ClipboardList}
        />
        <StatCard
          label="Waiting inspection"
          value={loading ? <Skeleton className="h-7 w-12" /> : stats.waiting}
          hint="Submitted or scheduled"
          icon={CalendarClock}
          tone="amber"
        />
        <StatCard
          label="Overdue > 48h"
          value={loading ? <Skeleton className="h-7 w-12" /> : stats.overdue}
          hint={stats.overdue > 0 ? "Needs an engineer today" : "Inbox is current"}
          icon={Timer}
          tone={stats.overdue > 0 ? "red" : "default"}
        />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.4fr_.9fr]">
        <Card padding={false} className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Recent RFI activity</h2>
              <p className="mt-0.5 text-xs text-slate-500">Newest first · approved records are read-only</p>
            </div>
            <Link href="/rfis" className="text-xs font-semibold text-amber-700 hover:text-amber-800">
              View register
            </Link>
          </div>
          {loading ? (
            <div className="space-y-3 p-5">
              {[0, 1, 2, 3].map((row) => (
                <Skeleton key={row} className="h-14 w-full" />
              ))}
            </div>
          ) : recent.length === 0 ? (
            <div className="px-5 py-12 text-center text-sm text-slate-500">No RFIs yet for this package.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recent.map((rfi) => (
                <Link
                  key={rfi.id}
                  href={`/rfis/${rfi.id}`}
                  className="flex items-center gap-4 px-5 py-3.5 transition hover:bg-slate-50/80"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[10px] font-bold text-slate-600">
                    {rfi.layer.code}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-semibold text-slate-800">{rfi.number}</p>
                      <StatusBadge status={rfi.status} />
                    </div>
                    <p className="mt-0.5">
                      <Chainage from={rfi.requested_span.from_ch} to={rfi.requested_span.to_ch} />
                    </p>
                  </div>
                  <div className="hidden text-right sm:block">
                    <p className="text-[11px] text-slate-400">{relativeDays(rfi.submitted_at || rfi.created_at)}</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-slate-300" />
                </Link>
              ))}
            </div>
          )}
        </Card>

        <div className="space-y-5">
          <Card className="relative overflow-hidden bg-ink text-white">
            <div className="surface-grid absolute inset-0 opacity-[0.06]" />
            <div className="relative">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-400">Layer status</p>
              <h3 className="mt-2 text-lg font-bold">Chainage asks a simple question</h3>
              <p className="mt-2 text-xs leading-5 text-slate-400">
                Is the layer below approved on this exact stretch? The server partitions every request into the
                gaps it can and cannot use.
              </p>
              <div className="mt-5 space-y-2.5">
                {(strip?.layers || []).slice().reverse().map((layer) => {
                  const pct = packageRow ? Math.min(100, (layer.km_done / ((packageRow.end_m - packageRow.start_m) / 1000)) * 100) : 0;
                  return (
                    <div key={layer.id}>
                      <div className="mb-1 flex items-center justify-between text-[10px]">
                        <span className="font-semibold uppercase tracking-wider text-slate-400">{layer.code}</span>
                        <span className="font-mono text-slate-500">{layer.km_done.toFixed(3)} km</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full rounded-full bg-amber-400" style={{ width: `${Math.max(pct, 1)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
              <Link
                href="/strip"
                className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 hover:text-amber-200"
              >
                Inspect the road <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </Card>

          {stuck ? (
            <Card>
              <div className="flex items-start gap-3">
                <span className="rounded-lg bg-rose-100 p-2 text-rose-700">
                  <TriangleAlert className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900">Needs attention</h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {stuck.stuck_stretches.length} stuck stretch{stuck.stuck_stretches.length === 1 ? "" : "es"} ·{" "}
                    {stuck.slow_rfis.length} slow RFI{stuck.slow_rfis.length === 1 ? "" : "s"}
                  </p>
                </div>
              </div>
              <div className="mt-4 space-y-2">
                {stuck.stuck_stretches.slice(0, 2).map((item, index) => (
                  <div key={`${item.layer_code}-${index}`} className="rounded-lg border border-rose-100 bg-rose-50/60 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-rose-700">{item.layer_code} blocked</p>
                    <p className="mt-1 font-mono text-[11px] text-slate-700">
                      {item.from_ch} → {item.to_ch}
                    </p>
                  </div>
                ))}
                {stuck.slow_rfis.slice(0, 2).map((item) => (
                  <div key={item.rfi_id} className="rounded-lg border border-amber-100 bg-amber-50/60 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Slow RFI</p>
                    <p className="mt-1 text-[11px] text-slate-700">
                      {item.number} · {item.hours_waiting === null ? "—" : `${Math.round(item.hours_waiting)}h`} waiting
                    </p>
                  </div>
                ))}
              </div>
              <Link href="/stuck" className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-rose-700">
                Open action list <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Card>
          ) : (
            <Card>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-600">What moves progress</p>
              <div className="mt-3 flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <p className="text-xs leading-5 text-slate-600">
                  Only an <span className="font-semibold text-slate-900">APPROVED</span> segment contributes length.
                  Submission, inspection and scheduling never count.
                </p>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}
