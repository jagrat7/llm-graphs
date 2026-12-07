CREATE TABLE "blocks" (
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"blocked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blocks_kind_key_pk" PRIMARY KEY("kind","key")
);
--> statement-breakpoint
CREATE TABLE "discovery_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "discovery_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"searches" integer NOT NULL,
	"candidates" integer NOT NULL,
	"screened" integer NOT NULL,
	"accepted" integer NOT NULL,
	"errors" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "graph_pins" (
	"tab" text PRIMARY KEY NOT NULL,
	"models" text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"job" text NOT NULL,
	"slot" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_runs_job_slot_pk" PRIMARY KEY("job","slot")
);
--> statement-breakpoint
CREATE TABLE "posts" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"url" text NOT NULL,
	"author_key" text NOT NULL,
	"author_handle" text,
	"model" text NOT NULL,
	"model_name" text NOT NULL,
	"category" text NOT NULL,
	"alt" text NOT NULL,
	"p_output" real NOT NULL,
	"score" integer NOT NULL,
	"posted_at" timestamp with time zone,
	"found_at" timestamp with time zone NOT NULL,
	"content" jsonb,
	"loaded_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"failures" smallint DEFAULT 0 NOT NULL,
	"gone_signals" smallint DEFAULT 0 NOT NULL,
	"gone_at" timestamp with time zone,
	"last_error" text,
	CONSTRAINT "posts_url_unique" UNIQUE("url")
);
--> statement-breakpoint
CREATE TABLE "revisions" (
	"record" text PRIMARY KEY NOT NULL,
	"revision" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seen_posts" (
	"id" text PRIMARY KEY NOT NULL,
	"filters" smallint NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
