ALTER TABLE "songbook"."song_set" ADD COLUMN "published" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "songbook"."song_set" SET "published" = "pinned";--> statement-breakpoint
DROP INDEX "songbook"."song_set_one_pinned";--> statement-breakpoint
ALTER TABLE "songbook"."song_set" DROP COLUMN "pinned";
