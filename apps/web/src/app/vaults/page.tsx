import { redirect } from "next/navigation";
import Link from "next/link";
import { getServerSession } from "@/lib/session";
import { listVaultsForUser, listSharedFilesForUser } from "@/lib/vault/queries";
import { departmentLabel, isVaultDepartment } from "@/lib/vault/departments";
import { CreateVaultForm } from "./CreateVaultForm";

export default async function VaultsPage() {
  const session = await getServerSession();
  if (!session) redirect("/sign-in");

  const [vaults, shared] = await Promise.all([
    listVaultsForUser(session.user.id),
    listSharedFilesForUser(session.user.id),
  ]);

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <div className="mb-8 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Your vaults</h1>
        <Link href="/agents" className="text-sm underline">
          Manage agents
        </Link>
      </div>
      <CreateVaultForm />
      <ul className="mt-8 flex flex-col gap-2">
        {vaults.map((v) => (
          <li key={v.id}>
            <Link href={`/vaults/${v.id}`} className="block rounded border px-4 py-3 hover:bg-neutral-50">
              <span className="font-medium">{v.name}</span>
              <span className="mt-1 block text-sm text-neutral-500">
                {departmentLabel(v.department && isVaultDepartment(v.department) ? v.department : null)}
              </span>
            </Link>
          </li>
        ))}
        {vaults.length === 0 ? <p className="text-sm text-neutral-500">No vaults yet.</p> : null}
      </ul>

      <section className="mt-14">
        <h2 className="mb-4 text-lg font-semibold">Shared with you</h2>
        <ul className="flex flex-col gap-2">
          {shared.map((f) => (
            <li key={f.id}>
              <Link
                href={`/vaults/${f.vaultId}/files/${f.id}`}
                className="block rounded border px-4 py-3 hover:bg-neutral-50"
              >
                <span className="font-medium">{f.path}</span>
                <span className="mt-1 block text-sm text-neutral-500">
                  {f.vaultName}
                  {f.department ? ` · ${f.department}` : ""} · from {f.ownerEmail}
                </span>
              </Link>
            </li>
          ))}
          {shared.length === 0 ? (
            <p className="text-sm text-neutral-500">Nothing shared with you yet.</p>
          ) : null}
        </ul>
      </section>
    </main>
  );
}
