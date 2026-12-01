"use client";

import { Layers3, PackagePlus, Plus, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";

import { useToast } from "@/components/toast";
import { Card, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import type { Layer, User } from "@/lib/types";
import { cn } from "@/lib/utils";

type AdminPackage = { id: number; code: string; name: string; start_m: number; end_m: number };

const ROLES = ["contractor", "engineer", "pm", "admin"];

export default function AdminPage() {
  const toast = useToast();
  const [tab, setTab] = useState<"users" | "packages" | "layers">("users");
  const [users, setUsers] = useState<User[]>([]);
  const [packages, setPackages] = useState<AdminPackage[]>([]);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    const [userRows, packageRows, layerRows] = await Promise.all([
      api.adminUsers(),
      api.adminPackages(),
      api.adminLayers(),
    ]);
    setUsers(userRows);
    setPackages(packageRows as AdminPackage[]);
    setLayers(layerRows);
  };

  useEffect(() => {
    load().finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <PageHeader
        eyebrow="Setup"
        title="Administration"
        description="Seed data is enough for the demo, but packages, layers and users are ordinary server resources with role-guarded CRUD."
      />

      <div className="mb-5 flex gap-1.5 rounded-xl border border-slate-200 bg-white p-1">
        {(["users", "packages", "layers"] as const).map((item) => (
          <button
            key={item}
            onClick={() => setTab(item)}
            className={cn(
              "flex-1 rounded-lg px-3 py-2 text-xs font-semibold capitalize transition sm:flex-none sm:px-5",
              tab === item ? "bg-ink text-white" : "text-slate-500 hover:text-slate-800",
            )}
          >
            {item}
          </button>
        ))}
      </div>

      {loading ? (
        <Skeleton className="h-96 w-full" />
      ) : tab === "users" ? (
        <UsersTab users={users} packages={packages} onReload={load} />
      ) : tab === "packages" ? (
        <PackagesTab packages={packages} onReload={load} />
      ) : (
        <LayersTab layers={layers} onReload={load} />
      )}
      <p className="mt-4 text-center text-[10px] text-slate-400">
        Every create and update writes to the audit chain. Deactivate a leaver instead of deleting history.
      </p>
    </div>
  );
}

function UsersTab({ users, packages, onReload }: { users: User[]; packages: AdminPackage[]; onReload: () => Promise<void> }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "contractor", package_id: "" });
  const [busy, setBusy] = useState(false);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api.createUser({
        name: form.name,
        email: form.email,
        password: form.password,
        role: form.role,
        package_id: form.package_id ? Number(form.package_id) : null,
      });
      toast.push("success", "User created");
      setForm({ name: "", email: "", password: "", role: "contractor", package_id: "" });
      await onReload();
    } catch (err) {
      toast.push("error", "Could not create user", err instanceof ApiError ? err.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(user: User) {
    try {
      await api.updateUser(user.id, { active: !user.active });
      toast.push("success", user.active ? "User deactivated" : "User reactivated");
      await onReload();
    } catch (err) {
      toast.push("error", "Could not update user", err instanceof ApiError ? err.message : "Try again");
    }
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[1.5fr_.8fr]">
      <Card padding={false} className="overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-bold text-slate-900">Users</h2>
          <p className="mt-0.5 text-xs text-slate-500">Role and package scope are checked on every request.</p>
        </div>
        <div className="divide-y divide-slate-100">
          {users.map((user) => (
            <div key={user.id} className="flex items-center gap-3 px-5 py-3.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">
                {user.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-800">{user.name}</p>
                <p className="truncate text-[11px] text-slate-400">{user.email}</p>
              </div>
              <span className="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-bold uppercase text-slate-600">{user.role}</span>
              <span className="hidden w-20 text-right text-[10px] text-slate-400 sm:block">
                {user.package_id ? packages.find((pkg) => pkg.id === user.package_id)?.code || `#${user.package_id}` : "all packages"}
              </span>
              <button
                onClick={() => toggle(user)}
                className={cn(
                  "rounded-lg border px-2.5 py-1.5 text-[10px] font-semibold",
                  user.active ? "border-emerald-200 text-emerald-700 hover:bg-emerald-50" : "border-slate-200 text-slate-500 hover:bg-slate-50",
                )}
              >
                {user.active ? "Active" : "Inactive"}
              </button>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <div className="flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-amber-600" />
          <h2 className="text-sm font-bold text-slate-900">Add a user</h2>
        </div>
        <form onSubmit={create} className="mt-4 space-y-3">
          <Input label="Name" value={form.name} onChange={(value) => setForm({ ...form, name: value })} required />
          <Input label="Email" type="email" value={form.email} onChange={(value) => setForm({ ...form, email: value })} required />
          <Input label="Temporary password" type="password" value={form.password} onChange={(value) => setForm({ ...form, password: value })} required />
          <label className="block">
            <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">Role</span>
            <select
              value={form.role}
              onChange={(event) => setForm({ ...form, role: event.target.value })}
              className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs outline-none"
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>{role}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">Package</span>
            <select
              value={form.package_id}
              onChange={(event) => setForm({ ...form, package_id: event.target.value })}
              className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs outline-none"
            >
              <option value="">All packages (PM/admin)</option>
              {packages.map((pkg) => (
                <option key={pkg.id} value={pkg.id}>{pkg.code}</option>
              ))}
            </select>
          </label>
          <button disabled={busy} className="w-full rounded-lg bg-ink py-2.5 text-xs font-semibold text-white disabled:opacity-50">
            {busy ? "Creating…" : "Create user"}
          </button>
        </form>
      </Card>
    </div>
  );
}

function PackagesTab({ packages, onReload }: { packages: AdminPackage[]; onReload: () => Promise<void> }) {
  const toast = useToast();
  const [form, setForm] = useState({ code: "", name: "", start_m: "0", end_m: "20000" });
  async function create(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api.createPackage({
        code: form.code,
        name: form.name,
        start_m: Number(form.start_m),
        end_m: Number(form.end_m),
      });
      toast.push("success", "Package created");
      setForm({ code: "", name: "", start_m: "0", end_m: "20000" });
      await onReload();
    } catch (err) {
      toast.push("error", "Could not create package", err instanceof ApiError ? err.message : "Try again");
    }
  }
  return (
    <div className="grid gap-5 xl:grid-cols-[1.4fr_.8fr]">
      <div className="space-y-3">
        {packages.map((pkg) => (
          <Card key={pkg.id} className="flex items-center justify-between">
            <div>
              <p className="text-sm font-bold text-slate-900">{pkg.code} · {pkg.name}</p>
              <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                {Math.floor(pkg.start_m / 1000)}+{String(pkg.start_m % 1000).padStart(3, "0")} →{" "}
                {Math.floor(pkg.end_m / 1000)}+{String(pkg.end_m % 1000).padStart(3, "0")}
              </p>
            </div>
            <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-mono text-[10px] text-slate-500">
              {(pkg.end_m - pkg.start_m) / 1000} km
            </span>
          </Card>
        ))}
      </div>
      <Card>
        <div className="flex items-center gap-2">
          <PackagePlus className="h-4 w-4 text-amber-600" />
          <h2 className="text-sm font-bold text-slate-900">New package</h2>
        </div>
        <form onSubmit={create} className="mt-4 space-y-3">
          <Input label="Code" value={form.code} onChange={(value) => setForm({ ...form, code: value })} required />
          <Input label="Name" value={form.name} onChange={(value) => setForm({ ...form, name: value })} required />
          <div className="grid grid-cols-2 gap-2">
            <Input label="Start (m)" type="number" value={form.start_m} onChange={(value) => setForm({ ...form, start_m: value })} required />
            <Input label="End (m)" type="number" value={form.end_m} onChange={(value) => setForm({ ...form, end_m: value })} required />
          </div>
          <button className="w-full rounded-lg bg-ink py-2.5 text-xs font-semibold text-white">Create package</button>
        </form>
      </Card>
    </div>
  );
}

function LayersTab({ layers, onReload }: { layers: Layer[]; onReload: () => Promise<void> }) {
  const toast = useToast();
  const [form, setForm] = useState({ code: "", name: "", order_no: "" });
  async function create(event: React.FormEvent) {
    event.preventDefault();
    try {
      await api.createLayer(form);
      toast.push("success", "Layer created");
      setForm({ code: "", name: "", order_no: "" });
      await onReload();
    } catch (err) {
      toast.push("error", "Could not create layer", err instanceof ApiError ? err.message : "Try again");
    }
  }
  return (
    <div className="grid gap-5 xl:grid-cols-[1.4fr_.8fr]">
      <Card padding={false} className="overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-bold text-slate-900">Layer stack</h2>
          <p className="mt-0.5 text-xs text-slate-500">Order is the physical construction sequence. The layer rule uses order − 1.</p>
        </div>
        <div className="divide-y divide-slate-100">
          {layers.map((layer) => (
            <div key={layer.id} className="flex items-center gap-3 px-5 py-3.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-[11px] font-bold text-amber-400">{layer.order_no}</span>
              <div className="flex-1">
                <p className="text-sm font-semibold text-slate-800">{layer.code}</p>
                <p className="text-[11px] text-slate-400">{layer.name}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <div className="flex items-center gap-2">
          <Layers3 className="h-4 w-4 text-amber-600" />
          <h2 className="text-sm font-bold text-slate-900">New layer</h2>
        </div>
        <form onSubmit={create} className="mt-4 space-y-3">
          <Input label="Code" value={form.code} onChange={(value) => setForm({ ...form, code: value })} required />
          <Input label="Name" value={form.name} onChange={(value) => setForm({ ...form, name: value })} required />
          <Input label="Order number" type="number" value={form.order_no} onChange={(value) => setForm({ ...form, order_no: value })} required />
          <button className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-ink py-2.5 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Create layer
          </button>
        </form>
      </Card>
    </div>
  );
}

function Input({
  label,
  value,
  onChange,
  type = "text",
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
      <input
        type={type}
        value={value}
        required={required}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full rounded-lg border border-slate-300 px-3 text-xs outline-none focus:border-amber-500"
      />
    </label>
  );
}
