"use client";

import { useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { uploadFileAction } from "@/lib/vault/actions";

type FileWithRelativePath = File & { webkitRelativePath: string };

export function UploadFileForm({ vaultId }: { vaultId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  async function handleFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).filter((f) => f.name.endsWith(".md"));
    e.target.value = "";
    if (files.length === 0) return;

    setError(null);
    setUploading(true);
    try {
      for (const file of files) {
        const relativePath = (file as FileWithRelativePath).webkitRelativePath || file.name;
        const content = await file.text();
        await uploadFileAction({ vaultId, path: relativePath, content });
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded border p-4">
      <label className="text-sm font-medium">Upload markdown files or an entire vault folder</label>
      <input type="file" multiple accept=".md" onChange={handleFiles} disabled={uploading} className="text-sm" />
      <input
        type="file"
        // @ts-expect-error non-standard attribute, Chrome/Safari/Firefox all support it
        webkitdirectory=""
        multiple
        onChange={handleFiles}
        disabled={uploading}
        className="text-sm"
      />
      {uploading ? <p className="text-sm text-neutral-500">Uploading…</p> : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
