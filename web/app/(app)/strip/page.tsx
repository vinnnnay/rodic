"use client";

import {
  CalendarDays,
  ChevronRight,
  Clock3,
  Download,
  Pause,
  Play,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { Card, Chainage, EmptyState, PageHeader, Skeleton, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import type { Explain, Package, RFI, Strip, StripLayer, StripRange } from "@/lib/types";
import { addDays, cn, formatDate, isoDate } from "@/lib/utils";

const COLORS: Record<StripRange["state"], string> = {
  APPROVED: "#16a34a",
  OPEN: "#f59e0b",
  REJECTED: "#e11d48",
  REVOKED: "#9f1239",
  NOT_STARTED: "#e2e8f0",
};

const REASON_TONE: Record<string, string> = {
  BELOW_NOT_APPROVED: "border-rose-200 bg-rose-50 text-rose-800",
  READY_NOT_REQUESTED: "border-sky-200 bg-sky-50 text-sky-800",
  AWAITING_INSPECTION: "border-amber-200 bg-amber-50 text-amber-900",
  REJECTED_NEEDS_RESUBMIT: "border-rose-200 bg-rose-50 text-rose-800",
  AT_RISK: "border-orange-200 bg-orange-50 text-orange-800",
  DONE: "border-emerald-200 bg-emerald-50 text-emerald-800",
};

type Selection = { layer: StripLayer; range: StripRange } | null;

export default function StripPage() {
  const { user } = useAuth();
  const [packages, setPackages] = useState<Package[]>([]);
  const [packageId, setPackageId] = useState<number | null>(null);
  const [strip, setStrip] = useState<Strip | null>(null);
  const [rfis, setRfis] = useState<RFI[]>([]);
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [asOn, setAsOn] = useState(localToday());
  const [selection, setSelection] = useState<Selection>(null);
  const [explain, setExplain] = useState<Explain | null>(null);
  const [stretchRfis, setStretchRfis] = useState<RFI[]>([]);
  const [panelLoading, setPanelLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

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
    const timer = window.setTimeout(() => {
      Promise.all([api.strip(packageId, asOn), api.rfis(`?package_id=${packageId}`)])
        .then(([stripData, rfiData]) => {
          if (!active) return;
          setStrip(stripData);
          setRfis(rfiData);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [packageId, asOn]);

  const selectedPackage = packages.find((row) => row.id === packageId) || null;
  const { minDate, maxDate, totalDays, index } = useMemo(() => {
    const eventDates: string[] = [];
    for (const rfi of rfis) {
      if (rfi.submitted_at) eventDates.push(rfi.submitted_at.slice(0, 10));
      if (rfi.decided_at) eventDates.push(rfi.decided_at.slice(0, 10));
      for (const segment of rfi.segments || []) {
        if (segment.approved_at) eventDates.push(segment.approved_at.slice(0, 10));
        if (segment.revoked_at) eventDates.push(segment.revoked_at.slice(0, 10));
      }
    }
    const today = localToday();
    const earliest = eventDates.length ? eventDates.sort()[0] : isoDate(addDays(new Date(), -90));
    const minDate = earliest < isoDate(addDays(new Date(), -120)) ? earliest : isoDate(addDays(new Date(), -120));
    const maxDate = today;
    const totalDays = Math.max(1, daysBetween(minDate, maxDate));
    const index = Math.min(totalDays, Math.max(0, daysBetween(minDate, asOn)));
    return { minDate, maxDate, totalDays, index };
  }, [rfis, asOn]);

  useEffect(() => {
    if (!playing) return;
    if (index >= totalDays) {
      setPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setAsOn((current) => {
        const currentIndex = daysBetween(minDate, current);
        if (currentIndex >= totalDays) {
          setPlaying(false);
          return current;
        }
        return dateFromIndex(minDate, currentIndex + 1);
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [playing, index, totalDays, minDate]);

  const loadPanel = useCallback(
    async (layer: StripLayer, range: StripRange) => {
      if (!packageId) return;
      setPanelLoading(true);
      try {
        const [explainData, stretchData] = await Promise.all([
          api.explain(packageId, layer.code, range.from_ch, range.to_ch, asOn),
          api.stretch(packageId, layer.code, range.from_ch, range.to_ch),
        ]);
        setExplain(explainData);
        setStretchRfis(stretchData.rfis);
      } catch {
        setExplain(null);
        setStretchRfis([]);
      } finally {
        setPanelLoading(false);
      }
    },
    [packageId, asOn],
  );

  useEffect(() => {
    if (selection) loadPanel(selection.layer, selection.range);
  }, [selection, loadPanel]);

  function chooseRange(layer: StripLayer, range: StripRange) {
    setSelection({ layer, range });
  }

  function exportPng() {
    const svg = svgRef.current;
    if (!svg || !strip) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("width", String(1100 * zoom));
    clone.setAttribute("height", String(baseHeight(strip.layers.length)));
    const xml = new XMLSerializer().serializeToString(clone);
    const image = new Image();
    const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    image.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = 2;
      canvas.width = 1100 * zoom * scale;
      canvas.height = baseHeight(strip.layers.length) * scale;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.drawImage(image, 0, 0, 1100 * zoom, baseHeight(strip.layers.length));
      URL.revokeObjectURL(url);
      const link = document.createElement("a");
      link.download = `${strip.package_code}-strip-${asOn}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    };
    image.src = url;
  }

  return (
    <div>
      <PageHeader
        eyebrow="Chainage × layer"
        title="Strip view"
        description="Every coloured interval is a segment. Drag the date scrubber to see exactly what the road looked like before the latest approvals. Click a stretch to ask why it is blocked."
        actions={
          <>
            <select
              value={packageId ?? ""}
              onChange={(event) => {
                setPackageId(Number(event.target.value));
                setSelection(null);
                setExplain(null);
              }}
              className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 outline-none"
            >
              {packages.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.code} · {row.name}
                </option>
              ))}
            </select>
            <button
              onClick={exportPng}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-slate-400"
            >
              <Download className="h-4 w-4" /> PNG
            </button>
          </>
        }
      />

      {strip ? (
        <Card className="mb-4 overflow-hidden">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  if (index >= totalDays) setAsOn(minDate);
                  setPlaying((value) => !value);
                }}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-ink text-white hover:bg-slate-800"
                title={playing ? "Pause time machine" : "Play time machine"}
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 pl-0.5" />}
              </button>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-600">Time machine</p>
                <p className="mt-0.5 text-xs font-semibold text-slate-800">
                  {asOn === maxDate ? "Live road" : `Viewing as on ${formatDate(asOn)}`}
                </p>
              </div>
            </div>
            <div className="relative flex-1 px-2">
              <input
                type="range"
                min={0}
                max={totalDays}
                value={index}
                onChange={(event) => {
                  setAsOn(dateFromIndex(minDate, Number(event.target.value)));
                  setPlaying(false);
                }}
                className="w-full"
              />
              <div className="pointer-events-none absolute inset-x-2 top-[22px] h-2">
                {rfis
                  .flatMap((rfi) => rfi.segments || [])
                  .flatMap((segment) => [segment.approved_at, segment.revoked_at])
                  .filter(Boolean)
                  .map((date, tickIndex) => {
                    const position = Math.min(100, Math.max(0, (daysBetween(minDate, String(date).slice(0, 10)) / totalDays) * 100));
                    return (
                      <span
                        key={`${date}-${tickIndex}`}
                        className="absolute top-0 h-1.5 w-1 -translate-x-1/2 rounded-full bg-amber-500"
                        style={{ left: `${position}%` }}
                      />
                    );
                  })}
              </div>
              <div className="mt-2 flex justify-between text-[10px] text-slate-400">
                <span>{formatDate(minDate)}</span>
                <span>{formatDate(maxDate)}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setAsOn(maxDate);
                  setPlaying(false);
                }}
                className={cn(
                  "rounded-lg border px-3 py-2 text-[11px] font-semibold",
                  asOn === maxDate
                    ? "border-amber-300 bg-amber-50 text-amber-800"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300",
                )}
              >
                Back to today
              </button>
              <div className="flex items-center rounded-lg border border-slate-200 bg-white">
                <button
                  onClick={() => setZoom((value) => Math.max(1, value - 0.5))}
                  className="p-2 text-slate-500 hover:text-slate-900"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <span className="min-w-[38px] text-center text-[10px] font-semibold text-slate-500">{zoom.toFixed(1)}×</span>
                <button
                  onClick={() => setZoom((value) => Math.min(8, value + 0.5))}
                  className="p-2 text-slate-500 hover:text-slate-900"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
          {asOn !== maxDate ? (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              <Clock3 className="h-4 w-4" />
              Viewing the road as on {formatDate(asOn)}. Workflow actions are disabled while time travelling.
            </div>
          ) : null}
        </Card>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[1.65fr_.75fr]">
        <Card className="min-w-0 overflow-hidden p-0" padding={false}>
          {loading || !strip ? (
            <div className="p-5">
              <Skeleton className="h-[340px] w-full" />
            </div>
          ) : (
            <div className="scrollbar-thin overflow-x-auto">
              <svg
                ref={svgRef}
                viewBox={`0 0 ${WIDTH} ${baseHeight(strip.layers.length)}`}
                style={{ width: `${WIDTH * zoom}px`, minWidth: "100%" }}
                className="strip-canvas block"
                role="img"
                aria-label="Road strip by layer and chainage"
              >
                <rect width={WIDTH} height={baseHeight(strip.layers.length)} fill="#ffffff" />
                <defs>
                  <pattern id="riskHatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="7" height="7" fill="#16a34a" />
                    <line x1="0" y1="0" x2="0" y2="7" stroke="#be123c" strokeWidth="3" opacity="0.7" />
                  </pattern>
                </defs>
                <StripAxis strip={strip} />
                {strip.layers.map((layer, rowIndex) => {
                  const y = TOP + rowIndex * ROW_H;
                  return (
                    <g key={layer.id}>
                      <text x={12} y={y + ROW_H / 2 + 2} fontSize="11" fontWeight="700" fill="#334155">
                        {layer.code}
                      </text>
                      <text x={12} y={y + ROW_H / 2 + 15} fontSize="8" fill="#94a3b8">
                        {layer.km_done.toFixed(2)} km
                      </text>
                      <rect
                        x={LEFT}
                        y={y + 8}
                        width={INNER}
                        height={ROW_H - 16}
                        fill="#f1f5f9"
                        stroke="#e2e8f0"
                        strokeWidth="0.5"
                      />
                      {layer.ranges.map((range, rangeIndex) => {
                        const x = xFor(strip, range.start_m);
                        const width = Math.max(1, xFor(strip, range.end_m) - x);
                        const selected =
                          selection?.layer.id === layer.id &&
                          selection?.range.start_m === range.start_m &&
                          selection?.range.end_m === range.end_m;
                        return (
                          <g key={`${range.start_m}-${range.end_m}-${rangeIndex}`}>
                            <rect
                              x={x}
                              y={y + 8}
                              width={width}
                              height={ROW_H - 16}
                              fill={range.at_risk ? "url(#riskHatch)" : COLORS[range.state]}
                              stroke={selected ? "#0f172a" : "#ffffff"}
                              strokeWidth={selected ? 2 : 0.6}
                              className="cursor-pointer"
                              onClick={() => chooseRange(layer, range)}
                            >
                              <title>
                                {layer.code} {range.from_ch}–{range.to_ch} · {range.state}
                                {range.number ? ` · ${range.number}` : ""}
                              </title>
                            </rect>
                            {width > 48 && range.state !== "NOT_STARTED" ? (
                              <text
                                x={x + 4}
                                y={y + ROW_H / 2 + 2}
                                fontSize="8"
                                fontWeight="700"
                                fill="#ffffff"
                                pointerEvents="none"
                              >
                                {range.from_ch}
                              </text>
                            ) : null}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
                <line
                  x1={LEFT}
                  y1={TOP + strip.layers.length * ROW_H + 4}
                  x2={LEFT + INNER}
                  y2={TOP + strip.layers.length * ROW_H + 4}
                  stroke="#cbd5e1"
                />
              </svg>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 px-5 py-3 text-[10px] text-slate-500">
            <Legend color={COLORS.APPROVED} label="Approved" />
            <Legend color={COLORS.OPEN} label="Open / inspection" />
            <Legend color={COLORS.REJECTED} label="Rejected" />
            <Legend color={COLORS.REVOKED} label="Revoked" />
            <Legend color={COLORS.NOT_STARTED} label="Not started" />
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm hatch border border-rose-300" /> At risk
            </span>
          </div>
        </Card>

        <div className="space-y-4">
          {selection ? (
            <Card>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-600">
                    Why is this {selection.layer.code} stretch {selection.range.state === "APPROVED" ? "done" : "like this"}?
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-slate-900">
                    {selection.range.from_ch} → {selection.range.to_ch}
                  </p>
                </div>
                <button onClick={() => setSelection(null)} className="text-xs text-slate-400 hover:text-slate-700">
                  Clear
                </button>
              </div>

              <div className="mt-4 space-y-2">
                {panelLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : explain?.segments.length ? (
                  explain.segments.map((segment) => (
                    <div key={`${segment.start_m}-${segment.reason}`} className={cn("rounded-xl border p-3", REASON_TONE[segment.reason])}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[9px] font-bold uppercase tracking-wider">{segment.reason.replaceAll("_", " ")}</span>
                        <span className="font-mono text-[9px] opacity-80">
                          {segment.from_ch}–{segment.to_ch}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-5">{segment.message}</p>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-500">No explanation available.</p>
                )}
              </div>

              <div className="mt-5 border-t border-slate-100 pt-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  RFIs touching this stretch
                </p>
                <div className="mt-2 space-y-2">
                  {stretchRfis.length === 0 ? (
                    <p className="text-xs text-slate-500">No RFI exists here yet.</p>
                  ) : (
                    stretchRfis.slice(0, 5).map((rfi) => (
                      <Link
                        key={rfi.id}
                        href={`/rfis/${rfi.id}`}
                        className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 hover:border-amber-200"
                      >
                        <div>
                          <p className="font-mono text-[11px] font-semibold text-slate-800">{rfi.number}</p>
                          <p className="mt-0.5">
                            <Chainage from={rfi.requested_span.from_ch} to={rfi.requested_span.to_ch} />
                          </p>
                        </div>
                        <StatusBadge status={rfi.status} />
                      </Link>
                    ))
                  )}
                </div>
                {user?.role === "contractor" && selection.layer && (
                  <Link
                    href={`/rfis/new?layer=${selection.layer.id}&from=${encodeURIComponent(selection.range.from_ch)}&to=${encodeURIComponent(selection.range.to_ch)}`}
                    className="mt-3 flex items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    Raise RFI on this stretch <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            </Card>
          ) : (
            <Card>
              <div className="flex items-start gap-3">
                <span className="rounded-lg bg-amber-100 p-2 text-amber-700">
                  <Search className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Click any stretch</h2>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    The server partitions the clicked range at every relevant boundary and returns a reason per
                    sub-range: lower layer missing, ready but not requested, waiting for inspection, rejected or done.
                  </p>
                </div>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-2">
                {strip?.layers
                  .slice()
                  .reverse()
                  .slice(0, 4)
                  .map((layer) => (
                    <div key={layer.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                      <p className="text-[10px] font-bold text-slate-600">{layer.code}</p>
                      <p className="mt-1 text-lg font-bold text-slate-900">{layer.km_done.toFixed(2)}</p>
                      <p className="text-[9px] text-slate-400">km approved</p>
                    </div>
                  ))}
              </div>
            </Card>
          )}

          <Card>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">As-on snapshot</p>
                <p className="mt-1 text-sm font-semibold text-slate-800">{strip ? formatDate(strip.as_on) : "—"}</p>
              </div>
              <CalendarDays className="h-5 w-5 text-slate-300" />
            </div>
            <div className="mt-4 space-y-2">
              {strip?.layers.map((layer) => (
                <div key={layer.id} className="flex items-center gap-2">
                  <span className="w-10 text-[10px] font-bold text-slate-500">{layer.code}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{
                        width: `${Math.min(100, (layer.km_done / ((strip.end_m - strip.start_m) / 1000)) * 100)}%`,
                      }}
                    />
                  </div>
                  <span className="w-12 text-right font-mono text-[9px] text-slate-400">{layer.km_done.toFixed(2)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

const WIDTH = 1100;
const ROW_H = 42;
const TOP = 30;
const LEFT = 58;
const INNER = WIDTH - LEFT - 18;

function baseHeight(layers: number) {
  return TOP + layers * ROW_H + 34;
}

function xFor(strip: Strip, metres: number) {
  return LEFT + ((metres - strip.start_m) / (strip.end_m - strip.start_m)) * INNER;
}

function StripAxis({ strip }: { strip: Strip }) {
  const ticks: number[] = [];
  const span = strip.end_m - strip.start_m;
  const step = span > 15000 ? 2000 : 1000;
  for (let value = strip.start_m; value <= strip.end_m; value += step) ticks.push(value);
  return (
    <g>
      {ticks.map((value) => {
        const x = xFor(strip, value);
        return (
          <g key={value}>
            <line x1={x} y1={TOP - 5} x2={x} y2={TOP + strip.layers.length * ROW_H} stroke="#e2e8f0" strokeWidth="0.6" strokeDasharray="2 4" />
            <text x={x} y={TOP - 10} textAnchor="middle" fontSize="8" fill="#94a3b8">
              {`${Math.floor(value / 1000)}+${String(value % 1000).padStart(3, "0")}`}
            </text>
          </g>
        );
      })}
      <text x={12} y={TOP - 10} fontSize="8" fill="#94a3b8">
        LAYER
      </text>
    </g>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} /> {label}
    </span>
  );
}

function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function daysBetween(from: string, to: string) {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

function dateFromIndex(from: string, offset: number) {
  const date = new Date(`${from}T00:00:00`);
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
