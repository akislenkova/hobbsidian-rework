"use server";

import { z, ZodError } from "zod";
import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { vault, vaultFile, aclEntry, agent } from "@/db/schema";
import { user as userTable } from "@/db/auth-schema";
import { getServerSession } from "@/lib/session";
import { writeVaultFile, readVaultFile, deleteVaultFile } from "@/lib/vault/storage";
import { checkReadAccess, recordAudit, assertValidAgentDid, AclError } from "@/lib/vault/acl";
import { VAULT_DEPARTMENTS, isVaultDepartment } from "@/lib/vault/departments";

class ActionError extends Error {}

/**
 * Next.js forwards a Server Action's thrown `Error.message` to the client
 * verbatim — unlike render errors, it is NOT redacted in production. Every
 * exported action routes its body through this so only deliberately
 * reviewed `ActionError` messages ever reach the browser; anything else
 * (a raw DB/driver error, for instance) is logged server-side and replaced
 * with a generic message.
 */
async function runAction<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ActionError) throw err;
    if (err instanceof AclError) throw new ActionError(err.message);
    if (err instanceof ZodError) throw new ActionError("Invalid input");
    console.error("[vault action] unexpected error:", err);
    throw new ActionError("Something went wrong. Please try again.");
  }
}

async function requireUser() {
  const session = await getServerSession();
  if (!session) throw new ActionError("Not authenticated");
  return session.user;
}

const createVaultSchema = z.object({
  name: z.string().trim().min(1).max(200),
  department: z
    .union([z.enum(VAULT_DEPARTMENTS), z.literal(""), z.null()])
    .optional()
    .transform((v) => (v && isVaultDepartment(v) ? v : null)),
});

export async function createVaultAction(input: z.infer<typeof createVaultSchema>) {
  return runAction(async () => {
    const user = await requireUser();
    const { name, department } = createVaultSchema.parse(input);
    const db = getDb();
    const [created] = await db
      .insert(vault)
      .values({ ownerId: user.id, name, department })
      .returning({ id: vault.id });
    revalidatePath("/vaults");
    return created;
  });
}

const updateVaultDepartmentSchema = z.object({
  vaultId: z.string().uuid(),
  department: z
    .union([z.enum(VAULT_DEPARTMENTS), z.literal(""), z.null()])
    .transform((v) => (v && isVaultDepartment(v) ? v : null)),
});

export async function updateVaultDepartmentAction(
  input: z.infer<typeof updateVaultDepartmentSchema>,
) {
  return runAction(async () => {
    const user = await requireUser();
    const { vaultId, department } = updateVaultDepartmentSchema.parse(input);
    const db = getDb();
    const [owned] = await db
      .select({ id: vault.id })
      .from(vault)
      .where(and(eq(vault.id, vaultId), eq(vault.ownerId, user.id)))
      .limit(1);
    if (!owned) throw new ActionError("Vault not found");
    await db
      .update(vault)
      .set({ department, updatedAt: new Date() })
      .where(eq(vault.id, vaultId));
    revalidatePath("/vaults");
    revalidatePath(`/vaults/${vaultId}`);
  });
}

const uploadFileSchema = z.object({
  vaultId: z.string().uuid(),
  // Logical path within the vault, e.g. "notes/todo.md". Never used as a
  // filesystem path directly — see src/lib/vault/storage.ts.
  path: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((p) => !p.includes("..") && !p.startsWith("/"), "Invalid path")
    .refine((p) => p.endsWith(".md"), "Only .md files are supported"),
  content: z.string().max(5 * 1024 * 1024, "File must be under 5MB"),
});

