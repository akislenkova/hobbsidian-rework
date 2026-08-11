"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";

function ConsentForm() {
  const searchParams = useSearchParams();
  const clientId = searchParams.get("client_id") ?? "";
  const scope = searchParams.get("scope") ?? "";
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function respond(accept: boolean) {
    setError(null);
    setSubmitting(true);
    try {
      // The plugin's OpenAPI doc comment claims this responds with
      // `redirect_uri`, but the actual response (verified against a live
      // request) is `{ redirect: boolean, url: string }`.
      const { data, error: consentError } = await authClient.$fetch<{ redirect: boolean; url: string }>(
        "/oauth2/consent",
        { method: "POST", body: { accept, oauth_query: searchParams.toString() } },
      );
      if (consentError || !data) {
        setError(consentError?.message ?? "Could not process consent.");
        return;
      }
      window.location.href = data.url;
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-6">
      <div>
        <h1 className="text-2xl font-semibold">Authorize access</h1>
        <p className="mt-2 text-sm text-neutral-500">
          <span className="font-medium text-neutral-800">{clientId}</span> is requesting access to your Hobbsidian
          account.
        </p>
      </div>
      <div className="rounded border p-4">
        <p className="text-xs uppercase tracking-wide text-neutral-500">Requested scopes</p>
        <p className="mt-1 text-sm">{scope || "(none specified)"}</p>
      </div>
      <p className="text-xs text-neutral-500">
        This will let the app read anything you can read in Hobbsidian — your own vaults and anything shared with
        you — on your behalf.
      </p>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => respond(false)}
          disabled={submitting}
          className="flex-1 rounded border px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          Deny
        </button>
        <button
          type="button"
          onClick={() => respond(true)}
          disabled={submitting}
          className="flex-1 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Allow
        </button>
      </div>
    </main>
  );
}

export default function ConsentPage() {
  return (
    <Suspense>
      <ConsentForm />
    </Suspense>
  );
}
