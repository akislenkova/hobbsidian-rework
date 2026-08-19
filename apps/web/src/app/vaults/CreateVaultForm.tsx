"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createVaultAction } from "@/lib/vault/actions";
import { VAULT_DEPARTMENTS, type VaultDepartment } from "@/lib/vault/departments";

export function CreateVaultForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [department, setDepartment] = useState<VaultDepartment | "">("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await createVaultAction({ name, department: department || null });
      setName("");
      setDepartment("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create vault.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="New vault name"
        className="flex-1 rounded border px-3 py-2 text-sm"
      />
      <select
        value={department}
        onChange={(e) => setDepartment(e.target.value as VaultDepartment | "")}
        className="rounded border px-3 py-2 text-sm"
        aria-label="Department"
      >
        <option value="">No department</option>
        {VAULT_DEPARTMENTS.map((d) => (
          <option key={d} value={d}>
            {d.charAt(0).toUpperCase() + d.slice(1)}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={submitting}
        className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        Create
      </button>
      {error ? <p className="text-sm text-red-600 sm:basis-full">{error}</p> : null}
    </form>
  );
}
