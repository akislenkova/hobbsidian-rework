"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { grantAccessAction, revokeAccessAction } from "@/lib/vault/actions";

type AclRow = {
  id: string;
  principalType: "user" | "agent";
  userId: string | null;
  agentDid: string | null;
  userEmail: string | null;
  agentLabel: string | null;
};

export function AclManager({ fileId, entries }: { fileId: string; entries: AclRow[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<"user" | "agent">("user");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleGrant(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const principal = mode === "user" ? { type: "user" as const, email: value } : { type: "agent" as const, did: value };
      await grantAccessAction({ fileId, principal });
      setValue("");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not grant access.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevoke(aclEntryId: string) {
    await revokeAccessAction({ aclEntryId });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-1">
        {entries.map((entry) => (
          <li key={entry.id} className="flex items-center justify-between text-sm">
            <span>
              {entry.principalType === "user"
                ? entry.userEmail ?? "(unknown user)"
                : `${entry.agentLabel ?? "(unnamed agent)"} — ${entry.agentDid}`}
            </span>
            <button type="button" onClick={() => handleRevoke(entry.id)} className="text-red-600 hover:underline">
              Revoke
            </button>
          </li>
        ))}
        {entries.length === 0 ? <p className="text-sm text-neutral-500">Not shared with anyone yet.</p> : null}
      </ul>

      <form onSubmit={handleGrant} className="flex items-center gap-2">
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as "user" | "agent")}
          className="rounded border px-2 py-2 text-sm"
        >
          <option value="user">Person (email)</option>
          <option value="agent">AI agent (DID)</option>
        </select>
        <input
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={mode === "user" ? "person@example.com" : "did:key:z..."}
          className="flex-1 rounded border px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={submitting}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Share
        </button>
      </form>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
