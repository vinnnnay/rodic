"use client";

import { ArrowRight, Layers3, LockKeyhole, Mail, Route, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { ApiError } from "@/lib/api";

const DEMO = [
  { label: "Contractor", email: "contractor@roadline.dev", password: "Contractor123!" },
  { label: "Engineer", email: "engineer@roadline.dev", password: "Engineer123!" },
  { label: "PM", email: "pm@roadline.dev", password: "Pm123456!" },
  { label: "Admin", email: "admin@roadline.dev", password: "Admin123!" },
];

export default function LoginPage() {
  const { user, loading, signIn } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("engineer@roadline.dev");
  const [password, setPassword] = useState("Engineer123!");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && user) router.replace("/");
  }, [loading, user, router]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in. Check that the API is running.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen bg-paper lg:grid-cols-[1.08fr_.92fr]">
      <div className="relative hidden overflow-hidden bg-ink p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="surface-grid absolute inset-0 opacity-[0.07]" />
        <div className="relative flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-400 text-ink">
            <Route className="h-6 w-6" strokeWidth={2.4} />
          </div>
          <div>
            <p className="text-lg font-bold">Roadline</p>
            <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">RFI control</p>
          </div>
        </div>

        <div className="relative max-w-xl">
          <p className="mb-5 text-[11px] font-bold uppercase tracking-[0.22em] text-amber-400">
            Highway construction intelligence
          </p>
          <h1 className="text-[44px] font-bold leading-[1.08] tracking-tight">
            Approved work is the
            <br />
            <span className="text-amber-400">only</span> progress.
          </h1>
          <p className="mt-6 max-w-lg text-[15px] leading-7 text-slate-400">
            One chainage-aware register for every layer. Submit, inspect and approve against the same interval
            model that drives the strip view, plan variance and audit trail.
          </p>
          <div className="mt-9 grid grid-cols-3 gap-3">
            {[
              { icon: Layers3, title: "Layer rule", copy: "Enforced on submit" },
              { icon: ShieldCheck, title: "Tamper proof", copy: "Hash-chained audit" },
              { icon: LockKeyhole, title: "Race safe", copy: "One winner, one 409" },
            ].map((item) => (
              <div key={item.title} className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
                <item.icon className="h-4 w-4 text-amber-400" />
                <p className="mt-3 text-xs font-semibold text-white">{item.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{item.copy}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="relative">
          <div className="flex h-2 overflow-hidden rounded-full bg-white/10">
            <span className="h-full w-[19%] bg-emerald-500" />
            <span className="h-full w-[13%] bg-emerald-400/80" />
            <span className="h-full w-[23%] bg-amber-400" />
            <span className="h-full w-[11%] bg-slate-600" />
            <span className="h-full flex-1 bg-slate-700" />
          </div>
          <div className="mt-2 flex justify-between text-[10px] uppercase tracking-wider text-slate-500">
            <span>0+000</span>
            <span>4 km</span>
            <span>8 km</span>
            <span>12 km</span>
            <span>20+000</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-[420px] animate-fade-up">
          <div className="mb-8 lg:hidden">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400 text-ink">
                <Route className="h-5 w-5" />
              </div>
              <p className="text-lg font-bold">Roadline</p>
            </div>
          </div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-600">Site access</p>
          <h2 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Sign in to the register</h2>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            Use one of the seeded demo accounts below. Role and package scope are enforced by the API.
          </p>

          <form onSubmit={submit} className="mt-7 space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-700">Email</span>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  type="email"
                  required
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm outline-none transition focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
                />
              </div>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-700">Password</span>
              <div className="relative">
                <LockKeyhole className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  type="password"
                  required
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-3 text-sm outline-none transition focus:border-amber-500 focus:ring-4 focus:ring-amber-500/10"
                />
              </div>
            </label>
            {error ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>
            ) : null}
            <button
              disabled={busy}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-ink text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
            >
              {busy ? "Signing in…" : "Sign in"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-7">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">Demo accounts</p>
            <div className="grid grid-cols-2 gap-2">
              {DEMO.map((account) => (
                <button
                  key={account.label}
                  type="button"
                  onClick={() => {
                    setEmail(account.email);
                    setPassword(account.password);
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left transition hover:border-amber-300 hover:bg-amber-50/40"
                >
                  <span className="block text-xs font-semibold text-slate-800">{account.label}</span>
                  <span className="block truncate text-[10px] text-slate-400">{account.email}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
