"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { updateVaultDepartmentAction } from "@/lib/vault/actions";
import {
  VAULT_DEPARTMENTS,
  departmentLabel,
  hermesDeptPrincipal,
  isVaultDepartment,
  type VaultDepartment,
} from "@/lib/vault/departments";

export function VaultDepartmentForm({
  vaultId,
  department,
}: {
  vaultId: string;
  department: string | null;
}) {
  const router = useRouter();
  const initial = department && isVaultDepartment(department) ? department : "";
  const [value, setValue] = useState<VaultDepartment | "">(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await updateVaultDepartmentAction({ vaultId, department: value || null });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update department.");
    } finally {
      setSaving(false);
    }
  }

  const hint =
    value && isVaultDepartment(value)
      ? `Hermes RAG filing hint: ${hermesDeptPrincipal(value)} (metadata only — still grant agent DIDs per file)`
      : "Unassigned vaults stay local until you pick a department for Hermes routing.";

  return (
    <form onSubmit={handleSubmit} className="mb-8 rounded border bg-neutral-50 px-4 py-3">
      <label className="mb-1 block text-sm font-medium" htmlFor={`dept-${vaultId}`}>
        Department
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id={`dept-${vaultId}`}
          value={value}
          onChange={(e) => setValue(e.target.value as VaultDepartment | "")}
          className="rounded border bg-white px-3 py-2 text-sm"
        >
          <option value="">No department</option>
          {VAULT_DEPARTMENTS.map((d) => (
            <option key={d} value={d}>
              {departmentLabel(d)}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={saving}
          className="rounded border bg-white px-3 py-2 text-sm disabled:opacity-50"
        >
          Save
        </button>
      </div>
      <p className="mt-2 text-xs text-neutral-600">{hint}</p>
      {error ? <p className="mt-1 text-sm text-red-600">{error}</p> : null}
    </form>
  );
}
