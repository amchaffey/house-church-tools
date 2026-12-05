CREATE TABLE "meals"."guest_rsvp" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"name" text NOT NULL,
	"adults" integer DEFAULT 1 NOT NULL,
	"kids_3_up" integer DEFAULT 0 NOT NULL,
	"kids_under_3" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_rsvp_meeting_name_uq" UNIQUE("meeting_id","name")
);
--> statement-breakpoint
ALTER TABLE "meals"."guest_rsvp" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meals"."item" ADD COLUMN "guest_name" text;--> statement-breakpoint
ALTER TABLE "meals"."guest_rsvp" ADD CONSTRAINT "guest_rsvp_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."guest_rsvp" ADD CONSTRAINT "guest_rsvp_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "guest_rsvp_community" ON "meals"."guest_rsvp" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);