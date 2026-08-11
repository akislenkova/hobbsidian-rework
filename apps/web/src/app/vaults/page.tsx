import { redirect } from "next/navigation";
import Link from "next/link";
import { getServerSession } from "@/lib/session";
import { listVaultsForUser } from "@/lib/vault/queries";
import { CreateVaultForm } from "./CreateVaultForm";

export default async function VaultsPage() {
  const session = await getServerSession();
  if (!session) redirect("/sign-in");

  const vaults = await listVaultsForUser(session.user.id);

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
              {v.name}
            </Link>
          </li>
        ))}
        {vaults.length === 0 ? <p className="text-sm text-neutral-500">No vaults yet.</p> : null}
      </ul>
    </main>
  );
}
