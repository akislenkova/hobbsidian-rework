import { pgTable, text, timestamp, boolean, uuid, jsonb, bigint, uniqueIndex, index } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

/**
 * A vault is a top-level collection of markdown files owned by one user,
 * mirroring an Obsidian vault. ACLs are always scoped to a vault's files,
 * never to the vault as a whole — "per-file ACLs" is the whole point.
 *
 * `department` is optional Hermes-aligned metadata (engineering / operations /
 * sales / legal). It does not grant access by itself — use it to group vaults
 * and to hint `hermes:dept:*` filing when bridging into Enterprise RAG.
 */
export const vault = pgTable("vault", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: text("owner_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  department: text("department"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const vaultFile = pgTable(
  "vault_file",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    // Path within the vault, e.g. "projects/roadmap.md". Never trust this
    // for filesystem access directly — it's a logical key, not a disk path.
    path: text("path").notNull(),
    title: text("title").notNull(),
    // Where the actual markdown bytes live on disk (VAULT_STORAGE_DIR),
    // keyed by this file's id rather than its user-controlled path.
    storageKey: text("storage_key").notNull(),
    sizeBytes: text("size_bytes").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("vault_file_vault_id_path_idx").on(table.vaultId, table.path)],
);

/**
 * Principal being granted access: either a human user (by id) or an AI
 * agent identified by a verifier-only passkey-bound DID (see @kya-os/id).
 * Exactly one of userId / agentDid is set.
 */
export const aclEntry = pgTable(
  "acl_entry",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => vaultFile.id, { onDelete: "cascade" }),
    principalType: text("principal_type", { enum: ["user", "agent"] }).notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    agentDid: text("agent_did"),
    permission: text("permission", { enum: ["read"] }).notNull().default("read"),
    grantedByUserId: text("granted_by_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("acl_entry_file_user_idx").on(table.fileId, table.userId),
    uniqueIndex("acl_entry_file_agent_idx").on(table.fileId, table.agentDid),
    index("acl_entry_file_id_idx").on(table.fileId),
  ],
);

/**
 * An AI agent identity, distinct from a human user account. Self-registers
 * via POST /api/agents/register (no human account required at registration
 * time — analogous to MCP's own unauthenticated dynamic client
 * registration): the agent generates its own keypair, derives its DID via
 * @kya-os/id, and submits the DID alongside the actual public key material
 * needed to verify future assertions. `registeredByUserId` is left null
 * unless a human later claims/labels it from the UI — it's provenance, not
 * an access-control gate (see src/lib/vault/actions.ts's grantAccessAction,
 * which grants by DID and doesn't check who registered it: sharing your own
 * file with a known agent DID is your own choice regardless of who first
 * registered that DID).
 *
 * Never stores a private key — only what's needed to verify a signature
 * against it, consistent with @kya-os/id's verifier-only design.
 */
export const agent = pgTable("agent", {
  did: text("did").primaryKey(),
  label: text("label").notNull().default("Unnamed agent"),
  // WebAuthn credential id the agent chose at registration (base64url, its
  // own generation — this isn't a browser-issued credential id since
  // there's no browser/authenticator hardware involved, just a stable
  // identifier the agent commits to and reuses on every assertion).
  credentialId: text("credential_id").notNull().unique(),
  // COSE_Key-encoded public key, base64-encoded for storage — the same
  // bytes @kya-os/id's deriveDidFromCosePublicKey used to produce `did`.
  publicKey: text("public_key").notNull(),
  // Signature counter for replay/clone detection, exactly as for human
  // passkeys — see @kya-os/id's verifyPasskeyAssertion. WebAuthn counters
  // are unsigned 32-bit (0 to 4,294,967,295), but Postgres `integer` is
  // signed 32-bit (max ~2.147 billion) — half the legitimate counter range
  // would fail to persist. `bigint` comfortably covers it; `mode: "number"`
  // is safe since the full uint32 range is well under JS's 2^53 safe-integer
  // limit.
  counter: bigint("counter", { mode: "number" }).notNull().default(0),
  registeredByUserId: text("registered_by_user_id").references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fileId: uuid("file_id").references(() => vaultFile.id, { onDelete: "set null" }),
    actorType: text("actor_type", { enum: ["user", "agent"] }).notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    actorAgentDid: text("actor_agent_did"),
    action: text("action", { enum: ["read", "grant", "revoke", "upload", "delete"] }).notNull(),
    allowed: boolean("allowed").notNull(),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [index("audit_log_file_id_idx").on(table.fileId), index("audit_log_created_at_idx").on(table.createdAt)],
);
