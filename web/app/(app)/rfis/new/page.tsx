"use client";

import { ArrowRight, Crosshair, FilePlus2, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { Card, EmptyState, InlineError, PageHeader } from "@/components/ui";
import { useToast } from "@/components/toast";
import { ApiError, api } from "@/lib/api";
import type { Eligible, Package } from "@/lib/types";
import { parseChainage } from "@/lib/utils";

export default function NewRfiPage() {
  const { user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [packages, setPackages] = useState<Package[]>([]);
  const [packageId, setPackageId] = useState<number | null>(null);
  const [layerId, setLayerId] = useState<number | null>(null);
  const [fromCh, setFromCh] = useState("");
  const [toCh, setToCh] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [eligible, setEligible] = useState<Eligible | null>(null);

  useEffect(() => {
    if (!user) return;
    api.packages().then((rows) => {
      setPackages(rows);
      const selected = rows.find((row) => row.id === user.package_id) || rows[0];
      if (selected) {
        setPackageId(selected.id);
        setLayerId(selected.layers[0]?.id ?? null);
      }
    });
  }, [user]);

  const selectedPackage = packages.find((row) => row.id === packageId) || null;
  const selectedLayer = selectedPackage?.layers.find((row) => row.id === layerId) || null;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const from = params.get("from");
    const to = params.get("to");
    const layer = params.get("layer");
    if (from) setFromCh(from);
    if (to) setToCh(to);
    if (layer) {
      const numeric = Number(layer);
      if (Number.isFinite(numeric)) setLayerId(numeric);
    }
  }, []);

  useEffect(() => {
    if (!packageId || !selectedLayer) return;
    api
      .eligible(packageId, selectedLayer.code)
      .then(setEligible)
      .catch(() => setEligible(null));
  }, [packageId, selectedLayer]);

  const preview = useMemo(() => {
    const start = parseChainage(fromCh);
    const end = parseChainage(toCh);
    if (start === null || end === null || start >= end) return null;
    return { start, end, length: end - start };
  }, [fromCh, toCh]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!packageId || !layerId) return;
    const start = parseChainage(fromCh);
    const end = parseChainage(toCh);
    if (start === null || end === null || start >= end) {
      setError("Enter chainages as 10+500 or 10500. The start must be before the end.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const rfi = await api.createRfi({
        package_id: packageId,
        layer_id: layerId,
        from_ch: start,
        to_ch: end,
        description,
      });
      toast.push("success", "Draft created", `${rfi.number} is ready for the layer check.`);
      router.push(`/rfis/${rfi.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create the RFI");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="New request"
        title="Raise an RFI"
        description="A draft stores the exact half-open interval. The layer-below check runs on submit, so a draft can always be edited."
      />

      <div className="grid gap-5 xl:grid-cols-[1.25fr_.75fr]">
        <Card>
          <form onSubmit={submit} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-700">Package</span>
                <select
                  value={packageId ?? ""}
                  onChange={(event) => {
                    const id = Number(event.target.value);
                    setPackageId(id);
                    const row = packages.find((entry) => entry.id === id);
                    setLayerId(row?.layers[0]?.id ?? null);
                    setEligible(null);
                  }}
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
                >
                  {packages.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.code} · {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-700">Layer</span>
                <select
                  value={layerId ?? ""}
                  onChange={(event) => setLayerId(Number(event.target.value))}
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
                >
                  {selectedPackage?.layers.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.order_no}. {row.code} · {row.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-700">From chainage</span>
                <input
                  value={fromCh}
                  onChange={(event) => setFromCh(event.target.value)}
                  placeholder="10+000"
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-700">To chainage</span>
                <input
                  value={toCh}
                  onChange={(event) => setToCh(event.target.value)}
                  placeholder="10+500"
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
                />
              </label>
            </div>

            {preview ? (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Interval preview</p>
                  <p className="mt-1 font-mono text-sm text-slate-800">
                    [{preview.start}, {preview.end}) · {(preview.length / 1000).toFixed(3)} km
                  </p>
                </div>
                <Crosshair className="h-5 w-5 text-amber-500" />
              </div>
            ) : null}

            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-700">Description</span>
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={4}
                placeholder="Work done, material source, layer thickness, lab reference…"
                className="w-full resize-y rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm leading-6 outline-none focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
              />
            </label>

            <InlineError message={error} />

            <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-[11px] text-slate-400">Progress is still zero until the engineer approves.</p>
              <button
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-xl bg-ink px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <FilePlus2 className="h-4 w-4" />
                {busy ? "Creating…" : "Create draft"}
              </button>
            </div>
          </form>
        </Card>

        <div className="space-y-5">
          <Card>
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-amber-100 p-2 text-amber-700">
                <Sparkles className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Ready to request</h2>
                <p className="mt-0.5 text-xs leading-5 text-slate-500">
                  {selectedLayer
                    ? `Stretches where ${eligible?.lower_layer_code || "the lower layer"} is approved and no ${selectedLayer.code} RFI is active.`
                    : "Choose a layer to see eligible stretches."}
                </p>
              </div>
            </div>
            <div className="mt-4 space-y-2">
              {eligible?.ranges.length ? (
                eligible.ranges.map((range) => (
                  <button
                    key={`${range.start_m}-${range.end_m}`}
                    onClick={() => {
                      setFromCh(range.from_ch);
                      setToCh(range.to_ch);
                    }}
                    className="flex w-full items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2.5 text-left transition hover:border-emerald-300 hover:bg-emerald-50"
                  >
                    <div>
                      <p className="font-mono text-xs font-semibold text-emerald-900">
                        {range.from_ch} → {range.to_ch}
                      </p>
                      <p className="mt-0.5 text-[10px] text-emerald-700">{range.message}</p>
                    </div>
                    <ArrowRight className="h-4 w-4 text-emerald-600" />
                  </button>
                ))
              ) : (
                <EmptyState
                  title={eligible ? "Nothing is eligible right now" : "Eligibility unavailable"}
                  description={
                    eligible
                      ? "Either the lower layer is incomplete or an active RFI already covers every available stretch."
                      : "Select a package and layer to run the gap calculation."
                  }
                />
              )}
            </div>
          </Card>

          <Card className="bg-ink text-white">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-400">The layer rule</p>
            <p className="mt-2 text-sm leading-6 text-slate-300">
              The server subtracts approved lower-layer intervals from your request and names every gap. There is no
              client-side bypass.
            </p>
            <p className="mt-4 rounded-lg border border-white/10 bg-white/5 p-3 font-mono text-[11px] text-slate-400">
              missing = request − approved(below)
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
