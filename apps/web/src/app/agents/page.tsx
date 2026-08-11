import { redirect } from "next/navigation";
import Link from "next/link";
import { getServerSession } from "@/lib/session";
import { listAllAgents } from "@/lib/vault/queries";
import { ClaimAgentForm } from "./ClaimAgentForm";

export default async function AgentsPage() {
  const session = await getServerSession();
  if (!session) redirect("/sign-in");

  const agents = await listAllAgents();

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <Link href="/vaults" className="text-sm text-neutral-500 underline">
        ← Your vaults
      </Link>
      <h1 className="mb-2 mt-2 text-2xl font-semibold">AI agents</h1>
      <p className="mb-8 text-sm text-neutral-500">
        Agents register themselves — a running agent generates its own keypair, derives its verifier-only DID, and
        calls <code className="rounded bg-neutral-100 px-1 py-0.5">POST /api/agents/register</code>. Once an agent
        shows up here, grant it access to a file the same way you'd share with a person, from that file's page. You
        can optionally claim an unclaimed agent to give it a friendly label — once claimed, only you can rename it.
      </p>
      <ul className="flex flex-col gap-2">
        {agents.map((a) => (
          <li key={a.did} className="rounded border px-4 py-3">
            <p className="font-medium">{a.label}</p>
            <p className="break-all text-xs text-neutral-500">{a.did}</p>
            <div className="mt-1 text-xs text-neutral-400">
              {a.claimedByUserId ? (
                a.claimedByUserId === session.user.id ? (
                  "Claimed by you"
                ) : (
                  `Claimed by ${a.claimedByEmail ?? "another user"}`
                )
              ) : (
                <ClaimAgentForm did={a.did} />
              )}
            </div>
          </li>
        ))}
        {agents.length === 0 ? (
          <p className="text-sm text-neutral-500">
            No agents registered yet. Run a reference agent client against this server to register one.
          </p>
        ) : null}
      </ul>
    </main>
  );
}
