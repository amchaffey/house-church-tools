-- Ministry Map: no more sessions. The map is always live.
-- Keep only each house church's current session's connections (the open one, else the latest started), delete the rest.
DELETE FROM "ministry_map"."connection" AS c
WHERE c."session_id" IS DISTINCT FROM (
  SELECT s."id" FROM "ministry_map"."session" AS s
  WHERE s."community_id" = c."community_id"
  ORDER BY (s."status" = 'open') DESC, s."started_at" DESC, s."id" DESC
  LIMIT 1
);--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" DROP CONSTRAINT "mm_connection_pair_uq";--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" DROP CONSTRAINT "connection_session_id_session_id_fk";--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" DROP COLUMN "session_id";--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" ADD CONSTRAINT "mm_connection_pair_uq" UNIQUE("community_id","a_id","b_id");--> statement-breakpoint
DELETE FROM "ministry_map"."import_map" WHERE "kind" IN ('sessions', 'legacy');--> statement-breakpoint
DROP POLICY "session_community" ON "ministry_map"."session" CASCADE;--> statement-breakpoint
DROP TABLE "ministry_map"."session" CASCADE;
