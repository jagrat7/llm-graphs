ALTER TABLE "discovery_runs" ADD COLUMN IF NOT EXISTS "trending" jsonb;--> statement-breakpoint
ALTER TABLE "seen_posts" ADD COLUMN IF NOT EXISTS "ruling" text;--> statement-breakpoint
ALTER TABLE "seen_posts" ADD COLUMN IF NOT EXISTS "evidence" jsonb;
