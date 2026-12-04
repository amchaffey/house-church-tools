ALTER TABLE "core"."church" ADD COLUMN "timezone" text DEFAULT 'America/Chicago' NOT NULL;--> statement-breakpoint
-- Time zone moves from each house church to the whole church: keep the oldest house church's zone.
UPDATE "core"."church" SET "timezone" = c."timezone" FROM (SELECT "timezone" FROM "core"."community" ORDER BY "created_at" LIMIT 1) AS c;--> statement-breakpoint
ALTER TABLE "core"."community" DROP COLUMN "timezone";
