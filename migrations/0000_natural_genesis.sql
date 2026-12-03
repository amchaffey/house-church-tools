CREATE SCHEMA "core";
--> statement-breakpoint
CREATE TABLE "core"."account" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "core"."user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"person_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email"),
	CONSTRAINT "user_person_id_unique" UNIQUE("person_id")
);
--> statement-breakpoint
CREATE TABLE "core"."verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."church" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"ccli_license_no" text,
	"usage_line" text DEFAULT 'For use within {church name} only.' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."community" (
	"id" uuid PRIMARY KEY NOT NULL,
	"church_id" uuid NOT NULL,
	"name" text NOT NULL,
	"timezone" text DEFAULT 'America/Chicago' NOT NULL,
	"meeting_weekday" integer DEFAULT 5 NOT NULL,
	"start_time" text DEFAULT '18:30' NOT NULL,
	"end_time" text DEFAULT '21:30' NOT NULL,
	"every_n_weeks" integer DEFAULT 1 NOT NULL,
	"pattern_start" date,
	"pattern_end" date,
	"glass_seed" integer DEFAULT 1 NOT NULL,
	"glass_enabled" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."community_module" (
	"community_id" uuid NOT NULL,
	"module_key" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "community_module_community_id_module_key_pk" PRIMARY KEY("community_id","module_key")
);
--> statement-breakpoint
CREATE TABLE "core"."event_delivery" (
	"event_id" uuid NOT NULL,
	"module_key" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_delivery_event_id_module_key_pk" PRIMARY KEY("event_id","module_key")
);
--> statement-breakpoint
CREATE TABLE "core"."event_outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"community_id" uuid NOT NULL,
	"actor" jsonb,
	"payload" jsonb,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dispatched_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "core"."field_def" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"show_in_directory" boolean DEFAULT false NOT NULL,
	"visible_to" text DEFAULT 'everyone' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "field_def_key_uq" UNIQUE("community_id","key")
);
--> statement-breakpoint
CREATE TABLE "core"."grant" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid,
	"person_id" uuid,
	"group_id" uuid,
	"permission" text NOT NULL,
	"scope" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grant_target" CHECK (("core"."grant"."person_id" is null) <> ("core"."grant"."group_id" is null))
);
--> statement-breakpoint
CREATE TABLE "core"."group" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'custom' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_name_uq" UNIQUE("community_id","name")
);
--> statement-breakpoint
CREATE TABLE "core"."group_member" (
	"group_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	CONSTRAINT "group_member_group_id_person_id_pk" PRIMARY KEY("group_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "core"."household" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."household_member" (
	"household_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"role" text DEFAULT 'adult' NOT NULL,
	CONSTRAINT "household_member_household_id_person_id_pk" PRIMARY KEY("household_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "core"."invite" (
	"id" uuid PRIMARY KEY NOT NULL,
	"person_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "invite_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "core"."list_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"list" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	CONSTRAINT "list_item_uq" UNIQUE("community_id","list","key")
);
--> statement-breakpoint
CREATE TABLE "core"."meeting" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"kind" text DEFAULT 'regular' NOT NULL,
	"title" text,
	"location" text,
	"note" text,
	"pattern_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_start_uq" UNIQUE("community_id","starts_at"),
	CONSTRAINT "meeting_pattern_date_uq" UNIQUE("community_id","pattern_date")
);
--> statement-breakpoint
CREATE TABLE "core"."module_release" (
	"module" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'develop' NOT NULL,
	"changed_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."module_seeded" (
	"community_id" uuid NOT NULL,
	"module_key" text NOT NULL,
	CONSTRAINT "module_seeded_community_id_module_key_pk" PRIMARY KEY("community_id","module_key")
);
--> statement-breakpoint
CREATE TABLE "core"."note" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"visibility" text DEFAULT 'private' NOT NULL,
	"source" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"module_key" text NOT NULL,
	"community_id" uuid,
	"status" text NOT NULL,
	"to_address" text,
	"subject" text,
	"body" text,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."person" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text,
	"phone" text,
	"address" text,
	"birthday" date,
	"gender" text,
	"status" text DEFAULT 'member' NOT NULL,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."setting" (
	"module" text NOT NULL,
	"community_id" uuid NOT NULL,
	"value" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "setting_module_community_id_pk" PRIMARY KEY("module","community_id")
);
--> statement-breakpoint
ALTER TABLE "core"."account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "core"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."user" ADD CONSTRAINT "user_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."community" ADD CONSTRAINT "community_church_id_church_id_fk" FOREIGN KEY ("church_id") REFERENCES "core"."church"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."community_module" ADD CONSTRAINT "community_module_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."event_delivery" ADD CONSTRAINT "event_delivery_event_id_event_outbox_id_fk" FOREIGN KEY ("event_id") REFERENCES "core"."event_outbox"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."field_def" ADD CONSTRAINT "field_def_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."grant" ADD CONSTRAINT "grant_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."grant" ADD CONSTRAINT "grant_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."grant" ADD CONSTRAINT "grant_group_id_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "core"."group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."group" ADD CONSTRAINT "group_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."group_member" ADD CONSTRAINT "group_member_group_id_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "core"."group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."group_member" ADD CONSTRAINT "group_member_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."household" ADD CONSTRAINT "household_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."household_member" ADD CONSTRAINT "household_member_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "core"."household"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."household_member" ADD CONSTRAINT "household_member_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."invite" ADD CONSTRAINT "invite_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."list_item" ADD CONSTRAINT "list_item_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."meeting" ADD CONSTRAINT "meeting_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."module_release" ADD CONSTRAINT "module_release_changed_by_person_id_fk" FOREIGN KEY ("changed_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."module_seeded" ADD CONSTRAINT "module_seeded_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."note" ADD CONSTRAINT "note_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."note" ADD CONSTRAINT "note_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."note" ADD CONSTRAINT "note_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."person" ADD CONSTRAINT "person_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."setting" ADD CONSTRAINT "setting_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_delivery_status_idx" ON "core"."event_delivery" USING btree ("status");--> statement-breakpoint
CREATE INDEX "grant_person_idx" ON "core"."grant" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "grant_group_idx" ON "core"."grant" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "meeting_start_idx" ON "core"."meeting" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "note_person_idx" ON "core"."note" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "outbox_created_idx" ON "core"."outbox" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "person_email_lower_uq" ON "core"."person" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "person_community_idx" ON "core"."person" USING btree ("community_id");--> statement-breakpoint
CREATE INDEX "person_custom_gin" ON "core"."person" USING gin ("custom");