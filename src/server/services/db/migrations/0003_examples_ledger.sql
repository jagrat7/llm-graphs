ALTER TABLE "discovery_runs" ADD COLUMN "trending" jsonb;--> statement-breakpoint
ALTER TABLE "seen_posts" ADD COLUMN "rules" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "seen_posts" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "seen_posts" ADD COLUMN "ruling" text;--> statement-breakpoint
ALTER TABLE "seen_posts" ADD COLUMN "evidence" jsonb;