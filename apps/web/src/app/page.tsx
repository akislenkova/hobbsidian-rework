import Link from "next/link";
import { getServerSession } from "@/lib/session";

export default async function Home() {
  const session = await getServerSession();

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center gap-8 px-6 text-center">
      <div className="flex flex-col gap-3">
        <h1 className="text-4xl font-semibold tracking-tight">Hobbsidian</h1>
        <p className="text-lg text-neutral-500">A vault you can share.</p>
        <p className="text-sm text-neutral-400">Per-file ACLs for humans and AI agents.</p>
      </div>
      {session ? (
        <Link href="/vaults" className="rounded bg-neutral-900 px-6 py-3 text-sm font-medium text-white">
          Go to your vaults
        </Link>
      ) : (
        <div className="flex gap-4">
          <Link href="/sign-in" className="rounded border px-6 py-3 text-sm font-medium">
            Sign In
          </Link>
          <Link href="/sign-up" className="rounded bg-neutral-900 px-6 py-3 text-sm font-medium text-white">
            Sign Up
          </Link>
        </div>
      )}
    </main>
  );
}
