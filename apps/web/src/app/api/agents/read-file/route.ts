import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { vaultFile } from "@/db/schema";
import { checkReadAccess, recordAudit } from "@/lib/vault/acl";
import { readVaultFile } from "@/lib/vault/storage";
import { agentRequestSchema, authenticateAgentRequest, AgentAuthError } from "@/lib/agent-auth/verify-agent-request";
import { isRateLimited, clientIdentifier } from "@/lib/rate-limit";

const readFileSchema = agentRequestSchema.extend({
  fileId: z.string().uuid(),
});

/**
 * Reads a single file as a DID-authenticated agent. Every call must
 * include a fresh challenge+assertion (see challenge-store.ts) — there is
 * no session or bearer token here, by design (see PROGRESS.md's design
 * decision on identity: this is deliberately separate from the OAuth/MCP
 * surface, which authenticates as the human who owns the vault instead).
 */
export async function POST(request: Request) {
  if (isRateLimited(`agents:read-file:${clientIdentifier(request)}`, { windowMs: 60_000, max: 60 })) {
    return Response.json({ error: "Too many requests. Try again later." }, { status: 429 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = readFileSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid request body" }, { status: 400 });
  const { did, assertion, fileId } = parsed.data;

  try {
    await authenticateAgentRequest(did, assertion);
  } catch (err) {
    if (err instanceof AgentAuthError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }

  const principal = { type: "agent" as const, did };
  const access = await checkReadAccess(fileId, principal);
  if (!access.exists) {
    await recordAudit({ actor: principal, action: "read", allowed: false, metadata: { via: "agent-api", requestedFileId: fileId } });
    return Response.json({ error: "File not found" }, { status: 404 });
  }
  await recordAudit({ fileId, actor: principal, action: "read", allowed: access.allowed, metadata: { via: "agent-api" } });
  if (!access.allowed) {
    return Response.json({ error: "Access denied" }, { status: 403 });
  }

  const db = getDb();
  const [file] = await db.select().from(vaultFile).where(eq(vaultFile.id, fileId)).limit(1);
  if (!file) return Response.json({ error: "File not found" }, { status: 404 });

  const content = await readVaultFile(file.storageKey);
  return Response.json({ path: file.path, content });
}
