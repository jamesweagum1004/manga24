ALTER TABLE "tags" ADD COLUMN IF NOT EXISTS "name_fr" varchar(120);--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN IF NOT EXISTS "name_de" varchar(120);--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN IF NOT EXISTS "name_pt" varchar(120);--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN IF NOT EXISTS "translations_generated_at" timestamp with time zone;