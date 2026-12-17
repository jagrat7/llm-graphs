CREATE TABLE "unlisted_models" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"vendor" text,
	"makes" text,
	"release_date" text,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
