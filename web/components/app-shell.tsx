"use client";

import {
  AlertTriangle,
  BarChart3,
  ClipboardCheck,
  FilePlus2,
  Files,
  Gauge,
  LogOut,
  Menu,
  Radar,
  Route,
  ScrollText,
  ShieldCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Overview", icon: Gauge, roles: ["contractor", "engineer", "pm", "admin"] },
  { href: "/rfis", label: "RFI register", icon: Files, roles: ["contractor", "engineer", "pm", "admin"] },
  { href: "/rfis/new", label: "Raise an RFI", icon: FilePlus2, roles: ["contractor", "admin"] },
  { href: "/eligible", label: "Ready to request", icon: ClipboardCheck, roles: ["contractor", "admin"] },
  { href: "/inbox", label: "Inspection inbox", icon: Radar, roles: ["engineer", "admin"] },
  { href: "/strip", label: "Strip view", icon: Route, roles: ["contractor", "engineer", "pm", "admin"] },
  { href: "/dashboard", label: "Plan vs actual", icon: BarChart3, roles: ["pm", "admin", "engineer"] },
  { href: "/stuck", label: "Stuck stretches", icon: AlertTriangle, roles: ["pm", "engineer", "admin"] },
  { href: "/audit", label: "Audit trail", icon: ScrollText, roles: ["pm", "admin"] },
  { href: "/admin", label: "Administration", icon: ShieldCheck, roles: ["admin"] },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper">
        <div className="flex items-center gap-3 text-slate-500">
          <span className="h-2.5 w-2.5 animate-pulse-soft rounded-full bg-amber-500" />
          <span className="text-sm font-medium">Loading site record…</span>
        </div>
      </div>
    );
  }

  const links = NAV.filter((item) => item.roles.includes(user.role));

  return (
    <div className="min-h-screen bg-paper">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[252px] flex-col bg-ink text-slate-300 lg:flex">
        <Brand />
        <nav className="scrollbar-thin mt-7 flex-1 space-y-1 overflow-y-auto px-3">
          {links.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition",
                  active
                    ? "bg-white/10 text-white shadow-inner"
                    : "text-slate-400 hover:bg-white/5 hover:text-white",
                )}
              >
                <Icon className={cn("h-[18px] w-[18px]", active ? "text-amber-400" : "text-slate-500 group-hover:text-slate-300")} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-white/10 p-3">
          <div className="flex items-center gap-3 rounded-xl bg-white/5 p-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-400 text-sm font-bold text-ink">
              {initials(user.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-white">{user.name}</p>
              <p className="text-[11px] uppercase tracking-wider text-slate-500">{user.role}</p>
            </div>
            <button
              onClick={signOut}
              className="rounded-lg p-2 text-slate-500 transition hover:bg-white/10 hover:text-white"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200/80 bg-paper/90 px-4 py-3 backdrop-blur lg:hidden">
        <Brand compact />
        <button onClick={() => setOpen(true)} className="rounded-lg border border-slate-200 bg-white p-2">
          <Menu className="h-5 w-5" />
        </button>
      </header>

      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-ink/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[280px] bg-ink p-4 text-white">
            <div className="flex items-center justify-between">
              <Brand />
              <button onClick={() => setOpen(false)} className="rounded p-2 hover:bg-white/10">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="mt-6 space-y-1">
              {links.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-300 hover:bg-white/10 hover:text-white"
                  >
                    <Icon className="h-[18px] w-[18px]" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <button onClick={signOut} className="mt-8 flex items-center gap-2 px-3 text-sm text-slate-400">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </div>
      ) : null}

      <main className="lg:pl-[252px]">
        <div className="mx-auto w-full max-w-[1480px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn("flex items-center gap-3", compact ? "" : "px-5 pt-6")}>
      <div className="relative flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl bg-amber-400 text-ink">
        <Route className="h-5 w-5" strokeWidth={2.4} />
        <span className="absolute bottom-0 h-1.5 w-full bg-ink/20" />
      </div>
      <div>
        <p className="text-[15px] font-bold tracking-tight text-white">Roadline</p>
        <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">RFI control</p>
      </div>
    </div>
  );
}

function initials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}
