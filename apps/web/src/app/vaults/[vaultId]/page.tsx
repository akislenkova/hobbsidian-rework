import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getServerSession } from "@/lib/session";
import { getOwnedVault, listFilesForVault } from "@/lib/vault/queries";
import { UploadFileForm } from "./UploadFileForm";
import { DeleteFileButton } from "./DeleteFileButton";
import { VaultDepartmentForm } from "./VaultDepartmentForm";
import { GrantVaultForm } from "./GrantVaultForm";

export default async function VaultPage({ params }: { params: Promise<{ vaultId: string }> }) {
  const { vaultId } = await params;
  const session = await getServerSession();
  if (!session) redirect("/sign-in");

  const vault = await getOwnedVault(vaultId, session.user.id);
  if (!vault) notFound();

  const files = await listFilesForVault(vaultId);

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <Link href="/vaults" className="text-sm text-neutral-500 underline">
        ← Your vaults
      </Link>
      <h1 className="mb-2 mt-2 text-2xl font-semibold">{vault.name}</h1>
      <VaultDepartmentForm vaultId={vaultId} department={vault.department} />
      <GrantVaultForm vaultId={vaultId} fileCount={files.length} />
      <UploadFileForm vaultId={vaultId} />
      <ul className="mt-8 flex flex-col gap-2">
        {files.map((f) => (
          <li key={f.id} className="flex items-center justify-between rounded border px-4 py-3">
            <Link href={`/vaults/${vaultId}/files/${f.id}`} className="hover:underline">
              {f.path}
            </Link>
            <DeleteFileButton fileId={f.id} />
          </li>
        ))}
        {files.length === 0 ? <p className="text-sm text-neutral-500">No files yet.</p> : null}
      </ul>
    </main>
  );
}
