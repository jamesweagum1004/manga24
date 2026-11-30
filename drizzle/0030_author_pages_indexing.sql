ALTER TABLE "site_settings" ADD COLUMN IF NOT EXISTS "author_pages_indexable" boolean DEFAULT false NOT NULL;