export async function uploadFileAction(input: z.infer<typeof uploadFileSchema>) {
  return runAction(async () => {
    const user = await requireUser();
    const { vaultId, path: filePath, content } = uploadFileSchema.parse(input);
    const db = getDb();

    const [owned] = await db
      .select({ id: vault.id })
      .from(vault)
      .where(and(eq(vault.id, vaultId), eq(vault.ownerId, user.id)))
      .limit(1);
    if (!owned) throw new ActionError("Vault not found");

    // Look up any existing file at this path first — re-uploading always
    // writes a fresh storage key (writeVaultFile never reuses one), so the
    // previous on-disk blob must be explicitly deleted after the DB row is
    // updated, or it leaks on every re-upload of the same path.
    const [existing] = await db
      .select({ storageKey: vaultFile.storageKey })
      .from(vaultFile)
      .where(and(eq(vaultFile.vaultId, vaultId), eq(vaultFile.path, filePath)))
      .limit(1);

    const title = filePath.split("/").pop() ?? filePath;
    const { storageKey, sizeBytes } = await writeVaultFile(content);

    const [file] = await db
      .insert(vaultFile)
      .values({ vaultId, path: filePath, title, storageKey, sizeBytes: String(sizeBytes) })
      .onConflictDoUpdate({
        target: [vaultFile.vaultId, vaultFile.path],
        set: { storageKey, sizeBytes: String(sizeBytes), title, updatedAt: new Date() },
      })
      .returning({ id: vaultFile.id });

    if (existing) await deleteVaultFile(existing.storageKey);

    await recordAudit({ fileId: file?.id, actor: { type: "user", userId: user.id }, action: "upload", allowed: true });

    // New path only: copy unique principals already granted on sibling files.
    // Re-upload of an existing path keeps that file's own ACL (revokes stick).
    if (!existing && file?.id) {
      await inheritSiblingAclToFile({
        db,
        vaultId,
        fileId: file.id,
        grantedByUserId: user.id,
      });
    }

    revalidatePath(`/vaults/${vaultId}`);
    return file;
  });
}

async function inheritSiblingAclToFile({
  db,
  vaultId,
  fileId,
  grantedByUserId,
}: {
  db: ReturnType<typeof getDb>;
  vaultId: string;
  fileId: string;
  grantedByUserId: string;
}) {
  const siblingGrants = await db
    .select({
      principalType: aclEntry.principalType,
      userId: aclEntry.userId,
      agentDid: aclEntry.agentDid,
    })
    .from(aclEntry)
    .innerJoin(vaultFile, eq(aclEntry.fileId, vaultFile.id))
    .where(and(eq(vaultFile.vaultId, vaultId), ne(vaultFile.id, fileId)));

  const seen = new Set<string>();
  for (const grant of siblingGrants) {
    const key =
      grant.principalType === "user" ? `user:${grant.userId ?? ""}` : `agent:${grant.agentDid ?? ""}`;
    if (!grant.userId && !grant.agentDid) continue;
    if (seen.has(key)) continue;
    seen.add(key);

    if (grant.principalType === "user" && grant.userId) {
      await db
        .insert(aclEntry)
        .values({
          fileId,
          principalType: "user",
          userId: grant.userId,
          grantedByUserId,
        })
        .onConflictDoNothing();
    } else if (grant.principalType === "agent" && grant.agentDid) {
      await db
        .insert(aclEntry)
        .values({
          fileId,
          principalType: "agent",
          agentDid: grant.agentDid,
          grantedByUserId,
        })
        .onConflictDoNothing();
    }

    await recordAudit({
      fileId,
      actor: { type: "user", userId: grantedByUserId },
      action: "grant",
      allowed: true,
      metadata: {
        via: "upload-inherit",
        principalType: grant.principalType,
        userId: grant.userId,
        agentDid: grant.agentDid,
      },
    });
  }
}

const deleteFileSchema = z.object({ fileId: z.string().uuid() });

