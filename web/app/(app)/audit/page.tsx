"use client";

import { CheckCircle2, ChevronDown, ChevronUp, Hash, ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

import { Card, EmptyState, PageHeader, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import type { AuditRow, AuditVerify } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

export default function AuditPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [verify, setVerify] = useState<AuditVerify | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<number | null>(null);
  const [filter, setFilter] = useState("ALL");

  useEffect(() => {
    let active = true;
    Promise.all([api.audit("?limit=120"), api.verifyAudit()])
      .then(([auditRows, verification]) => {
        if (!active) return;
        setRows(auditRows);
        setVerify(verification);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const entities = ["ALL", ...Array.from(new Set(rows.map((row) => row.entity)))];
  const filtered = filter === "ALL" ? rows : rows.filter((row) => row.entity === filter);

  return (
    <div>
      <PageHeader
        eyebrow="Governance"
        title="Audit trail"
        description="Append-only rows are written in the same transaction as every change. Each row hashes the previous hash plus its canonical payload, so a superuser edit breaks the chain at exactly that row."
      />

      <div
        className={cn(
          "mb-5 flex flex-col gap-3 rounded-2xl border p-5 sm:flex-row sm:items-center sm:justify-between",
          verify?.intact === false
            ? "border-rose-300 bg-rose-50"
            : "border-emerald-200 bg-emerald-50/70",
        )}
      >
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "rounded-xl p-2.5",
              verify?.intact === false ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700",
            )}
          >
            {verify?.intact === false ? <ShieldAlert className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
          </span>
          <div>
            <p className={cn("text-sm font-bold", verify?.intact === false ? "text-rose-900" : "text-emerald-900")}>
              {verify?.intact === false ? `Chain broken at row ${verify.broken_row_id}` : "Chain intact"}
            </p>
            <p className={cn("mt-0.5 text-xs", verify?.intact === false ? "text-rose-700" : "text-emerald-700")}>
              {verify
                ? `${verify.rows} rows verified in order · SHA-256 hash chain`
                : "Verifying the hash chain…"}
            </p>
          </div>
        </div>
        {verify?.intact ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <div>
              <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Head hash</p>
              <p className="max-w-[210px] truncate font-mono text-[10px] text-slate-600">{verify.head || "genesis"}</p>
            </div>
          </div>
        ) : null}
      </div>

      <Card className="mb-4 p-3">
        <div className="scrollbar-thin flex gap-1.5 overflow-x-auto">
          {entities.map((entity) => (
            <button
              key={entity}
              onClick={() => setFilter(entity)}
              className={cn(
                "rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wide",
                filter === entity
                  ? "border-ink bg-ink text-white"
                  : "border-slate-200 bg-white text-slate-500 hover:border-slate-300",
              )}
            >
              {entity}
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
        <EmptyState icon={Hash} title="No audit rows" description="Actions will appear here as soon as the workflow is used." />
      ) : (
        <Card padding={false} className="overflow-hidden">
          <div className="hidden grid-cols-[70px_110px_100px_1fr_160px_150px] gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 lg:grid">
            <span>Row</span>
            <span>When</span>
            <span>Entity</span>
            <span>Action</span>
            <span>Actor</span>
            <span>Hash</span>
          </div>
          <div className="divide-y divide-slate-100">
            {filtered.map((row) => (
              <div key={row.id}>
                <button
                  onClick={() => setOpen(open === row.id ? null : row.id)}
                  className="grid w-full gap-2 px-5 py-3 text-left transition hover:bg-slate-50/70 lg:grid-cols-[70px_110px_100px_1fr_160px_150px] lg:items-center lg:gap-3"
                >
                  <span className="font-mono text-xs text-slate-500">#{row.id}</span>
                  <span className="text-xs text-slate-600">{formatDateTime(row.at)}</span>
                  <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{row.entity}</span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-800">{row.action}</p>
                    <p className="truncate font-mono text-[10px] text-slate-400">{row.entity_id}</p>
                  </div>
                  <span className="text-xs text-slate-500">{row.actor_id ? `User #${row.actor_id}` : "system"}</span>
                  <span className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
                    {row.hash.slice(0, 16)}…
                    {open === row.id ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </span>
                </button>
                {open === row.id ? (
                  <div className="grid gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-4 md:grid-cols-2">
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Previous hash</p>
                      <p className="mt-1 break-all font-mono text-[10px] text-slate-600">{row.prev_hash || "genesis"}</p>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">This hash</p>
                      <p className="mt-1 break-all font-mono text-[10px] text-slate-600">{row.hash}</p>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Old value</p>
                      <pre className="mt-1 overflow-auto rounded-lg bg-white p-2 font-mono text-[9px] text-slate-600">
                        {JSON.stringify(row.old_value, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">New value</p>
                      <pre className="mt-1 overflow-auto rounded-lg bg-white p-2 font-mono text-[9px] text-slate-600">
                        {JSON.stringify(row.new_value, null, 2)}
                      </pre>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
