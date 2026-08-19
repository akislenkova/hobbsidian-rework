/**
 * Vault department labels — routing/analytics metadata that mirrors Hermes
 * Enterprise RAG filing (`hermes:dept:*` principals in mounts.yaml).
 *
 * Department is NOT an authorization boundary in Hobbsidian. Access remains
 * deny-by-default per-file ACL (human user id or agent DID). Use department
 * to group vaults for humans and to hint which Hermes RAG corpus / agent
 * DIDs should receive grants when bridging into Enterprise RAG.
 */

export const VAULT_DEPARTMENTS = [
  "engineering",
  "operations",
  "sales",
  "legal",
] as const;

export type VaultDepartment = (typeof VAULT_DEPARTMENTS)[number];

export function isVaultDepartment(value: string): value is VaultDepartment {
  return (VAULT_DEPARTMENTS as readonly string[]).includes(value);
}

/** Hermes filing ACL principal for a department (metadata bridge, not Hobbsidian ACL). */
export function hermesDeptPrincipal(department: VaultDepartment): `hermes:dept:${VaultDepartment}` {
  return `hermes:dept:${department}`;
}

export function departmentLabel(department: VaultDepartment | null | undefined): string {
  if (!department) return "Unassigned";
  return department.charAt(0).toUpperCase() + department.slice(1);
}
