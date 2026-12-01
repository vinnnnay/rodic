"use client";

import { FilePlus2, Filter, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { Card, Chainage, EmptyState, PageHeader, Skeleton, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import type { Package, RFI } from "@/lib/types";
import { cn, formatDate, relativeDays } from "@/lib/utils";

const FILTERS = ["ALL", "DRAFT", "SUBMITTED", "SCHEDULED", "INSPECTED", "APPROVED", "PARTLY_APPROVED", "REJECTED"];

export default function RfiRegisterPage() {
  const { user } = useAuth();
  const [packages, setPackages] = useState<Package[]>([]);
  const [rfis, setRfis] = useState<RFI[]>([]);
  const [status, setStatus] = useState("ALL");
  const [layer, setLayer] = useState("ALL");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    api
      .packages()
      .then(async (rows) => {
        if (!active) return;
        setPackages(rows);
        const selected = rows.find((row) => row.id === user.package_id) || rows[0];
        const data = await api.rfis(selected ? `?package_id=${selected.id}` : "");
        if (active) setRfis(data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const layers = packages.flatMap((row) => row.layers).filter((row, index, all) => all.findIndex((x) => x.id === row.id) === index);

  const filtered = useMemo(() => {
    return rfis.filter((row) => {
      if (status !== "ALL" && row.status !== status) return false;
      if (layer !== "ALL" && row.layer.code !== layer) return false;
      if (search) {
        const haystack = `${row.number} ${row.description} ${row.requested_span.from_ch} ${row.requested_span.to_ch}`.toLowerCase();
        if (!haystack.includes(search.toLowerCase())) return false;
      }
      return true;
    });
  }, [rfis, status, layer, search]);

  return (
    <div>
      <PageHeader
        eyebrow="Register"
        title="RFI register"
        description="Every segment, revision and decision in one chainage-aware record. Status is changed only through workflow actions, never by editing a field."
        actions={
          user?.role === "contractor" || user?.role === "admin" ? (
            <Link
              href="/rfis/new"
              className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <FilePlus2 className="h-4 w-4" /> Raise RFI
            </Link>
          ) : null
        }
      />

      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search number, description or chainage…"
              className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
            />
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Filter className="h-3.5 w-3.5" />
            Filter
          </div>
          <select
            value={layer}
            onChange={(event) => setLayer(event.target.value)}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 outline-none focus:border-amber-500"
          >
            <option value="ALL">All layers</option>
            {layers.map((row) => (
              <option key={row.id} value={row.code}>
                {row.code} · {row.name}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {FILTERS.map((item) => (
            <button
              key={item}
              onClick={() => setStatus(item)}
              className={cn(
                "rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wide transition",
                status === item
                  ? "border-ink bg-ink text-white"
                  : "border-slate-200 bg-white text-slate-500 hover:border-slate-300",
              )}
            >
              {item.replace("_", " ")}
            </button>
          ))}
        </div>
      </Card>

      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((row) => (
            <Skeleton key={row} className="h-20 w-full" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={FilePlus2}
          title="No RFIs match this view"
          description="Try a different status, layer or search term. Drafts only appear after you create them."
        />
      ) : (
        <Card padding={false} className="overflow-hidden">
          <div className="hidden grid-cols-[130px_1fr_180px_150px_130px_28px] gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 lg:grid">
            <span>Number</span>
            <span>Stretch</span>
            <span>Status</span>
            <span>Submitted</span>
            <span>Engineer</span>
            <span />
          </div>
          <div className="divide-y divide-slate-100">
            {filtered.map((rfi) => {
              const overdue =
                ["SUBMITTED", "SCHEDULED"].includes(rfi.status) &&
                rfi.submitted_at &&
                Date.now() - new Date(rfi.submitted_at).getTime() > 48 * 3_600_000;
              return (
                <Link
                  key={rfi.id}
                  href={`/rfis/${rfi.id}`}
                  className="grid gap-2 px-5 py-4 transition hover:bg-slate-50/80 lg:grid-cols-[130px_1fr_180px_150px_130px_28px] lg:items-center lg:gap-3"
                >
                  <div>
                    <p className="font-mono text-[12px] font-semibold text-slate-800">{rfi.number}</p>
                    <p className="mt-0.5 text-[10px] text-slate-400">{rfi.layer.code}</p>
                  </div>
                  <div className="min-w-0">
                    <Chainage from={rfi.requested_span.from_ch} to={rfi.requested_span.to_ch} />
                    <p className="mt-1 truncate text-[11px] text-slate-500">{rfi.description || "No description"}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={rfi.status} />
                    {overdue ? (
                      <span className="rounded-full bg-rose-100 px-2 py-1 text-[9px] font-bold uppercase text-rose-700">
                        Overdue
                      </span>
                    ) : null}
                  </div>
                  <div>
                    <p className="text-xs text-slate-600">{formatDate(rfi.submitted_at)}</p>
                    <p className="text-[10px] text-slate-400">{relativeDays(rfi.submitted_at)}</p>
                  </div>
                  <p className="truncate text-xs text-slate-500">
                    {rfi.assigned_engineer ? `Engineer #${rfi.assigned_engineer}` : "Unassigned"}
                  </p>
                  <span className="hidden text-right text-slate-300 lg:block">›</span>
                </Link>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
