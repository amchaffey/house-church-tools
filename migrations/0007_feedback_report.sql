CREATE TABLE "core"."feedback_report" (
	"id" serial PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"screenshot" "bytea",
	"screenshot_key" text,
	"status" text DEFAULT 'saved' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"issue_number" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "feedback_report_screenshot_key_unique" UNIQUE("screenshot_key")
);
--> statement-breakpoint
ALTER TABLE "core"."feedback_report" ADD CONSTRAINT "feedback_report_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."feedback_report" ADD CONSTRAINT "feedback_report_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_report_person_idx" ON "core"."feedback_report" USING btree ("person_id","created_at");--> statement-breakpoint
CREATE INDEX "feedback_report_status_idx" ON "core"."feedback_report" USING btree ("status");