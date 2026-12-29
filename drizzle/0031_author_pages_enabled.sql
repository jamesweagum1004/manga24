ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "author_pages_enabled" boolean DEFAULT false NOT NULL;
