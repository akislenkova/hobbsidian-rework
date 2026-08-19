import { eq, and, desc, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { vault, vaultFile, aclEntry, agent } from "@/db/schema";
import { user as userTable } from "@/db/auth-schema";

export async function listVaultsForUser(userId: string) {
  const db = getDb();
  return db.select().from(vault).where(eq(vault.ownerId, userId)).orderBy(desc(vault.createdAt));
}

export async function getOwnedVault(vaultId: string, userId: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(vault)
    .where(eq(vault.id, vaultId))
    .limit(1);
  if (!row || row.ownerId !== userId) return null;
  return row;
}

export async function listFilesForVault(vaultId: string) {
  const db = getDb();
  return db.select().from(vaultFile).where(eq(vaultFile.vaultId, vaultId)).orderBy(vaultFile.path);
}

export async function listOwnedFilesForUser(userId: string) {
  const db = getDb();
  return db
    .select({ id: vaultFile.id, vaultId: vaultFile.vaultId, path: vaultFile.path })
    .from(vaultFile)
    .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
    .where(eq(vault.ownerId, userId))
    .orderBy(vaultFile.path);
}

/**
 * Files the user can read: everything in vaults they own, plus any file with
 * an explicit per-file ACL grant to their user id. Owned rows win if both
 * somehow apply (owners don't need an ACL entry). Sorted by path.
 */
export async function listAccessibleFilesForUser(userId: string) {
  const db = getDb();
  const owned = await db
    .select({
      id: vaultFile.id,
      vaultId: vaultFile.vaultId,
      path: vaultFile.path,
      department: vault.department,
    })
    .from(vaultFile)
    .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
    .where(eq(vault.ownerId, userId));

  const granted = await db
    .select({
      id: vaultFile.id,
      vaultId: vaultFile.vaultId,
      path: vaultFile.path,
      department: vault.department,
    })
    .from(aclEntry)
    .innerJoin(vaultFile, eq(aclEntry.fileId, vaultFile.id))
    .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
    .where(and(eq(aclEntry.principalType, "user"), eq(aclEntry.userId, userId)));

  const byId = new Map<
    string,
    {
      id: string;
      vaultId: string;
      path: string;
      department: string | null;
      access: "owner" | "shared";
    }
  >();
  for (const f of owned) {
    byId.set(f.id, { ...f, access: "owner" });
  }
  for (const f of granted) {
    if (!byId.has(f.id)) byId.set(f.id, { ...f, access: "shared" });
  }
  return [...byId.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export async function getOwnedFile(fileId: string, userId: string) {
  const db = getDb();
  const [row] = await db
    .select({ file: vaultFile, ownerId: vault.ownerId })
    .from(vaultFile)
    .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
    .where(eq(vaultFile.id, fileId))
    .limit(1);
  if (!row || row.ownerId !== userId) return null;
  return row.file;
}

/**
 * File metadata if the user may read it (owner or ACL grant). `isOwner`
 * drives UI (sharing panel is owner-only).
 */
export async function getReadableFile(fileId: string, userId: string) {
  const db = getDb();
  const [row] = await db
    .select({ file: vaultFile, ownerId: vault.ownerId })
    .from(vaultFile)
    .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
    .where(eq(vaultFile.id, fileId))
    .limit(1);
  if (!row) return null;
  if (row.ownerId === userId) return { file: row.file, isOwner: true as const };

  const [grant] = await db
    .select({ id: aclEntry.id })
    .from(aclEntry)
    .where(
      and(
        eq(aclEntry.fileId, fileId),
        eq(aclEntry.principalType, "user"),
        eq(aclEntry.userId, userId),
      ),
    )
    .limit(1);
  if (!grant) return null;
  return { file: row.file, isOwner: false as const };
}

/** Files shared with this user via ACL (excludes files they own). */
export async function listSharedFilesForUser(userId: string) {
  const db = getDb();
  return db
    .select({
      id: vaultFile.id,
      vaultId: vaultFile.vaultId,
      path: vaultFile.path,
      title: vaultFile.title,
      vaultName: vault.name,
      department: vault.department,
      ownerEmail: userTable.email,
    })
    .from(aclEntry)
    .innerJoin(vaultFile, eq(aclEntry.fileId, vaultFile.id))
    .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
    .innerJoin(userTable, eq(vault.ownerId, userTable.id))
    .where(
      and(
        eq(aclEntry.principalType, "user"),
        eq(aclEntry.userId, userId),
        ne(vault.ownerId, userId),
      ),
    )
    .orderBy(vaultFile.path);
}

export async function listAclEntriesForFile(fileId: string) {
  const db = getDb();
  const rows = await db
    .select({
      id: aclEntry.id,
      principalType: aclEntry.principalType,
      userId: aclEntry.userId,
      agentDid: aclEntry.agentDid,
      createdAt: aclEntry.createdAt,
      userEmail: userTable.email,
      agentLabel: agent.label,
    })
    .from(aclEntry)
    .leftJoin(userTable, eq(aclEntry.userId, userTable.id))
    .leftJoin(agent, eq(aclEntry.agentDid, agent.did))
    .where(eq(aclEntry.fileId, fileId))
    .orderBy(desc(aclEntry.createdAt));
  return rows;
}

/**
 * All self-registered agents, not just ones a given human claimed — any
 * human can grant file access to any registered agent DID (see the `agent`
 * table's doc comment), so the /agents directory needs to show all of
 * them, not scope by who first registered or claimed each one.
 */
export async function listAllAgents() {
  const db = getDb();
  return db
    .select({
      did: agent.did,
      label: agent.label,
      credentialId: agent.credentialId,
      createdAt: agent.createdAt,
      claimedByUserId: agent.registeredByUserId,
      claimedByEmail: userTable.email,
    })
    .from(agent)
    .leftJoin(userTable, eq(agent.registeredByUserId, userTable.id))
    .orderBy(desc(agent.createdAt));
}

export async function listGrantedFilesForAgent(did: string) {
  const db = getDb();
  return db
    .select({
      id: vaultFile.id,
      path: vaultFile.path,
      vaultId: vaultFile.vaultId,
      department: vault.department,
    })
    .from(aclEntry)
    .innerJoin(vaultFile, eq(aclEntry.fileId, vaultFile.id))
    .innerJoin(vault, eq(vaultFile.vaultId, vault.id))
    .where(and(eq(aclEntry.agentDid, did), eq(aclEntry.principalType, "agent")))
    .orderBy(vaultFile.path);
}
