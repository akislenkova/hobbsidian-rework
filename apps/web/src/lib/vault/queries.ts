import { eq, and, desc } from "drizzle-orm";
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
    .select({ id: vaultFile.id, path: vaultFile.path })
    .from(aclEntry)
    .innerJoin(vaultFile, eq(aclEntry.fileId, vaultFile.id))
    .where(and(eq(aclEntry.agentDid, did), eq(aclEntry.principalType, "agent")))
    .orderBy(vaultFile.path);
}
