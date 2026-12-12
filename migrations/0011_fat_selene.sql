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
--> statement-breakpoint
-- every D-Group is now Guys (male) or Ladies (female); fix any other saved value from its leader, else its members, else Guys
UPDATE "ministry_map"."dgroup" SET "split_value" = lower(trim("split_value"));--> statement-breakpoint
UPDATE "ministry_map"."dgroup" SET "split_value" = 'male' WHERE "split_value" IN ('guys', 'guy', 'men', 'man', 'm');--> statement-breakpoint
UPDATE "ministry_map"."dgroup" SET "split_value" = 'female' WHERE "split_value" IN ('ladies', 'lady', 'women', 'woman', 'f');--> statement-breakpoint
UPDATE "ministry_map"."dgroup" AS g SET "split_value" = coalesce(
  (SELECT lower(p."gender") FROM "core"."person" AS p WHERE p."id" = g."leader_person_id" AND lower(p."gender") IN ('male', 'female')),
  (SELECT lower(p."gender") FROM "ministry_map"."placement" AS pl JOIN "core"."person" AS p ON p."id" = pl."person_id"
     WHERE pl."dgroup_id" = g."id" AND lower(p."gender") IN ('male', 'female')
     GROUP BY lower(p."gender") ORDER BY count(*) DESC LIMIT 1),
  'male')
WHERE g."split_value" NOT IN ('male', 'female');
