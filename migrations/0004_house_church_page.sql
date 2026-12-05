CREATE TABLE "core"."page_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"module" text NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"ref" jsonb,
	"title" text NOT NULL,
	"subtitle" text,
	"url" text,
	"section" text NOT NULL,
	"meeting_id" uuid,
	"until" timestamp with time zone,
	"sort" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_item_key_uq" UNIQUE("community_id","module","key")
);
--> statement-breakpoint
ALTER TABLE "core"."page_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "core"."community" ADD COLUMN "page_slug" text;--> statement-breakpoint
-- Existing house churches get a page address from their name: lower-kebab, de-duplicated with -2, -3 (oldest keeps the plain one).
UPDATE "core"."community" AS c SET "page_slug" = CASE WHEN s.n = 1 THEN s.base ELSE left(s.base, 57) || '-' || s.n END
FROM (
  SELECT id, base, row_number() OVER (PARTITION BY base ORDER BY created_at, id) AS n FROM (
    SELECT id, created_at,
      CASE WHEN length(b) < 3 OR b IN ('admin', 'api', 'a', 'h') THEN 'house-church' ELSE left(b, 60) END AS base
    FROM (
      SELECT id, created_at,
        trim(both '-' FROM regexp_replace(lower(regexp_replace("name", '[''\u2019]', '', 'g')), '[^a-z0-9]+', '-', 'g')) AS b
      FROM "core"."community"
    ) AS t
  ) AS u
) AS s WHERE c.id = s.id;--> statement-breakpoint
ALTER TABLE "core"."community" ALTER COLUMN "page_slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."community" ADD COLUMN "page_verse" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."community" ADD COLUMN "page_visibility" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."page_item" ADD CONSTRAINT "page_item_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."page_item" ADD CONSTRAINT "page_item_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_item_community_idx" ON "core"."page_item" USING btree ("community_id");--> statement-breakpoint
ALTER TABLE "core"."community" ADD CONSTRAINT "community_page_slug_unique" UNIQUE("page_slug");--> statement-breakpoint
CREATE POLICY "page_item_community" ON "core"."page_item" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);