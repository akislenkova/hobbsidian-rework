-- Vault department metadata for Hermes Enterprise RAG alignment.
-- Nullable: existing vaults stay unassigned. Allowlist enforced in app code.
ALTER TABLE "vault" ADD COLUMN IF NOT EXISTS "department" text;
