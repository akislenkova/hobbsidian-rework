import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getServerSession } from "@/lib/session";
import { getOwnedFile, listAclEntriesForFile } from "@/lib/vault/queries";
import { readVaultFile } from "@/lib/vault/storage";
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

  const file = await getOwnedFile(fileId, session.user.id);
  if (!file) notFound();

  const [content, aclEntries] = await Promise.all([readVaultFile(file.storageKey), listAclEntriesForFile(fileId)]);

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <Link href={`/vaults/${vaultId}`} className="text-sm text-neutral-500 underline">
        ← Back to vault
      </Link>
      <h1 className="mb-8 mt-2 text-2xl font-semibold">{file.path}</h1>

      <section className="mb-10 rounded border p-4">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500">Sharing</h2>
        <AclManager fileId={fileId} entries={aclEntries} />
      </section>

      <MarkdownViewer content={content} />
    </main>
  );
}
