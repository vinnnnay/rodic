"use client";

import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock3,
  FileClock,
  GitBranch,
  RotateCcw,
  ShieldAlert,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/components/toast";
import { Card, Chainage, InlineError, PageHeader, Skeleton, StatusBadge } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import type { RFI } from "@/lib/types";
import { cn, formatDate, formatDateTime, parseChainage, relativeDays } from "@/lib/utils";

type Decision = "approve" | "reject" | "partial";

export default function RfiDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { user } = useAuth();
  const toast = useToast();
  const id = Number(params.id);
  const [rfi, setRfi] = useState<RFI | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>("approve");
  const [reason, setReason] = useState("");
  const [scheduledFor, setScheduledFor] = useState(defaultSlot());
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [approvedRanges, setApprovedRanges] = useState<{ from_ch: string; to_ch: string }[]>([]);

  const refresh = useCallback(async () => {
    const row = await api.rfi(id);
    setRfi(row);
    const first = row.requested_ranges[0];
    if (first) {
      setRangeFrom(first.from_ch);
      setRangeTo(first.to_ch);
      setApprovedRanges([{ from_ch: first.from_ch, to_ch: first.to_ch }]);
    }
    return row;
  }, [id]);

  useEffect(() => {
    setLoading(true);
    refresh()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Could not load the RFI"))
      .finally(() => setLoading(false));
  }, [refresh]);

  const handleError = useCallback(
    async (err: unknown) => {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          toast.push("error", "Someone changed this RFI first", err.message);
          await refresh().catch(() => undefined);
        } else {
          toast.push("error", "Action refused", err.message);
        }
        setError(err.message);
      } else {
        setError("Something went wrong. Please retry.");
      }
    },
    [refresh, toast],
  );

  async function run(action: () => Promise<RFI | { rfi: RFI; revision: RFI | null }>, success: string) {
    if (!rfi) return;
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if ("rfi" in result) {
        setRfi(result.rfi);
        toast.push(
          "success",
          success,
          result.revision ? `Revision ${result.revision.number} opened for the rejected stretch.` : undefined,
        );
        if (result.revision) {
          setRfi(await api.rfi(result.rfi.id));
        }
      } else {
        setRfi(result);
        toast.push("success", success);
      }
    } catch (err) {
      await handleError(err);
    } finally {
      setBusy(false);
    }
  }

  function addRange() {
    const start = parseChainage(rangeFrom);
    const end = parseChainage(rangeTo);
    if (start === null || end === null || start >= end) {
      setError("Enter a valid from/to chainage for the approved stretch.");
      return;
    }
    setApprovedRanges((current) => [...current, { from_ch: rangeFrom, to_ch: rangeTo }]);
    setError(null);
  }

  async function submitDecision(event: React.FormEvent) {
    event.preventDefault();
    if (!rfi) return;
    if (decision === "reject" && !reason.trim()) {
      setError("A rejection needs a reason so the contractor knows what to correct.");
      return;
    }
    if (decision === "partial" && approvedRanges.length === 0) {
      setError("Add at least one approved stretch.");
      return;
    }
    await run(
      () =>
        api.decide(
          rfi.id,
          decision,
          reason,
          decision === "partial" ? approvedRanges : [],
          rfi.version,
        ),
      decision === "approve" ? "RFI approved" : decision === "reject" ? "RFI rejected" : "Partial approval recorded",
    );
  }

  async function revoke(segmentId: number) {
    if (!rfi) return;
    const revocationReason = window.prompt("Why is this approval being revoked? (lab failure, retest, etc.)");
    if (!revocationReason) return;
    setBusy(true);
    try {
      const result = await api.revokeSegment(segmentId, revocationReason, rfi.version);
      setRfi(result);
      toast.push("success", "Approval revoked", "Dependent upper-layer stretches are now flagged at risk.");
    } catch (err) {
      await handleError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-16 w-2/3" />
        <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
          <Skeleton className="h-[420px]" />
          <Skeleton className="h-[420px]" />
        </div>
      </div>
    );
  }

  if (!rfi) {
    return (
      <Card>
        <InlineError message={error || "RFI not found"} />
        <Link href="/rfis" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-amber-700">
          <ArrowLeft className="h-4 w-4" /> Back to register
        </Link>
      </Card>
    );
  }

  const canSubmit = user?.role === "contractor" && rfi.status === "DRAFT";
  const canSchedule = user?.role === "engineer" && rfi.status === "SUBMITTED";
  const canInspect = user?.role === "engineer" && rfi.status === "SCHEDULED";
  const canDecide = user?.role === "engineer" && rfi.status === "INSPECTED";
  const canResubmit = user?.role === "contractor" && ["REJECTED", "PARTLY_APPROVED"].includes(rfi.status);
  const isOverdue =
    ["SUBMITTED", "SCHEDULED"].includes(rfi.status) &&
    rfi.submitted_at &&
    Date.now() - new Date(rfi.submitted_at).getTime() > 48 * 3_600_000;

  return (
    <div>
      <Link href="/rfis" className="mb-4 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-3.5 w-3.5" /> RFI register
      </Link>

      <PageHeader
        eyebrow={`${rfi.layer.code} · ${rfi.layer.name} · revision ${rfi.revision}`}
        title={rfi.number}
        description={rfi.description || "No description recorded."}
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge status={rfi.status} />
            {isOverdue ? (
              <span className="rounded-full bg-rose-100 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-rose-700">
                Overdue
              </span>
            ) : null}
          </div>
        }
      />

      <Card className="mb-5 overflow-x-auto p-4">
        <Workflow status={rfi.status} />
      </Card>

      <div className="grid gap-5 xl:grid-cols-[1.45fr_1fr]">
        <div className="space-y-5">
          <Card>
            <div className="grid gap-4 sm:grid-cols-3">
              <Meta label="Requested interval">
                <Chainage from={rfi.requested_span.from_ch} to={rfi.requested_span.to_ch} />
                <p className="mt-1 text-[10px] text-slate-400">{rfi.requested_span.length_m} m</p>
              </Meta>
              <Meta label="Submitted">
                <p className="text-sm text-slate-800">{formatDateTime(rfi.submitted_at)}</p>
                <p className="mt-1 text-[10px] text-slate-400">{rfi.submitted_at ? relativeDays(rfi.submitted_at) : "Not submitted"}</p>
              </Meta>
              <Meta label="Optimistic lock">
                <p className="font-mono text-sm text-slate-800">v{rfi.version}</p>
                <p className="mt-1 text-[10px] text-slate-400">Sent with every action</p>
              </Meta>
            </div>

            <div className="mt-5 border-t border-slate-100 pt-4">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Segment ledger</p>
              <div className="space-y-2">
                {rfi.segments.length === 0 ? (
                  <p className="rounded-lg bg-slate-50 px-3 py-4 text-xs text-slate-500">
                    No segment yet. A segment is created when the draft is submitted.
                  </p>
                ) : (
                  rfi.segments.map((segment) => (
                    <div
                      key={segment.id}
                      className={cn(
                        "flex flex-col gap-2 rounded-xl border px-3 py-3 sm:flex-row sm:items-center sm:justify-between",
                        segment.state === "APPROVED"
                          ? "border-emerald-200 bg-emerald-50/60"
                          : segment.state === "REJECTED"
                            ? "border-rose-200 bg-rose-50/60"
                            : segment.state === "REVOKED"
                              ? "border-rose-300 bg-rose-50"
                              : "border-amber-200 bg-amber-50/50",
                      )}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-800">{segment.state}</span>
                          {segment.at_risk ? (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-rose-700">
                              At risk
                            </span>
                          ) : null}
                        </div>
                        {segment.span ? <Chainage from={segment.span.from_ch} to={segment.span.to_ch} className="mt-1 block" /> : null}
                      </div>
                      <div className="text-right text-[10px] text-slate-500">
                        {segment.approved_at ? <p>Approved {formatDate(segment.approved_at)}</p> : null}
                        {segment.rejected_at ? <p>Rejected {formatDate(segment.rejected_at)}</p> : null}
                        {segment.revoked_at ? <p>Revoked {formatDate(segment.revoked_at)}</p> : null}
                        {segment.state === "APPROVED" && user?.role === "engineer" ? (
                          <button
                            onClick={() => revoke(segment.id)}
                            disabled={busy}
                            className="mt-1 font-semibold text-rose-600 hover:text-rose-800"
                          >
                            Revoke approval
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileClock className="h-4 w-4 text-slate-400" /> Decision history
            </h2>
            <div className="mt-4 space-y-3">
              {!rfi.decisions?.length ? (
                <p className="text-xs text-slate-500">No decision has been recorded yet.</p>
              ) : (
                rfi.decisions.map((item) => (
                  <div key={item.id} className="rounded-xl border border-slate-100 bg-slate-50/60 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <StatusBadge status={item.decision.toUpperCase()} />
                      <span className="text-[10px] text-slate-400">{formatDateTime(item.decided_at)}</span>
                    </div>
                    {item.reason ? <p className="mt-2 text-xs leading-5 text-slate-600">{item.reason}</p> : null}
                    {item.approved_ranges.length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {item.approved_ranges.map((range) => (
                          <span key={`${range.start_m}-${range.end_m}`} className="rounded bg-white px-2 py-1 font-mono text-[10px] text-slate-600">
                            {range.from_ch} → {range.to_ch}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </Card>

          {rfi.revisions?.length ? (
            <Card>
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <GitBranch className="h-4 w-4 text-slate-400" /> Revisions
              </h2>
              <div className="mt-3 divide-y divide-slate-100">
                {rfi.revisions.map((revision) => (
                  <Link
                    key={revision.id}
                    href={`/rfis/${revision.id}`}
                    className="flex items-center justify-between py-3 text-sm hover:text-amber-700"
                  >
                    <div>
                      <p className="font-mono text-xs font-semibold">{revision.number}</p>
                      <p className="mt-0.5 text-[10px] text-slate-400">
                        {revision.requested_ranges.map((range) => `${range.from_ch}–${range.to_ch}`).join(", ")}
                      </p>
                    </div>
                    <StatusBadge status={revision.status} />
                  </Link>
                ))}
              </div>
            </Card>
          ) : null}
        </div>

        <div className="space-y-5">
          <Card className="xl:sticky xl:top-6">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-600">Next action</p>
            <InlineError message={error} />

            {canSubmit ? (
              <div className="mt-3">
                <h3 className="text-sm font-bold text-slate-900">Submit for layer check</h3>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  The server will subtract approved {rfi.layer.order_no > 1 ? "lower-layer" : ""} work from this
                  interval and open the active segment.
                </p>
                <button
                  onClick={() => run(() => api.submit(rfi.id, rfi.version), "RFI submitted")}
                  disabled={busy}
                  className="mt-4 w-full rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Submit RFI
                </button>
              </div>
            ) : null}

            {canSchedule ? (
              <div className="mt-3">
                <h3 className="text-sm font-bold text-slate-900">Set inspection slot</h3>
                <p className="mt-1 text-xs text-slate-500">The assigned engineer books the next available slot.</p>
                <input
                  type="datetime-local"
                  value={scheduledFor}
                  onChange={(event) => setScheduledFor(event.target.value)}
                  className="mt-3 h-11 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-amber-500"
                />
                <button
                  onClick={() => run(() => api.schedule(rfi.id, new Date(scheduledFor).toISOString(), rfi.version), "Inspection scheduled")}
                  disabled={busy}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <CalendarClock className="h-4 w-4" /> Schedule
                </button>
              </div>
            ) : null}

            {canInspect ? (
              <div className="mt-3">
                <h3 className="text-sm font-bold text-slate-900">Mark inspected</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Recorded {rfi.scheduled_for ? formatDateTime(rfi.scheduled_for) : "inspection"} · after this, approve,
                  reject or split the interval.
                </p>
                <button
                  onClick={() => run(() => api.inspect(rfi.id, rfi.version), "RFI marked inspected")}
                  disabled={busy}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" /> Mark inspected
                </button>
              </div>
            ) : null}

            {canDecide ? (
              <form onSubmit={submitDecision} className="mt-3 space-y-3">
                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
                  {(["approve", "partial", "reject"] as Decision[]).map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setDecision(option)}
                      className={cn(
                        "rounded-lg py-2 text-[11px] font-bold capitalize transition",
                        decision === option ? "bg-white text-slate-900 shadow-sm" : "text-slate-500",
                      )}
                    >
                      {option}
                    </button>
                  ))}
                </div>

                {decision === "partial" ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">Approved sub-ranges</p>
                    <div className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-1.5">
                      <input
                        value={rangeFrom}
                        onChange={(event) => setRangeFrom(event.target.value)}
                        className="h-9 rounded-lg border border-amber-200 bg-white px-2 font-mono text-xs outline-none"
                        placeholder="10+000"
                      />
                      <input
                        value={rangeTo}
                        onChange={(event) => setRangeTo(event.target.value)}
                        className="h-9 rounded-lg border border-amber-200 bg-white px-2 font-mono text-xs outline-none"
                        placeholder="10+300"
                      />
                      <button type="button" onClick={addRange} className="rounded-lg bg-amber-500 px-3 text-xs font-bold text-white">
                        Add
                      </button>
                    </div>
                    <div className="mt-2 space-y-1">
                      {approvedRanges.map((range, index) => (
                        <div key={`${range.from_ch}-${range.to_ch}-${index}`} className="flex items-center justify-between rounded-lg bg-white px-2 py-1.5">
                          <span className="font-mono text-[10px] text-slate-700">
                            {range.from_ch} → {range.to_ch}
                          </span>
                          <button
                            type="button"
                            onClick={() => setApprovedRanges((current) => current.filter((_, i) => i !== index))}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={3}
                  placeholder={decision === "reject" ? "Reason for rejection (required)" : "Inspection note / reason (optional)"}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs leading-5 outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
                />

                <button
                  disabled={busy}
                  className={cn(
                    "flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50",
                    decision === "reject" ? "bg-rose-600 hover:bg-rose-700" : "bg-ink hover:bg-slate-800",
                  )}
                >
                  {decision === "approve" ? <Check className="h-4 w-4" /> : decision === "reject" ? <X className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
                  {decision === "approve" ? "Approve full stretch" : decision === "reject" ? "Reject stretch" : "Record partial approval"}
                </button>
              </form>
            ) : null}

            {canResubmit ? (
              <div className="mt-3">
                <h3 className="text-sm font-bold text-slate-900">Correct and resubmit</h3>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  A revision draft is waiting with only the rejected pieces. Edit it, then submit again.
                </p>
                <button
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const child = await api.resubmit(rfi.id);
                      router.push(`/rfis/${child.id}`);
                    } catch (err) {
                      await handleError(err);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  disabled={busy}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" /> Open revision draft
                </button>
              </div>
            ) : null}

            {!canSubmit && !canSchedule && !canInspect && !canDecide && !canResubmit ? (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-start gap-2.5">
                  <Clock3 className="mt-0.5 h-4 w-4 text-slate-400" />
                  <div>
                    <p className="text-xs font-semibold text-slate-700">No action for your role</p>
                    <p className="mt-1 text-[11px] leading-5 text-slate-500">
                      {rfi.status === "APPROVED"
                        ? "This stretch is approved and contributes to progress."
                        : rfi.status === "DRAFT"
                          ? "The contractor must submit this draft before an engineer can see it."
                          : "The workflow is waiting for another role or has reached a terminal state."}
                    </p>
                  </div>
                </div>
              </div>
            ) : null}
          </Card>

          <Card>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">Audit principle</p>
            <p className="mt-2 text-xs leading-5 text-slate-600">
              Every transition writes an append-only audit row in the same transaction. The optimistic lock version is
              sent with this action, so a stale browser cannot overwrite a colleague's decision.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Workflow({ status }: { status: string }) {
  const steps = [
    { key: "DRAFT", label: "Draft" },
    { key: "SUBMITTED", label: "Submitted" },
    { key: "SCHEDULED", label: "Scheduled" },
    { key: "INSPECTED", label: "Inspected" },
    { key: "DECIDED", label: "Decided" },
  ];
  const index =
    status === "DRAFT"
      ? 0
      : status === "SUBMITTED"
        ? 1
        : status === "SCHEDULED"
          ? 2
          : status === "INSPECTED"
            ? 3
            : 4;
  return (
    <div className="flex min-w-[560px] items-center">
      {steps.map((step, i) => (
        <div key={step.key} className="flex flex-1 items-center last:flex-none">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded-full border text-[10px] font-bold",
                i < index
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : i === index
                    ? "border-amber-500 bg-amber-400 text-ink"
                    : "border-slate-200 bg-white text-slate-400",
              )}
            >
              {i < index ? "✓" : i + 1}
            </span>
            <span className={cn("text-[11px] font-semibold", i <= index ? "text-slate-800" : "text-slate-400")}>
              {step.label}
            </span>
          </div>
          {i < steps.length - 1 ? (
            <div className={cn("mx-3 h-px flex-1", i < index ? "bg-emerald-500" : "bg-slate-200")} />
          ) : null}
        </div>
      ))}
    </div>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

function defaultSlot() {
  const date = new Date(Date.now() + 24 * 3_600_000);
  date.setMinutes(0, 0, 0);
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}
