"use client";

import {
  CalendarDays,
  ChevronRight,
  Clock3,
  Download,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useAuth } from "@/components/auth-provider";
import { Card, Chainage, PageHeader, Skeleton, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import {
  MIN_WINDOW_M,
  clamp,
  formatChainage,
  normalizeWindow,
  panWindow,
  parseChainageInput,
  resizeWindow,
  type ChainageWindow,
} from "@/lib/minimap";
import type {
  CrossSection,
  CrossStatus,
  Explain,
  Heatmap,
  HeatmapBucket,
  Package,
  RFI,
  Strip,
  StripLayer,
  StripRange,
} from "@/lib/types";
import { addDays, cn, formatDate, isoDate } from "@/lib/utils";

const COLORS: Record<StripRange["state"], string> = {
  APPROVED: "#16a34a",
  OPEN: "#f59e0b",
  REJECTED: "#e11d48",
  REVOKED: "#9f1239",
  NOT_STARTED: "#e2e8f0",
};

const CROSS_TONES: Record<CrossStatus, { fill: string; ink: string; label: string }> = {
  APPROVED: { fill: "#dcfce7", ink: "#166534", label: "Approved" },
  UNDER_INSPECTION: { fill: "#fef3c7", ink: "#92400e", label: "Under inspection" },
  REJECTED: { fill: "#ffe4e6", ink: "#9f1239", label: "Rejected" },
  NOT_STARTED: { fill: "#eef2f7", ink: "#64748b", label: "Not started" },
  AT_RISK: { fill: "#ffedd5", ink: "#c2410c", label: "At risk" },
};

const REASON_TONE: Record<string, string> = {
  BELOW_NOT_APPROVED: "border-rose-200 bg-rose-50 text-rose-800",
  READY_NOT_REQUESTED: "border-sky-200 bg-sky-50 text-sky-800",
  AWAITING_INSPECTION: "border-amber-200 bg-amber-50 text-amber-900",
  REJECTED_NEEDS_RESUBMIT: "border-rose-200 bg-rose-50 text-rose-800",
  AT_RISK: "border-orange-200 bg-orange-50 text-orange-800",
  DONE: "border-emerald-200 bg-emerald-50 text-emerald-800",
};

const BUCKET_CHOICES = [50, 100, 250, 500] as const;

type Selection = { layer: StripLayer; range: StripRange } | null;

export default function StripPage() {
  const { user } = useAuth();
  const [packages, setPackages] = useState<Package[]>([]);
  const [packageId, setPackageId] = useState<number | null>(null);
  const [strip, setStrip] = useState<Strip | null>(null);
  const [rfis, setRfis] = useState<RFI[]>([]);
  const [loading, setLoading] = useState(true);
  const [plotWidth, setPlotWidth] = useState(1100);
  const [asOn, setAsOn] = useState(localToday());
  const [selection, setSelection] = useState<Selection>(null);
  const [explain, setExplain] = useState<Explain | null>(null);
  const [stretchRfis, setStretchRfis] = useState<RFI[]>([]);
  const [panelLoading, setPanelLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [heatmapOn, setHeatmapOn] = useState(false);
  const [bucketM, setBucketM] = useState<number>(100);
  const [heatmap, setHeatmap] = useState<Heatmap | null>(null);
  const [heatmapLoading, setHeatmapLoading] = useState(false);
  const [view, setView] = useState<ChainageWindow>({ start_m: 0, end_m: 20_000 });
  const [crossPoint, setCrossPoint] = useState<number | null>(null);
  const [crossSection, setCrossSection] = useState<CrossSection | null>(null);
  const [crossLoading, setCrossLoading] = useState(false);
  const [chainageInput, setChainageInput] = useState("10+600");
  const svgRef = useRef<SVGSVGElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!strip) return;
    setView({ start_m: strip.start_m, end_m: strip.end_m });
    setCrossPoint((current) => {
      if (current !== null && current >= strip.start_m && current < strip.end_m) return current;
      return Math.min(strip.start_m + 10_600, Math.max(strip.start_m, strip.end_m - 1));
    });
    setChainageInput(formatChainage(Math.min(strip.start_m + 10_600, strip.end_m - 1)));
  }, [strip?.package_id, strip?.start_m, strip?.end_m]);

  useEffect(() => {
    const node = plotRef.current;
    if (!node) return;
    const measure = () => setPlotWidth(Math.max(480, Math.round(node.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [strip?.package_id, loading]);

  const chartWidth = plotWidth;
  const innerWidth = Math.max(120, chartWidth - LEFT - RIGHT_PAD);
  const fullSpan = strip ? Math.max(1, strip.end_m - strip.start_m) : 1;
  const zoomFactor = strip ? fullSpan / Math.max(1, view.end_m - view.start_m) : 1;

  useEffect(() => {
    if (!packageId || !heatmapOn) {
      setHeatmap(null);
      return;
    }
    let active = true;
    setHeatmapLoading(true);
    api
      .heatmap(packageId, bucketM, asOn)
      .then((data) => {
        if (active) setHeatmap(data);
      })
      .catch(() => {
        if (active) setHeatmap(null);
      })
      .finally(() => {
        if (active) setHeatmapLoading(false);
      });
    return () => {
      active = false;
    };
  }, [packageId, heatmapOn, bucketM, asOn]);

  useEffect(() => {
    if (!packageId || crossPoint === null) {
      setCrossSection(null);
      return;
    }
    let active = true;
    setCrossLoading(true);
    api
      .crossSection(packageId, crossPoint, asOn)
      .then((data) => {
        if (active) setCrossSection(data);
      })
      .catch(() => {
        if (active) setCrossSection(null);
      })
      .finally(() => {
        if (active) setCrossLoading(false);
      });
    return () => {
      active = false;
    };
  }, [packageId, crossPoint, asOn]);

  const { minDate, maxDate, totalDays, index } = useMemo(() => {    const eventDates: string[] = [];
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

  const heatBuckets = useMemo(() => {
    const grouped = new Map<string, HeatmapBucket[]>();
    for (const bucket of heatmap?.buckets ?? []) {
      const list = grouped.get(bucket.layer) ?? [];
      list.push(bucket);
      grouped.set(bucket.layer, list);
    }
    return grouped;
  }, [heatmap]);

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

  function handleStripClick(event: ReactMouseEvent<SVGSVGElement>) {
    if (!strip) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * chartWidth;
    if (svgX < LEFT || svgX > LEFT + innerWidth) return;
    const ratio = (svgX - LEFT) / innerWidth;
    const metres = view.start_m + ratio * (view.end_m - view.start_m);
    const point = Math.round(clamp(metres, strip.start_m, strip.end_m - 1));
    setCrossPoint(point);
    setChainageInput(formatChainage(point));
  }

  function zoomWindow(factor: number) {
    if (!strip) return;
    const bounds = { start_m: strip.start_m, end_m: strip.end_m };
    const current = view.end_m - view.start_m;
    const next = clamp(current * factor, Math.min(MIN_WINDOW_M, fullSpan), fullSpan);
    const centre = (view.start_m + view.end_m) / 2;
    setView(normalizeWindow(centre - next / 2, centre + next / 2, bounds));
  }

  function inspectChainage(value: string) {
    if (!strip) return;
    const parsed = parseChainageInput(value);
    if (parsed === null) return;
    const point = Math.round(clamp(parsed, strip.start_m, strip.end_m - 1));
    setCrossPoint(point);
    setChainageInput(formatChainage(point));
    const bounds = { start_m: strip.start_m, end_m: strip.end_m };
    if (point < view.start_m || point >= view.end_m) {
      setView(normalizeWindow(point - 1_000, point + 1_000, bounds));
    }
  }

  function exportPng() {
    const svg = svgRef.current;
    if (!svg || !strip) return;
    const height = baseHeight(strip.layers.length);
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("width", String(chartWidth));
    clone.setAttribute("height", String(height));
    const xml = new XMLSerializer().serializeToString(clone);
    const image = new Image();
    const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    image.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = 2;
      canvas.width = chartWidth * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.drawImage(image, 0, 0, chartWidth, height);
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
        description="Every coloured interval is a segment. Drag the date scrubber to see exactly what the road looked like before the latest approvals. Click a stretch to ask why it is blocked, or click the map to inspect the layer stack."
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
              onClick={() => setHeatmapOn((value) => !value)}
              className={cn(
                "inline-flex h-10 items-center gap-2 rounded-xl border px-3 text-xs font-semibold",
                heatmapOn
                  ? "border-rose-300 bg-rose-50 text-rose-700"
                  : "border-slate-300 bg-white text-slate-700 hover:border-slate-400",
              )}
              title="Toggle the rejection heatmap"
            >
              <Flame className="h-4 w-4" /> Heatmap
            </button>
            {heatmapOn ? (
              <select
                value={bucketM}
                onChange={(event) => setBucketM(Number(event.target.value))}
                className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 outline-none"
                title="Heatmap bucket width"
              >
                {BUCKET_CHOICES.map((value) => (
                  <option key={value} value={value}>
                    {value} m buckets
                  </option>
                ))}
              </select>
            ) : null}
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
                  onClick={() => zoomWindow(1.6)}
                  className="p-2 text-slate-500 hover:text-slate-900"
                  title="Zoom out"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <span className="min-w-[38px] text-center text-[10px] font-semibold text-slate-500">{zoomFactor.toFixed(1)}×</span>
                <button
                  onClick={() => zoomWindow(1 / 1.6)}
                  className="p-2 text-slate-500 hover:text-slate-900"
                  title="Zoom in"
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

      {strip ? (
        <Card className="mb-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">Mini-map</p>
              <p className="mt-1 text-xs font-semibold text-slate-800">
                Viewing {formatChainage(view.start_m)} to {formatChainage(view.end_m)}
              </p>
            </div>
            <button
              onClick={() => setView({ start_m: strip.start_m, end_m: strip.end_m })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-semibold text-slate-600 hover:border-slate-300"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset view
            </button>
          </div>
          <div className="mt-3">
            <MiniMap strip={strip} view={view} onChange={setView} crossPoint={crossPoint} />
          </div>
          <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
            <span>{formatChainage(strip.start_m)}</span>
            <span>Drag the window to pan · drag either edge to zoom</span>
            <span>{formatChainage(strip.end_m)}</span>
          </div>
        </Card>
      ) : null}

      <div className="grid items-start gap-5 xl:grid-cols-[1.65fr_.75fr]">
        <Card className="min-w-0 overflow-hidden p-0" padding={false}>
          {loading || !strip ? (
            <div className="p-5">
              <Skeleton className="h-[340px] w-full" />
            </div>
          ) : (
            <div ref={plotRef} className="overflow-hidden">
              <svg
                ref={svgRef}
                viewBox={`0 0 ${chartWidth} ${baseHeight(strip.layers.length)}`}
                style={{ width: "100%", height: baseHeight(strip.layers.length) }}
                className="strip-canvas block"
                role="img"
                aria-label="Road strip by layer and chainage"
                onClick={handleStripClick}
              >
                <rect width={chartWidth} height={baseHeight(strip.layers.length)} fill="#ffffff" />
                <defs>
                  <pattern id="riskHatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="7" height="7" fill="#16a34a" />
                    <line x1="0" y1="0" x2="0" y2="7" stroke="#be123c" strokeWidth="3" opacity="0.7" />
                  </pattern>
                  <linearGradient id="heatLegend" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#fff1f2" />
                    <stop offset="100%" stopColor="#be123c" />
                  </linearGradient>
                </defs>
                <StripAxis strip={strip} view={view} inner={innerWidth} />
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
                        width={innerWidth}
                        height={ROW_H - 16}
                        fill="#f1f5f9"
                        stroke="#e2e8f0"
                        strokeWidth="0.5"
                      />
                      {heatmapOn && heatmap ? (
                        (heatBuckets.get(layer.code) ?? []).map((bucket) => {
                          const visibleStart = Math.max(bucket.from_m, view.start_m);
                          const visibleEnd = Math.min(bucket.to_m, view.end_m);
                          if (visibleStart >= visibleEnd) return null;
                          const x = xFor(view, visibleStart, innerWidth);
                          const width = Math.max(1, xFor(view, visibleEnd, innerWidth) - x);
                          const selected =
                            selection?.layer.id === layer.id &&
                            selection.range.start_m === bucket.from_m &&
                            selection.range.end_m === bucket.to_m;
                          return (
                            <g key={`${layer.id}-${bucket.from_m}`}>
                              <rect
                                x={x}
                                y={y + 8}
                                width={width}
                                height={ROW_H - 16}
                                fill={heatColour(bucket.rejections, heatmap.max_rejections)}
                                stroke={selected ? "#0f172a" : "#ffffff"}
                                strokeWidth={selected ? 2 : 0.5}
                                className="cursor-pointer"
                                onClick={() => chooseRange(layer, bucketToRange(bucket))}
                              >
                                <title>{heatTitle(bucket)}</title>
                              </rect>
                              {width > 30 && bucket.rejections > 0 ? (
                                <text
                                  x={x + width / 2}
                                  y={y + ROW_H / 2 + 2}
                                  textAnchor="middle"
                                  fontSize="8"
                                  fontWeight="700"
                                  fill={heatInk(bucket.rejections, heatmap.max_rejections)}
                                  pointerEvents="none"
                                >
                                  {bucket.rejections}
                                </text>
                              ) : null}
                            </g>
                          );
                        })
                      ) : (
                        layer.ranges.map((range, rangeIndex) => {
                          const visibleStart = Math.max(range.start_m, view.start_m);
                          const visibleEnd = Math.min(range.end_m, view.end_m);
                          if (visibleStart >= visibleEnd) return null;
                          const x = xFor(view, visibleStart, innerWidth);
                          const width = Math.max(1, xFor(view, visibleEnd, innerWidth) - x);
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
                        })
                      )}
                    </g>
                  );
                })}
                <line
                  x1={LEFT}
                  y1={TOP + strip.layers.length * ROW_H + 4}
                  x2={LEFT + innerWidth}
                  y2={TOP + strip.layers.length * ROW_H + 4}
                  stroke="#cbd5e1"
                />
                {crossPoint !== null && crossPoint >= view.start_m && crossPoint <= view.end_m ? (
                  <line
                    x1={xFor(view, crossPoint, innerWidth)}
                    y1={TOP - 4}
                    x2={xFor(view, crossPoint, innerWidth)}
                    y2={TOP + strip.layers.length * ROW_H}
                    stroke="#2563eb"
                    strokeWidth="1.2"
                    strokeDasharray="3 3"
                    pointerEvents="none"
                  />
                ) : null}
              </svg>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 px-5 py-3 text-[10px] text-slate-500">
            {heatmapOn ? (
              <>
                <span className="font-semibold text-slate-600">Rejections per {bucketM} m bucket</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-slate-400">0</span>
                  <span className="h-2.5 w-28 rounded-sm" style={{ background: "linear-gradient(90deg,#fff1f2,#be123c)" }} />
                  <span className="text-slate-500">{heatmap?.max_rejections ?? 0}</span>
                </span>
                {heatmapLoading ? <span className="text-slate-400">Refreshing…</span> : null}
              </>
            ) : (
              <>
                <Legend color={COLORS.APPROVED} label="Approved" />
                <Legend color={COLORS.OPEN} label="Open / inspection" />
                <Legend color={COLORS.REJECTED} label="Rejected" />
                <Legend color={COLORS.REVOKED} label="Revoked" />
                <Legend color={COLORS.NOT_STARTED} label="Not started" />
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm hatch border border-rose-300" /> At risk
                </span>
              </>
            )}
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-sky-600">Layer cross-section</p>
                <p className="mt-1 font-mono text-sm font-semibold text-slate-900">
                  {crossSection?.chainage_label ?? (crossPoint !== null ? formatChainage(crossPoint) : "—")}
                </p>
                <p className="mt-0.5 text-[10px] text-slate-400">BC at the top · Embankment at the bottom</p>
              </div>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  inspectChainage(chainageInput);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  value={chainageInput}
                  onChange={(event) => setChainageInput(event.target.value)}
                  aria-label="Chainage to inspect"
                  className="h-8 w-20 rounded-lg border border-slate-200 bg-white px-2 font-mono text-[11px] text-slate-700 outline-none focus:border-sky-300"
                />
                <button
                  type="submit"
                  className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[10px] font-semibold text-sky-700 hover:bg-sky-100"
                >
                  Inspect
                </button>
              </form>
            </div>
            <div className="mt-4">
              {crossLoading ? (
                <Skeleton className="h-56 w-full" />
              ) : crossSection ? (
                <CrossSectionDiagram data={crossSection} />
              ) : (
                <p className="text-xs text-slate-500">Click the strip or type a chainage to inspect the six layers.</p>
              )}
            </div>
          </Card>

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

const ROW_H = 42;
const TOP = 30;
const LEFT = 58;
const RIGHT_PAD = 18;

const MINI_WIDTH = 1000;
const MINI_PAD = 4;
const MINI_TRACK = MINI_WIDTH - MINI_PAD * 2;
const MINI_ROW = 9;
const MINI_GAP = 2;
const MINI_HEIGHT = MINI_PAD * 2 + 6 * (MINI_ROW + MINI_GAP);

function baseHeight(layers: number) {
  return TOP + layers * ROW_H + 34;
}

function xFor(view: ChainageWindow, metres: number, inner: number) {
  const span = Math.max(1, view.end_m - view.start_m);
  return LEFT + ((metres - view.start_m) / span) * inner;
}

function StripAxis({ strip, view, inner }: { strip: Strip; view: ChainageWindow; inner: number }) {
  const ticks: number[] = [];
  const span = view.end_m - view.start_m;
  const roughStep = span > 15_000 ? 2000 : span > 5000 ? 1000 : span > 2000 ? 500 : 100;
  const step = Math.max(100, Math.ceil(roughStep / 100) * 100);
  const first = Math.ceil(view.start_m / step) * step;
  for (let value = first; value <= view.end_m; value += step) ticks.push(value);
  return (
    <g>
      {ticks.map((value) => {
        const x = xFor(view, value, inner);
        return (
          <g key={value}>
            <line x1={x} y1={TOP - 5} x2={x} y2={TOP + strip.layers.length * ROW_H} stroke="#e2e8f0" strokeWidth="0.6" strokeDasharray="2 4" />
            <text x={x} y={TOP - 10} textAnchor="middle" fontSize="8" fill="#94a3b8">
              {formatChainage(value)}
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

function MiniMap({
  strip,
  view,
  onChange,
  crossPoint,
}: {
  strip: Strip;
  view: ChainageWindow;
  onChange: (next: ChainageWindow) => void;
  crossPoint: number | null;
}) {
  const bounds = { start_m: strip.start_m, end_m: strip.end_m };
  const span = Math.max(1, bounds.end_m - bounds.start_m);
  const drag = useRef<{
    mode: "pan" | "start" | "end";
    startPx: number;
    startView: ChainageWindow;
  } | null>(null);

  const trackX = (metres: number) => MINI_PAD + ((metres - bounds.start_m) / span) * MINI_TRACK;
  const pixel = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return clamp(((event.clientX - rect.left) / rect.width) * MINI_WIDTH - MINI_PAD, 0, MINI_TRACK);
  };

  function onPointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    const px = pixel(event);
    const startX = trackX(view.start_m);
    const endX = trackX(view.end_m);
    const handleZone = 14;
    let mode: "pan" | "start" | "end" = "pan";

    if (Math.abs(px - startX) <= handleZone) {
      mode = "start";
    } else if (Math.abs(px - endX) <= handleZone) {
      mode = "end";
    } else if (px < startX || px > endX) {
      const centre = bounds.start_m + (px / MINI_TRACK) * span;
      const length = view.end_m - view.start_m;
      onChange(normalizeWindow(centre - length / 2, centre + length / 2, bounds));
    }

    drag.current = { mode, startPx: px, startView: view };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function onPointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    if (!drag.current) return;
    const px = pixel(event);
    if (drag.current.mode === "pan") {
      onChange(panWindow(drag.current.startView, px - drag.current.startPx, MINI_TRACK, bounds));
    } else {
      onChange(resizeWindow(drag.current.startView, drag.current.mode, px, MINI_TRACK, bounds));
    }
  }

  function onPointerUp(event: ReactPointerEvent<SVGSVGElement>) {
    drag.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // The pointer may already have been released by the browser.
    }
  }

  const brushX = trackX(view.start_m);
  const brushWidth = Math.max(2, trackX(view.end_m) - brushX);
  const crossX = crossPoint !== null ? trackX(crossPoint) : null;

  return (
    <svg
      viewBox={`0 0 ${MINI_WIDTH} ${MINI_HEIGHT}`}
      className="block w-full touch-none select-none"
      style={{ height: MINI_HEIGHT }}
      preserveAspectRatio="none"
      role="img"
      aria-label="Package overview with draggable chainage window"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <rect x={0} y={0} width={MINI_WIDTH} height={MINI_HEIGHT} fill="#ffffff" />
      {strip.layers.map((layer, index) => {
        const y = MINI_PAD + index * (MINI_ROW + MINI_GAP);
        return (
          <g key={layer.id}>
            <rect x={MINI_PAD} y={y} width={MINI_TRACK} height={MINI_ROW} fill="#f1f5f9" />
            {layer.ranges.map((range, rangeIndex) => {
              const x = trackX(range.start_m);
              const width = Math.max(1, trackX(range.end_m) - x);
              return (
                <rect
                  key={`${layer.id}-${range.start_m}-${range.end_m}-${rangeIndex}`}
                  x={x}
                  y={y}
                  width={width}
                  height={MINI_ROW}
                  fill={range.at_risk ? "#be123c" : COLORS[range.state]}
                >
                  <title>
                    {layer.code} {range.from_ch}–{range.to_ch} · {range.state}
                  </title>
                </rect>
              );
            })}
          </g>
        );
      })}
      <rect
        x={brushX}
        y={2}
        width={brushWidth}
        height={MINI_HEIGHT - 4}
        rx={3}
        fill="rgba(15, 23, 42, 0.10)"
        stroke="#0f172a"
        strokeWidth={1.1}
        pointerEvents="none"
      />
      <line x1={brushX} y1={2} x2={brushX} y2={MINI_HEIGHT - 2} stroke="#0f172a" strokeWidth={1.4} pointerEvents="none" />
      <line
        x1={brushX + brushWidth}
        y1={2}
        x2={brushX + brushWidth}
        y2={MINI_HEIGHT - 2}
        stroke="#0f172a"
        strokeWidth={1.4}
        pointerEvents="none"
      />
      {crossX !== null ? (
        <line
          x1={crossX}
          y1={1}
          x2={crossX}
          y2={MINI_HEIGHT - 1}
          stroke="#2563eb"
          strokeWidth={1.4}
          strokeDasharray="3 2"
          pointerEvents="none"
        />
      ) : null}
    </svg>
  );
}

function CrossSectionDiagram({ data }: { data: CrossSection }) {
  const rows = [...data.layers].reverse();
  const rowHeight = 44;
  const width = 336;
  const height = rows.length * rowHeight + 8;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="block w-full" role="img" aria-label={`Layer cross-section at ${data.chainage_label}`}>
      {rows.map((layer, index) => {
        const y = index * rowHeight + 4;
        const tone = CROSS_TONES[layer.status];
        const blocked = Boolean(layer.blocked_reason);
        const ink = blocked ? "#94a3b8" : tone.ink;
        return (
          <g key={layer.layer}>
            <rect
              x={0}
              y={y}
              width={width}
              height={rowHeight - 6}
              rx={7}
              fill={blocked ? "#f8fafc" : tone.fill}
              stroke={blocked ? "#cbd5e1" : tone.fill}
            >
              <title>
                {layer.layer_name}: {tone.label}
                {layer.rfi_number ? ` (${layer.rfi_number})` : ""}
                {layer.blocked_reason ? ` — ${layer.blocked_reason}` : ""}
              </title>
            </rect>
            <text x={10} y={y + 17} fontSize="11" fontWeight="700" fill={ink}>
              {layer.layer_name}
            </text>
            <text x={10} y={y + 31} fontSize="9" fill={ink}>
              {tone.label}
            </text>
            <text x={width - 10} y={y + 17} textAnchor="end" fontSize="9" fontWeight="600" fill={ink}>
              {layer.rfi_number ?? "—"}
            </text>
            <text x={width - 10} y={y + 31} textAnchor="end" fontSize="8" fill={ink}>
              {layer.blocked_reason ?? (layer.since ? formatDate(layer.since) : "")}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} /> {label}
    </span>
  );
}

function bucketToRange(bucket: HeatmapBucket): StripRange {
  return {
    start_m: bucket.from_m,
    end_m: bucket.to_m,
    from_ch: bucket.from_ch,
    to_ch: bucket.to_ch,
    length_m: bucket.to_m - bucket.from_m,
    state: "NOT_STARTED",
    rfi_id: null,
    number: null,
    rfi_status: null,
    at_risk: false,
    since: null,
  };
}

function heatTitle(bucket: HeatmapBucket): string {
  const noun = bucket.rejections === 1 ? "rejection" : "rejections";
  return `${bucket.rejections} ${noun} on ${bucket.layer}, ${bucket.from_ch} to ${bucket.to_ch}`;
}

function heatColour(count: number, max: number): string {
  if (count <= 0) return "#fff7f8";
  const ratio = max > 0 ? Math.min(1, count / max) : 1;
  const alpha = 0.2 + ratio * 0.8;
  return `rgba(190, 18, 60, ${alpha.toFixed(3)})`;
}

function heatInk(count: number, max: number): string {
  const ratio = max > 0 ? count / max : 1;
  return ratio > 0.45 ? "#ffffff" : "#7f1d1d";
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
