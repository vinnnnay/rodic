"use client";

import { AlertTriangle, ArrowRight, Clock3, Layers3 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { Card, EmptyState, PageHeader, Skeleton, StatCard } from "@/components/ui";
import { api } from "@/lib/api";
import type { Package, StuckReport } from "@/lib/types";

export default function StuckPage() {
  const { user } = useAuth();
  const [packages, setPackages] = useState<Package[]>([]);
  const [packageId, setPackageId] = useState<number | null>(null);
  const [report, setReport] = useState<StuckReport | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    api.packages().then((rows) => {
      setPackages(rows);
      const selected = rows.find((row) => row.id === user.package_id) || rows[0];
      setPackageId(selected?.id ?? null);
    });
  }, [user]);

  useEffect(() => {
    if (!packageId) return;
    const row = packages.find((entry) => entry.id === packageId);
    if (!row) return;
    let active = true;
    setLoading(true);
    api
      .stuck(row.code)
      .then((data) => {
        if (active) setReport(data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [packageId, packages]);

  return (
    <div>
      <PageHeader
        eyebrow="Exceptions"
        title="Stuck stretches"
        description="Two independent signals: approved lower-layer work that has waited more than 30 days without an upper-layer RFI, and inspections waiting longer than 48 hours."
        actions={
          <select
            value={packageId ?? ""}
            onChange={(event) => setPackageId(Number(event.target.value))}
            className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 outline-none"
          >
            {packages.map((row) => (
              <option key={row.id} value={row.id}>
                {row.code} · {row.name}
              </option>
            ))}
          </select>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <StatCard
          label="Stuck layer stretches"
          value={report?.stuck_stretches.length ?? "—"}
          hint="Approved > 30 days, no upper RFI"
          icon={Layers3}
          tone={report?.stuck_stretches.length ? "red" : "default"}
        />
        <StatCard
          label="Slow inspections"
          value={report?.slow_rfis.length ?? "—"}
          hint="Submitted > 48 hours ago"
          icon={Clock3}
          tone={report?.slow_rfis.length ? "amber" : "default"}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card>
          <div className="flex items-start gap-3">
            <span className="rounded-lg bg-rose-100 p-2 text-rose-700">
              <AlertTriangle className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Layer hand-off backlog</h2>
              <p className="mt-0.5 text-xs text-slate-500">The lower layer is ready. The next layer was never requested.</p>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {loading ? (
              [0, 1, 2].map((row) => <Skeleton key={row} className="h-24 w-full" />)
            ) : !report?.stuck_stretches.length ? (
              <EmptyState title="No layer backlog" description="Every ageing lower-layer approval has an upper-layer RFI." />
            ) : (
              report.stuck_stretches.map((item, index) => {
                const upperLayer = packages
                  .find((entry) => entry.id === packageId)
                  ?.layers.find((layer) => layer.code === item.layer_code);
                return (
                <div key={`${item.layer_code}-${item.from_m}-${index}`} className="rounded-xl border border-rose-100 bg-rose-50/50 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-bold uppercase tracking-wider text-rose-700">
                      {item.lower_layer_code} approved → {item.layer_code} not raised
                    </span>
                    <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[9px] text-slate-500">
                      {((item.to_m - item.from_m) / 1000).toFixed(3)} km
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-sm font-semibold text-slate-900">
                    {item.from_ch} <span className="text-slate-400">→</span> {item.to_ch}
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-slate-600">{item.message}</p>
                  <Link
                    href={`/rfis/new?layer=${upperLayer?.id ?? ""}&from=${encodeURIComponent(item.from_ch)}&to=${encodeURIComponent(item.to_ch)}`}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    Raise the upper-layer RFI <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                );
              })
            )}
          </div>
        </Card>

        <Card>
          <div className="flex items-start gap-3">
            <span className="rounded-lg bg-amber-100 p-2 text-amber-700">
              <Clock3 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Inspection ageing</h2>
              <p className="mt-0.5 text-xs text-slate-500">Submitted or scheduled, now older than the 48-hour target.</p>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {loading ? (
              [0, 1, 2].map((row) => <Skeleton key={row} className="h-24 w-full" />)
            ) : !report?.slow_rfis.length ? (
              <EmptyState title="No slow inspections" description="Every submission is inside the 48-hour service target." />
            ) : (
              report.slow_rfis.map((item) => (
                <Link
                  key={item.rfi_id}
                  href={`/rfis/${item.rfi_id}`}
                  className="block rounded-xl border border-amber-100 bg-amber-50/50 p-4 transition hover:border-amber-300"
                >
                  <div className="flex items-center justify-between">
                    <p className="font-mono text-sm font-semibold text-slate-900">{item.number}</p>
                    <span className="rounded bg-white px-2 py-1 text-[10px] font-bold text-amber-700">
                      {item.hours_waiting === null ? "—" : `${Math.round(item.hours_waiting)}h`}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">
                    {item.status} · assigned engineer #{item.assigned_engineer ?? "unassigned"}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">{item.message}</p>
                </Link>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