export async function deleteFileAction(input: z.infer<typeof deleteFileSchema>) {
  return runAction(async () => {
    const user = await requireUser();
    const { fileId } = deleteFileSchema.parse(input);
    const db = getDb();

    const [file] = await db
      .select({ id: vaultFile.id, vaultId: vaultFile.vaultId, storageKey: vaultFile.storageKey, ownerId: vault.ownerId })
      .from(vaultFile)
      .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
      .where(eq(vaultFile.id, fileId))
      .limit(1);
    if (!file || file.ownerId !== user.id) throw new ActionError("File not found");

    // Audit while the vault_file row still exists — audit_log.file_id has a
    // FK to vault_file.id, so inserting after delete fails and leaves the
    // client with a generic error even though the file is already gone.
    await recordAudit({ fileId, actor: { type: "user", userId: user.id }, action: "delete", allowed: true });
    await db.delete(vaultFile).where(eq(vaultFile.id, fileId));
    await deleteVaultFile(file.storageKey);
    revalidatePath(`/vaults/${file.vaultId}`);
  });
}

export async function readFileAction(input: { fileId: string }) {
  return runAction(async () => {
    const user = await requireUser();
    const fileId = z.string().uuid().parse(input.fileId);
    const principal = { type: "user" as const, userId: user.id };

    const access = await checkReadAccess(fileId, principal);
    if (!access.exists) {
      await recordAudit({ actor: principal, action: "read", allowed: false, metadata: { requestedFileId: fileId } });
      throw new ActionError("File not found");
    }
    await recordAudit({ fileId, actor: principal, action: "read", allowed: access.allowed });
    if (!access.allowed) throw new ActionError("Access denied");

    const db = getDb();
    const [file] = await db.select().from(vaultFile).where(eq(vaultFile.id, fileId)).limit(1);
    if (!file) throw new ActionError("File not found");

    const content = await readVaultFile(file.storageKey);
    return { file, content };
  });
}

const grantSchema = z.object({
  fileId: z.string().uuid(),
  principal: z.discriminatedUnion("type", [
    z.object({ type: z.literal("user"), email: z.string().email() }),
    z.object({ type: z.literal("agent"), did: z.string() }),
  ]),
});

export async function grantAccessAction(input: z.infer<typeof grantSchema>) {
  return runAction(async () => {
    const user = await requireUser();
    const { fileId, principal } = grantSchema.parse(input);
    const db = getDb();

    const [file] = await db
      .select({ ownerId: vault.ownerId })
      .from(vaultFile)
      .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
      .where(eq(vaultFile.id, fileId))
      .limit(1);
    if (!file || file.ownerId !== user.id) throw new ActionError("File not found");

    if (principal.type === "user") {
      const [target] = await db.select({ id: userTable.id }).from(userTable).where(eq(userTable.email, principal.email)).limit(1);
      if (!target) throw new ActionError("No user with that email");
      await db
        .insert(aclEntry)
        .values({ fileId, principalType: "user", userId: target.id, grantedByUserId: user.id })
        .onConflictDoNothing();
    } else {
      assertValidAgentDid(principal.did);
      const [registeredAgent] = await db.select({ did: agent.did }).from(agent).where(eq(agent.did, principal.did)).limit(1);
      if (!registeredAgent) throw new ActionError("Agent DID is not registered");
      await db
        .insert(aclEntry)
        .values({ fileId, principalType: "agent", agentDid: principal.did, grantedByUserId: user.id })
        .onConflictDoNothing();
    }

    await recordAudit({
      fileId,
      actor: { type: "user", userId: user.id },
      action: "grant",
      allowed: true,
      metadata: { principal },
    });
    revalidatePath(`/vaults`);
  });
}

const grantVaultSchema = z.object({
  vaultId: z.string().uuid(),
  principal: z.discriminatedUnion("type", [
    z.object({ type: z.literal("user"), email: z.string().email() }),
    z.object({ type: z.literal("agent"), did: z.string() }),
  ]),
});

/**
 * Convenience: insert one per-file ACL row for every file currently in the
 * vault. This is not a vault-wide grant — new uploads still need a fresh
 * share (or another run of this action). Matches checkReadAccess: ACLs stay
 * per-file.
 */
