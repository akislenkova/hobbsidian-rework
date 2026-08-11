import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { vault, vaultFile, aclEntry, auditLog } from "@/db/schema";
import { isValidDid } from "@kya-os/id";

export type Principal = { type: "user"; userId: string } | { type: "agent"; did: string };

export type ReadAccessCheck = { exists: false } | { exists: true; allowed: boolean };

/**
 * Deny-by-default access check for a single file. The file's vault owner
 * always has implicit read access; every other principal (human or agent)
 * needs an explicit acl_entry row. There is no vault-wide grant — ACLs are
 * always per-file, which is the whole point of this system.
 *
 * Distinguishes "file doesn't exist" from "exists but access denied" so
 * callers can audit-log correctly — `audit_log.file_id` has a foreign key
 * to `vault_file.id`, so a nonexistent file id must never be passed as
 * `recordAudit`'s `fileId` (see `recordAudit`'s doc comment).
 */
export async function checkReadAccess(fileId: string, principal: Principal): Promise<ReadAccessCheck> {
  const db = getDb();

  const [file] = await db
    .select({ ownerId: vault.ownerId })
    .from(vaultFile)
    .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
    .where(eq(vaultFile.id, fileId))
    .limit(1);

  if (!file) return { exists: false };
  if (principal.type === "user" && file.ownerId === principal.userId) return { exists: true, allowed: true };

  const principalFilter =
    principal.type === "user"
      ? eq(aclEntry.userId, principal.userId)
      : eq(aclEntry.agentDid, principal.did);

  const [entry] = await db
    .select({ id: aclEntry.id })
    .from(aclEntry)
    .where(and(eq(aclEntry.fileId, fileId), eq(aclEntry.principalType, principal.type), principalFilter))
    .limit(1);

  return { exists: true, allowed: entry !== undefined };
}

/**
 * Convenience wrapper over `checkReadAccess` for callers that don't need to
 * distinguish "not found" from "denied" (both are just "you can't read
 * this"). Do NOT use this result as `recordAudit`'s `fileId` when it's
 * `false` and the file might not exist — check `checkReadAccess` directly
 * in any code path that also calls `recordAudit`.
 */
export async function canReadFile(fileId: string, principal: Principal): Promise<boolean> {
  const result = await checkReadAccess(fileId, principal);
  return result.exists && result.allowed;
}

export async function recordAudit(params: {
  /** Omit when the referenced file doesn't exist — the column has a foreign
   * key to vault_file.id, so passing a nonexistent id fails the insert.
   * Put the attempted id in `metadata` instead in that case. */
  fileId?: string;
  actor: Principal;
  action: "read" | "grant" | "revoke" | "upload" | "delete";
  allowed: boolean;
  metadata?: Record<string, unknown>;
}) {
  const db = getDb();
  await db.insert(auditLog).values({
    fileId: params.fileId,
    actorType: params.actor.type,
    actorUserId: params.actor.type === "user" ? params.actor.userId : null,
    actorAgentDid: params.actor.type === "agent" ? params.actor.did : null,
    action: params.action,
    allowed: params.allowed,
    metadata: params.metadata,
  });
}

/**
 * Thrown for expected, safe-to-surface validation failures in this module
 * (as opposed to unexpected/internal errors). Recognized by actions.ts's
 * `runAction` wrapper as safe to forward verbatim to the client.
 */
export class AclError extends Error {}

export function assertValidAgentDid(did: string): void {
  if (!isValidDid(did)) {
    throw new AclError("Invalid agent DID");
  }
}
