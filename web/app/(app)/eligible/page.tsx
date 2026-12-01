"use client";

import { ArrowRight, CheckCircle2, Compass, Layers3 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { Card, EmptyState, PageHeader, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import type { Eligible, Package } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function EligiblePage() {
  const { user } = useAuth();
  const [packages, setPackages] = useState<Package[]>([]);
  const [packageId, setPackageId] = useState<number | null>(null);
  const [layerId, setLayerId] = useState<number | null>(null);
  const [eligible, setEligible] = useState<Eligible | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    api.packages().then((rows) => {
      setPackages(rows);
      const selected = rows.find((row) => row.id === user.package_id) || rows[0];
      setPackageId(selected?.id ?? null);
      setLayerId(selected?.layers[1]?.id ?? selected?.layers[0]?.id ?? null);
    });
  }, [user]);

  const selectedPackage = packages.find((row) => row.id === packageId) || null;
  const selectedLayer = selectedPackage?.layers.find((row) => row.id === layerId) || null;

  useEffect(() => {
    if (!packageId || !selectedLayer) return;
    let active = true;
    setLoading(true);
    setEligible(null);
    api
      .eligible(packageId, selectedLayer.code)
      .then((data) => {
        if (active) setEligible(data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [packageId, selectedLayer]);

  const total = useMemo(
    () => (eligible?.ranges.reduce((sum, range) => sum + range.length_m, 0) ?? 0) / 1000,
    [eligible],
  );

  return (
    <div>
      <PageHeader
        eyebrow="Contractor workspace"
        title="Ready to request"
        description="These are the stretches where the layer below is already approved and no RFI is active. Raising one of these will pass the server's layer and overlap checks."
        actions={
          <select
            value={packageId ?? ""}
            onChange={(event) => {
              const id = Number(event.target.value);
              setPackageId(id);
              const row = packages.find((entry) => entry.id === id);
              setLayerId(row?.layers[1]?.id ?? row?.layers[0]?.id ?? null);
            }}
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

      <Card className="mb-5 p-3">
        <div className="scrollbar-thin flex gap-2 overflow-x-auto">
          {selectedPackage?.layers.map((layer) => (
            <button
              key={layer.id}
              onClick={() => setLayerId(layer.id)}
              className={cn(
                "flex min-w-[118px] flex-col rounded-xl border px-3.5 py-2.5 text-left transition",
                layerId === layer.id
                  ? "border-ink bg-ink text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300",
              )}
            >
              <span className={cn("text-[9px] font-bold uppercase tracking-wider", layerId === layer.id ? "text-amber-400" : "text-slate-400")}>
                Layer {layer.order_no}
              </span>
              <span className="mt-0.5 text-xs font-semibold">{layer.code}</span>
            </button>
          ))}
        </div>
      </Card>

      <div className="grid gap-5 xl:grid-cols-[1.4fr_.75fr]">
        <Card>
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {selectedLayer ? `${selectedLayer.name} · eligible intervals` : "Eligible intervals"}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {eligible?.lower_layer_code
                  ? `${eligible.lower_layer_code} is approved underneath; no ${selectedLayer?.code} RFI is active.`
                  : "This is the bottom layer; the whole package is eligible."}
              </p>
            </div>
            <div className="rounded-xl bg-emerald-50 px-3 py-2 text-right">
              <p className="text-[9px] font-bold uppercase tracking-wider text-emerald-700">Available</p>
              <p className="mt-0.5 text-lg font-bold text-emerald-800">{total.toFixed(3)} km</p>
            </div>
          </div>

          <div className="mt-5 space-y-2">
            {loading ? (
              [0, 1, 2].map((row) => <Skeleton key={row} className="h-20 w-full" />)
            ) : eligible?.ranges.length ? (
              eligible.ranges.map((range) => (
                <div
                  key={`${range.start_m}-${range.end_m}`}
                  className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 sm:flex-row sm:items-center"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-sm font-bold text-slate-900">
                      {range.from_ch} <span className="text-slate-400">→</span> {range.to_ch}
                    </p>
                    <p className="mt-0.5 text-[11px] text-emerald-800">
                      {(range.length_m / 1000).toFixed(3)} km · {range.message}
                    </p>
                  </div>
                  <Link
                    href={`/rfis/new?layer=${selectedLayer?.id}&from=${encodeURIComponent(range.from_ch)}&to=${encodeURIComponent(range.to_ch)}`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-ink px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Raise RFI <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ))
            ) : (
              <EmptyState
                icon={Compass}
                title="No free stretch on this layer"
                description="The lower layer may still be incomplete, or active RFIs already cover every eligible interval."
              />
            )}
          </div>
        </Card>

        <div className="space-y-5">
          <Card className="bg-ink text-white">
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-white/10 p-2 text-amber-400">
                <Layers3 className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-400">Server calculation</p>
                <p className="mt-2 text-xs leading-6 text-slate-300">
                  eligible = approved(layer below) − (open + approved)(this layer)
                </p>
                <p className="mt-3 text-[11px] leading-5 text-slate-400">
                  The result is normalized and split at every gap boundary. What you see is exactly what the submit
                  endpoint will accept.
                </p>
              </div>
            </div>
          </Card>

          <Card>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">A useful habit</p>
            <p className="mt-2 text-xs leading-5 text-slate-600">
              Raise the whole eligible stretch in one RFI where practical. Partial approvals automatically create a
              revision for only the rejected piece, so nothing is lost.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