export async function grantVaultAccessAction(input: z.infer<typeof grantVaultSchema>) {
  return runAction(async () => {
    const user = await requireUser();
    const { vaultId, principal } = grantVaultSchema.parse(input);
    const db = getDb();

    const [owned] = await db
      .select({ id: vault.id })
      .from(vault)
      .where(and(eq(vault.id, vaultId), eq(vault.ownerId, user.id)))
      .limit(1);
    if (!owned) throw new ActionError("Vault not found");

    let userId: string | null = null;
    let agentDid: string | null = null;
    if (principal.type === "user") {
      const [target] = await db
        .select({ id: userTable.id })
        .from(userTable)
        .where(eq(userTable.email, principal.email))
        .limit(1);
      if (!target) throw new ActionError("No user with that email");
      userId = target.id;
    } else {
      assertValidAgentDid(principal.did);
      const [registeredAgent] = await db
        .select({ did: agent.did })
        .from(agent)
        .where(eq(agent.did, principal.did))
        .limit(1);
      if (!registeredAgent) throw new ActionError("Agent DID is not registered");
      agentDid = principal.did;
    }

    const files = await db.select({ id: vaultFile.id }).from(vaultFile).where(eq(vaultFile.vaultId, vaultId));
    let granted = 0;
    for (const file of files) {
      if (principal.type === "user" && userId) {
        await db
          .insert(aclEntry)
          .values({ fileId: file.id, principalType: "user", userId, grantedByUserId: user.id })
          .onConflictDoNothing();
      } else if (agentDid) {
        await db
          .insert(aclEntry)
          .values({
            fileId: file.id,
            principalType: "agent",
            agentDid,
            grantedByUserId: user.id,
          })
          .onConflictDoNothing();
      }
      await recordAudit({
        fileId: file.id,
        actor: { type: "user", userId: user.id },
        action: "grant",
        allowed: true,
        metadata: { principal, via: "vault-bulk" },
      });
      granted += 1;
    }

    revalidatePath("/vaults");
    revalidatePath(`/vaults/${vaultId}`);
    return { granted };
  });
}

const revokeSchema = z.object({ aclEntryId: z.string().uuid() });

export async function revokeAccessAction(input: z.infer<typeof revokeSchema>) {
  return runAction(async () => {
    const user = await requireUser();
    const { aclEntryId } = revokeSchema.parse(input);
    const db = getDb();

    const [entry] = await db
      .select({ id: aclEntry.id, fileId: aclEntry.fileId, ownerId: vault.ownerId })
      .from(aclEntry)
      .innerJoin(vaultFile, eq(aclEntry.fileId, vaultFile.id))
      .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
      .where(eq(aclEntry.id, aclEntryId))
      .limit(1);
    if (!entry || entry.ownerId !== user.id) throw new ActionError("Access grant not found");

    await db.delete(aclEntry).where(eq(aclEntry.id, aclEntryId));
    await recordAudit({ fileId: entry.fileId, actor: { type: "user", userId: user.id }, action: "revoke", allowed: true });
  });
}

const claimAgentSchema = z.object({
  did: z.string(),
  label: z.string().trim().min(1).max(200),
});

/**
 * Agents self-register via POST /api/agents/register (see that route) —
 * there's no human-driven registration action anymore, since the server
 * needs the agent's actual public key to ever verify anything, and only
 * the agent itself has that. This lets a human give an unclaimed
 * self-registered agent a friendly label, "claiming" it in the process:
 * once claimed, only that same human can rename it again. Claiming has no
 * effect on access — see the `agent` table's doc comment — it just
 * prevents label griefing on a DID other people might also be granting
 * access to.
 */
export async function claimAgentAction(input: z.infer<typeof claimAgentSchema>) {
  return runAction(async () => {
    const user = await requireUser();
    const { did, label } = claimAgentSchema.parse(input);
    const db = getDb();

    const [existing] = await db.select({ registeredByUserId: agent.registeredByUserId }).from(agent).where(eq(agent.did, did)).limit(1);
    if (!existing) throw new ActionError("No agent registered with that DID");
    if (existing.registeredByUserId && existing.registeredByUserId !== user.id) {
      throw new ActionError("This agent has already been claimed by another user");
    }

    await db.update(agent).set({ label, registeredByUserId: user.id }).where(eq(agent.did, did));
  });
}
