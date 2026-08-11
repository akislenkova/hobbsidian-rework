"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { claimAgentAction } from "@/lib/vault/actions";

export function ClaimAgentForm({ did }: { did: string }) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await claimAgentAction({ did, label });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not claim agent.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex items-center gap-2">
      <input
        required
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        placeholder="Give it a name to claim it"
        className="rounded border px-2 py-1 text-xs"
      />
      <button type="submit" disabled={submitting} className="text-xs underline disabled:opacity-50">
        Claim
      </button>
      {error ? <span className="text-red-600">{error}</span> : null}
    </form>
  );
}
