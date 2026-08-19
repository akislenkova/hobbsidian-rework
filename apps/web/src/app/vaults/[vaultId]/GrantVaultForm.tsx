"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { grantVaultAccessAction } from "@/lib/vault/actions";

export function GrantVaultForm({ vaultId, fileCount }: { vaultId: string; fileCount: number }) {
  const router = useRouter();
  const [mode, setMode] = useState<"user" | "agent">("agent");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    setSubmitting(true);
    try {
      const principal =
        mode === "user" ? { type: "user" as const, email: value } : { type: "agent" as const, did: value };
      const result = await grantVaultAccessAction({ vaultId, principal });
      setValue("");
      setStatus(
        `Wrote ${result.granted} per-file grant${result.granted === 1 ? "" : "s"}. New uploads inherit those principals automatically.`,
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not grant access.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="mb-8 rounded border px-4 py-3">
      <h2 className="text-sm font-medium">Share every current file</h2>
      <p className="mt-1 text-xs text-neutral-600">
        Still deny-by-default per file — this creates one ACL row for each of the {fileCount} file
        {fileCount === 1 ? "" : "s"} already in the vault. Later uploads copy those same principals onto the
        new file (re-uploads keep the existing file’s ACL).
      </p>
      <form onSubmit={handleSubmit} className="mt-3 flex flex-wrap items-center gap-2">
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as "user" | "agent")}
          className="rounded border px-2 py-2 text-sm"
        >
          <option value="agent">AI agent (DID)</option>
          <option value="user">Person (email)</option>
        </select>
        <input
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={mode === "user" ? "person@example.com" : "did:key:z..."}
          className="min-w-[12rem] flex-1 rounded border px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={submitting || fileCount === 0}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Share all current files
        </button>
      </form>
      {status ? <p className="mt-2 text-sm text-green-700">{status}</p> : null}
      {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
    </section>
  );
}
