"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { deleteFileAction } from "@/lib/vault/actions";

export function DeleteFileButton({ fileId }: { fileId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function handleDelete() {
    if (!confirm("Delete this file? This cannot be undone.")) return;
    setPending(true);
    try {
      await deleteFileAction({ fileId });
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleDelete}
      disabled={pending}
      className="text-sm text-red-600 hover:underline disabled:opacity-50"
    >
      Delete
    </button>
  );
}
