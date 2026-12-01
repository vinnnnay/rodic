"use client";

import { AlertCircle, ArrowUpRight, FileSpreadsheet, Upload, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/components/toast";
import { Card, EmptyState, PageHeader, Skeleton, StatCard } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import type { Dashboard, DashboardLayer, Package, PlanUpload, StuckReport } from "@/lib/types";
import { cn } from "@/lib/utils";

export default function DashboardPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [packages, setPackages] = useState<Package[]>([]);
  const [packageId, setPackageId] = useState<number | null>(null);
  const [data, setData] = useState<Dashboard | null>(null);
  const [stuck, setStuck] = useState<StuckReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PlanUpload | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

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
    let active = true;
    setLoading(true);
    const row = packages.find((entry) => entry.id === packageId);
    Promise.all([api.dashboard(packageId), row ? api.stuck(row.code).catch(() => null) : Promise.resolve(null)])
      .then(([dashboard, stuckData]) => {
        if (!active) return;
        setData(dashboard);
        setStuck(stuckData);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [packageId, packages]);

  const totals = useMemo(() => {
    if (!data) return { planned: 0, actual: 0, behind: 0 };
    return {
      planned: data.layers.reduce((sum, layer) => sum + layer.planned_km, 0),
      actual: data.layers.reduce((sum, layer) => sum + layer.actual_km, 0),
      behind: Math.max(0, ...data.layers.map((layer) => layer.days_behind)),
    };
  }, [data]);

  async function previewFile(selected: File) {
    setFile(selected);
    setUploadError(null);
    setUploading(true);
    try {
      setPreview(await api.uploadPlan(selected, true));
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : "Could not validate the CSV");
    } finally {
      setUploading(false);
    }
  }

  async function confirmUpload() {
    if (!file || !packageId) return;
    setUploading(true);
    setUploadError(null);
    try {
      const result = await api.uploadPlan(file, false);
      toast.push("success", "Plan saved", `${result.saved} rows applied.`);
      setPreview(null);
      setFile(null);
      setData(await api.dashboard(packageId));
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : "Could not save the plan");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="PM cockpit"
        title="Plan vs actual"
        description="Planned cumulative is linear inside each month. Actual cumulative only counts approved segments as on each date, so the gap is real progress, not paperwork."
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

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Planned to date" value={`${totals.planned.toFixed(2)} km`} hint="All layers, cumulative" />
        <StatCard label="Approved to date" value={`${totals.actual.toFixed(2)} km`} hint="Only APPROVED segments" tone="green" />
        <StatCard
          label="Variance"
          value={`${(totals.actual - totals.planned).toFixed(2)} km`}
          hint={totals.actual >= totals.planned ? "Ahead of plan" : "Behind plan"}
          tone={totals.actual >= totals.planned ? "green" : "red"}
        />
        <StatCard
          label="Worst days behind"
          value={totals.behind}
          hint={totals.behind === 0 ? "No layer is behind" : "Crossed first on the plan curve"}
          tone={totals.behind > 0 ? "red" : "default"}
        />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[1.5fr_.8fr]">
        <div className="space-y-5">
          <Card>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Cumulative curve by layer</h2>
                <p className="mt-0.5 text-xs text-slate-500">Dashed is plan · solid is approved actual</p>
              </div>
              <div className="flex items-center gap-3 text-[10px] text-slate-500">
                <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-slate-400" /> plan</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-emerald-600" /> actual</span>
              </div>
            </div>
            {loading || !data ? (
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {[0, 1, 2, 3].map((row) => (
                  <Skeleton key={row} className="h-40 w-full" />
                ))}
              </div>
            ) : (
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {data.layers.map((layer) => (
                  <LayerChart key={layer.id} layer={layer} />
                ))}
              </div>
            )}
          </Card>

          <Card>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Days behind by layer</h2>
                <p className="mt-0.5 text-xs text-slate-500">Today minus the date the plan first reached today's actual km.</p>
              </div>
              <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-500">
                {data?.today || ""}
              </span>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {data?.layers.map((layer) => (
                <div
                  key={layer.id}
                  className={cn(
                    "rounded-xl border p-3",
                    layer.days_behind > 14
                      ? "border-rose-200 bg-rose-50/50"
                      : layer.days_behind > 0
                        ? "border-amber-200 bg-amber-50/50"
                        : "border-emerald-200 bg-emerald-50/50",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-slate-800">{layer.code}</p>
                    <p
                      className={cn(
                        "text-lg font-bold",
                        layer.days_behind > 14 ? "text-rose-700" : layer.days_behind > 0 ? "text-amber-700" : "text-emerald-700",
                      )}
                    >
                      {layer.days_behind}
                    </p>
                  </div>
                  <p className="text-[10px] text-slate-500">
                    {layer.actual_km.toFixed(2)} / {layer.planned_km.toFixed(2)} km
                  </p>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          {user?.role !== "engineer" ? (
            <Card>
              <div className="flex items-start gap-3">
                <span className="rounded-lg bg-amber-100 p-2 text-amber-700">
                  <FileSpreadsheet className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Upload monthly plan</h2>
                  <p className="mt-0.5 text-xs leading-5 text-slate-500">
                    CSV columns: package, layer, month, planned_km. Preview is validated before a single row is saved.
                  </p>
                </div>
              </div>
              <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center hover:border-amber-400">
                <Upload className="h-5 w-5 text-slate-400" />
                <span className="mt-2 text-xs font-semibold text-slate-700">
                  {file ? file.name : "Choose a CSV file"}
                </span>
                <span className="mt-0.5 text-[10px] text-slate-400">UTF-8 · max 2 MB</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(event) => {
                    const selected = event.target.files?.[0];
                    if (selected) previewFile(selected);
                  }}
                />
              </label>

              {uploading ? <p className="mt-3 text-xs text-slate-500">Validating…</p> : null}
              {uploadError ? (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {uploadError}
                </div>
              ) : null}

              {preview ? (
                <div className="mt-4 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      {preview.valid ? `${preview.rows} rows ready` : `${preview.errors.length} errors`}
                    </p>
                    <button onClick={() => { setPreview(null); setFile(null); }} className="text-slate-400 hover:text-slate-700">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  {preview.errors.length ? (
                    <div className="max-h-32 overflow-auto p-3 text-[11px] text-rose-700">
                      {preview.errors.map((error, index) => (
                        <p key={index}>Line {error.line}: {error.message}</p>
                      ))}
                    </div>
                  ) : (
                    <div className="max-h-48 overflow-auto">
                      <table className="w-full text-left text-[10px]">
                        <thead className="bg-slate-50 text-slate-400">
                          <tr>
                            <th className="px-3 py-1.5">Layer</th>
                            <th className="px-3 py-1.5">Month</th>
                            <th className="px-3 py-1.5 text-right">km</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {preview.preview?.slice(0, 12).map((row) => (
                            <tr key={row.line}>
                              <td className="px-3 py-1.5 font-semibold text-slate-700">{row.layer}</td>
                              <td className="px-3 py-1.5 text-slate-500">{row.month}</td>
                              <td className="px-3 py-1.5 text-right font-mono text-slate-600">{row.planned_km}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <button
                    onClick={confirmUpload}
                    disabled={!preview.valid || uploading}
                    className="m-2 rounded-lg bg-ink px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                  >
                    Save this plan
                  </button>
                </div>
              ) : null}
            </Card>
          ) : null}

          <Card>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Stuck stretches</h2>
                <p className="mt-0.5 text-xs text-slate-500">Lower-layer work ageing without an upper-layer RFI.</p>
              </div>
              <ArrowUpRight className="h-4 w-4 text-slate-300" />
            </div>
            <div className="mt-3 space-y-2">
              {!stuck?.stuck_stretches.length ? (
                <EmptyState title="No stuck stretches" description="Every approved lower-layer interval has an upper-layer RFI in flight." />
              ) : (
                stuck.stuck_stretches.slice(0, 6).map((item, index) => (
                  <div key={`${item.layer_code}-${index}`} className="rounded-xl border border-rose-100 bg-rose-50/60 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[9px] font-bold uppercase tracking-wider text-rose-700">
                        {item.lower_layer_code} → {item.layer_code}
                      </span>
                      <span className="font-mono text-[10px] text-rose-700">{item.from_ch}</span>
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-slate-600">
                      {item.from_ch} → {item.to_ch}
                    </p>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="bg-ink text-white">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-400">Reading the curve</p>
            <p className="mt-2 text-xs leading-6 text-slate-300">
              A day with no approval adds nothing to actual. That is deliberate: inspection requests and submitted
              RFIs are visible in workflow, but they cannot inflate the PM's km.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

function LayerChart({ layer }: { layer: DashboardLayer }) {
  const width = 430;
  const height = 150;
  const pad = 18;
  const series = layer.series;
  const max = Math.max(1, ...series.map((point) => Math.max(point.planned_km, point.actual_km))) * 1.1;
  const x = (index: number) => pad + (index / Math.max(1, series.length - 1)) * (width - pad * 2);
  const y = (value: number) => height - pad - (value / max) * (height - pad * 2);
  const planPath = series.map((point, index) => `${index === 0 ? "M" : "L"} ${x(index)} ${y(point.planned_km)}`).join(" ");
  const actualPath = series.map((point, index) => `${index === 0 ? "M" : "L"} ${x(index)} ${y(point.actual_km)}`).join(" ");
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/40 p-3">
      <div className="mb-1 flex items-center justify-between">
        <div>
          <p className="text-[11px] font-bold text-slate-800">{layer.code}</p>
          <p className="text-[9px] text-slate-400">{layer.name}</p>
        </div>
        <div className="text-right">
          <p className="font-mono text-[10px] text-slate-600">
            {layer.actual_km.toFixed(2)} / {layer.planned_km.toFixed(2)}
          </p>
          <p
            className={cn(
              "text-[9px] font-bold",
              layer.variance_km >= 0 ? "text-emerald-600" : "text-rose-600",
            )}
          >
            {layer.variance_km >= 0 ? "+" : ""}
            {layer.variance_km.toFixed(2)} km
          </p>
        </div>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full">
        {[0.25, 0.5, 0.75].map((fraction) => (
          <line
            key={fraction}
            x1={pad}
            y1={height - pad - fraction * (height - pad * 2)}
            x2={width - pad}
            y2={height - pad - fraction * (height - pad * 2)}
            stroke="#e2e8f0"
            strokeDasharray="2 4"
          />
        ))}
        <path d={planPath} fill="none" stroke="#94a3b8" strokeWidth="1.5" strokeDasharray="4 3" />
        <path d={actualPath} fill="none" stroke="#059669" strokeWidth="2" />
        <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="#cbd5e1" />
      </svg>
      <div className="flex justify-between text-[8px] text-slate-400">
        <span>{series[0]?.date?.slice(5) || ""}</span>
        <span>{series[series.length - 1]?.date?.slice(5) || ""}</span>
      </div>
    </div>
  );
}
