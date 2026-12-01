"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

type ToastTone = "success" | "error" | "info";
type Toast = { id: number; tone: ToastTone; title: string; message?: string };

type ToastContextValue = {
  push: (tone: ToastTone, title: string, message?: string) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);

  const push = useCallback((tone: ToastTone, title: string, message?: string) => {
    const id = Date.now() + Math.random();
    setItems((current) => [...current, { id, tone, title, message }]);
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id));
    }, 6500);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[min(420px,calc(100vw-2rem))] flex-col gap-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="pointer-events-auto flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-card"
          >
            <span className="mt-0.5">
              {item.tone === "success" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              ) : item.tone === "error" ? (
                <AlertTriangle className="h-5 w-5 text-rose-600" />
              ) : (
                <Info className="h-5 w-5 text-sky-600" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900">{item.title}</p>
              {item.message ? <p className="mt-0.5 text-xs leading-5 text-slate-600">{item.message}</p> : null}
            </div>
            <button
              onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Dismiss"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider");
  return context;
}
