import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getServerSession } from "@/lib/session";
import { getReadableFile, listAclEntriesForFile } from "@/lib/vault/queries";
import { readVaultFile } from "@/lib/vault/storage";
import { recordAudit } from "@/lib/vault/acl";
import { MarkdownViewer } from "@/components/MarkdownViewer";
import { AclManager } from "./AclManager";

export default async function FilePage({
  params,
}: {
  params: Promise<{ vaultId: string; fileId: string }>;
}) {
  const { vaultId, fileId } = await params;
  const session = await getServerSession();
  if (!session) redirect("/sign-in");

  const principal = { type: "user" as const, userId: session.user.id };
  const readable = await getReadableFile(fileId, session.user.id);
  if (!readable || readable.file.vaultId !== vaultId) {
    await recordAudit({
      actor: principal,
      action: "read",
      allowed: false,
      metadata: { via: "ui", requestedFileId: fileId, vaultId },
    });
    notFound();
  }

  const { file, isOwner } = readable;
  await recordAudit({
    fileId,
    actor: principal,
    action: "read",
    allowed: true,
    metadata: { via: "ui" },
  });
  const content = await readVaultFile(file.storageKey);
  const aclEntries = isOwner ? await listAclEntriesForFile(fileId) : [];

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <Link
        href={isOwner ? `/vaults/${vaultId}` : "/vaults"}
        className="text-sm text-neutral-500 underline"
      >
        {isOwner ? "← Back to vault" : "← Back to vaults"}
      </Link>
      <h1 className="mb-2 mt-2 text-2xl font-semibold">{file.path}</h1>
      {!isOwner ? (
        <p className="mb-8 text-sm text-neutral-500">Shared with you (read-only).</p>
      ) : (
        <div className="mb-8" />
      )}

      {isOwner ? (
        <section className="mb-10 rounded border p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500">
            Sharing
          </h2>
          <AclManager fileId={fileId} entries={aclEntries} />
        </section>
      ) : null}

      <MarkdownViewer content={content} />
    </main>
  );
}
