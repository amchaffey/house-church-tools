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
-- Existing house churches get a page address from their name, as the app's slugify() makes it (lower-kebab, accents dropped), oldest
-- first. A name with no usable letters gets 'house-church'. An address that is taken, an app path or a module id gets -2, -3 ...
DO $$
DECLARE
  r record;
  base text;
  cand text;
  n int;
  reserved text[] := ARRAY['a', 'account', 'admin', 'api', 'assets', 'developer', 'forgot-password', 'h', 'health', 'identity',
    'internal', 'invite', 'meetings', 'not-available', 'notify', 'people', 'reset-password', 'sign-in',
    'agenda', 'calendar', 'pipeline', 'square', 'songbook', 'ministry-map', 'meals', 'scheduling', 'prayer'];
BEGIN
  FOR r IN SELECT id, name FROM "core"."community" ORDER BY created_at, id LOOP
    base := trim(both '-' FROM regexp_replace(
      lower(regexp_replace(regexp_replace(normalize(r.name, NFKD), '[\u0300-\u036f]', '', 'g'), '[''\u2019]', '', 'g')),
      '[^a-z0-9]+', '-', 'g'));
    base := rtrim(left(base, 60), '-');
    IF length(base) < 3 THEN base := 'house-church'; END IF;
    n := 1;
    LOOP
      cand := CASE WHEN n = 1 THEN base ELSE rtrim(left(base, 57), '-') || '-' || n END;
      EXIT WHEN NOT cand = ANY (reserved) AND NOT EXISTS (SELECT 1 FROM "core"."community" WHERE "page_slug" = cand);
      n := n + 1;
    END LOOP;
    UPDATE "core"."community" SET "page_slug" = cand WHERE id = r.id;
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "core"."community" ALTER COLUMN "page_slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."community" ADD COLUMN "page_verse" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."community" ADD COLUMN "page_visibility" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."page_item" ADD CONSTRAINT "page_item_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."page_item" ADD CONSTRAINT "page_item_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_item_community_idx" ON "core"."page_item" USING btree ("community_id");--> statement-breakpoint
ALTER TABLE "core"."community" ADD CONSTRAINT "community_page_slug_unique" UNIQUE("page_slug");--> statement-breakpoint
CREATE POLICY "page_item_community" ON "core"."page_item" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);