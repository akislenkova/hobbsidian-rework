-- Bring `agent` in line with src/db/schema.ts after DID self-registration
-- (credential_id, public_key, counter) and nullable registered_by_user_id.
-- Hand-authored: drizzle-kit generate was not available in the authoring
-- environment; re-run `npm run db:generate` later to refresh the snapshot if needed.
ALTER TABLE "agent" ADD COLUMN "credential_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "public_key" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "counter" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Pre-DID-auth rows cannot verify assertions — drop them before NOT NULL.
DELETE FROM "agent" WHERE "credential_id" IS NULL OR "public_key" IS NULL;--> statement-breakpoint
ALTER TABLE "agent" ALTER COLUMN "credential_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ALTER COLUMN "public_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_credential_id_unique" UNIQUE("credential_id");--> statement-breakpoint
ALTER TABLE "agent" ALTER COLUMN "registered_by_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ALTER COLUMN "label" SET DEFAULT 'Unnamed agent';
