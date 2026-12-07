ALTER TABLE "facebook_pages" ADD COLUMN IF NOT EXISTS "messenger_backfill_cursor" text;
--> statement-breakpoint
ALTER TABLE "facebook_pages" ADD COLUMN IF NOT EXISTS "messenger_backfilled_at" timestamp with time zone;
