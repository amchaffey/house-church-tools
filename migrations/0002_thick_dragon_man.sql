CREATE SCHEMA "agenda";
--> statement-breakpoint
CREATE SCHEMA "calendar";
--> statement-breakpoint
CREATE SCHEMA "meals";
--> statement-breakpoint
CREATE SCHEMA "ministry_map";
--> statement-breakpoint
CREATE SCHEMA "pipeline";
--> statement-breakpoint
CREATE SCHEMA "prayer";
--> statement-breakpoint
CREATE SCHEMA "scheduling";
--> statement-breakpoint
CREATE SCHEMA "songbook";
--> statement-breakpoint
CREATE SCHEMA "square";
--> statement-breakpoint
CREATE TABLE "agenda"."cant_make" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agenda_cant_make_uq" UNIQUE("meeting_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "agenda"."cant_make" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."email_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"template" text NOT NULL,
	"recipient_id" uuid NOT NULL,
	"subject_id" text NOT NULL,
	"day" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agenda_email_log_uq" UNIQUE("template","recipient_id","subject_id","day")
);
--> statement-breakpoint
ALTER TABLE "agenda"."email_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."invite" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"group_id" uuid,
	"person_id" uuid
);
--> statement-breakpoint
ALTER TABLE "agenda"."invite" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"due_on" date,
	"revisit_on" date,
	"receiver_text" text,
	"status" text DEFAULT 'open' NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"meeting_id" uuid,
	"topic_id" uuid,
	"note_id" uuid,
	"leaders_only" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda"."item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."item_person" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"person_id" uuid,
	"group_id" uuid,
	"role" text DEFAULT 'owner' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda"."item_person" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."item_update" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status_to" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda"."item_update" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."meeting" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"place" text DEFAULT '' NOT NULL,
	"picks_due_on" date NOT NULL,
	"finalize_due_on" date NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"note_taker_id" uuid,
	"house_church_meeting_ref" uuid,
	"previous_id" uuid,
	"step_times" jsonb DEFAULT '{"current":null,"steps":{}}'::jsonb NOT NULL,
	"published_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda"."meeting" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."note" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"step" text NOT NULL,
	"topic_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"body" text NOT NULL,
	"author_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda"."note" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."pick" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	CONSTRAINT "agenda_pick_rank_uq" UNIQUE("meeting_id","person_id","rank"),
	CONSTRAINT "agenda_pick_topic_uq" UNIQUE("meeting_id","person_id","topic_id")
);
--> statement-breakpoint
ALTER TABLE "agenda"."pick" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."topic" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"kind" text DEFAULT 'topic' NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"leaders_only" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'inbox' NOT NULL,
	"agenda_order" integer,
	"minutes" integer,
	"merged_into_id" uuid,
	"carried_from_id" uuid,
	"carried_to_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda"."topic" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."topic_comment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agenda"."topic_comment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "agenda"."topic_support" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	CONSTRAINT "agenda_topic_support_uq" UNIQUE("topic_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "agenda"."topic_support" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "calendar"."event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"key" text NOT NULL,
	"meeting_id" uuid,
	"google_event_id" text NOT NULL,
	"calendar_id" text NOT NULL,
	"content_hash" text NOT NULL,
	"visible_hash" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_event_key_uq" UNIQUE("community_id","key","calendar_id")
);
--> statement-breakpoint
ALTER TABLE "calendar"."event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "calendar"."google_account" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"email" text NOT NULL,
	"refresh_token" text NOT NULL,
	"connected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_account_community_uq" UNIQUE("community_id")
);
--> statement-breakpoint
ALTER TABLE "calendar"."google_account" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "calendar"."sync_run" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendar"."sync_run" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meals"."dietary" (
	"person_id" uuid NOT NULL,
	"community_id" uuid NOT NULL,
	"allergies" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text,
	CONSTRAINT "dietary_community_id_person_id_pk" PRIMARY KEY("community_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "meals"."dietary" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meals"."email_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"person_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_log_uq" UNIQUE("meeting_id","kind","person_id")
);
--> statement-breakpoint
ALTER TABLE "meals"."email_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meals"."item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"label" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"standing_key" text,
	"added_by" uuid,
	"claimed_by" uuid,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meals"."item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meals"."plan" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"theme_id" uuid,
	"chosen_by" uuid,
	CONSTRAINT "plan_meeting_uq" UNIQUE("meeting_id")
);
--> statement-breakpoint
ALTER TABLE "meals"."plan" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meals"."rsvp" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"household_id" uuid NOT NULL,
	"answer" text NOT NULL,
	"adults" integer DEFAULT 0 NOT NULL,
	"kids_3_up" integer DEFAULT 0 NOT NULL,
	"kids_under_3" integer DEFAULT 0 NOT NULL,
	"guests" integer DEFAULT 0 NOT NULL,
	"answered_by" uuid,
	"answered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rsvp_meeting_household_uq" UNIQUE("meeting_id","household_id")
);
--> statement-breakpoint
ALTER TABLE "meals"."rsvp" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meals"."theme" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "meals"."theme" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "meals"."theme_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"theme_id" uuid NOT NULL,
	"label" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meals"."theme_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ministry_map"."connection" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"a_id" uuid NOT NULL,
	"b_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mm_connection_pair_uq" UNIQUE("session_id","a_id","b_id"),
	CONSTRAINT "mm_connection_order" CHECK (a_id < b_id)
);
--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ministry_map"."dgroup" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"name" text NOT NULL,
	"split_value" text DEFAULT '' NOT NULL,
	"leader_person_id" uuid,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ministry_map"."dgroup" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ministry_map"."discipleship" (
	"community_id" uuid NOT NULL,
	"maker_id" uuid NOT NULL,
	"disciple_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discipleship_community_id_maker_id_disciple_id_pk" PRIMARY KEY("community_id","maker_id","disciple_id"),
	CONSTRAINT "mm_disciple_distinct" CHECK (maker_id <> disciple_id)
);
--> statement-breakpoint
ALTER TABLE "ministry_map"."discipleship" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ministry_map"."import_map" (
	"community_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"old_id" text NOT NULL,
	"new_id" text NOT NULL,
	CONSTRAINT "import_map_community_id_kind_old_id_pk" PRIMARY KEY("community_id","kind","old_id")
);
--> statement-breakpoint
ALTER TABLE "ministry_map"."import_map" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ministry_map"."placement" (
	"person_id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"tier_id" uuid NOT NULL,
	"dgroup_id" uuid,
	"sort" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ministry_map"."placement" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ministry_map"."session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"name" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"status" text DEFAULT 'open' NOT NULL,
	"started_by" uuid
);
--> statement-breakpoint
ALTER TABLE "ministry_map"."session" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ministry_map"."tier" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"holds_groups" boolean DEFAULT false NOT NULL,
	"overlooked" boolean DEFAULT true NOT NULL,
	CONSTRAINT "mm_tier_name_uq" UNIQUE("community_id","name")
);
--> statement-breakpoint
ALTER TABLE "ministry_map"."tier" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline"."column" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'growth' NOT NULL,
	"offers_square" boolean DEFAULT false NOT NULL,
	"position" text NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "pipeline"."column" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline"."discipleship" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"maker_id" uuid NOT NULL,
	"disciple_id" uuid NOT NULL,
	"added_by_hand" boolean DEFAULT false NOT NULL,
	"hidden_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discipleship_pair_uq" UNIQUE("maker_id","disciple_id")
);
--> statement-breakpoint
ALTER TABLE "pipeline"."discipleship" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline"."focus" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"discipleship_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "pipeline"."focus" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline"."focus_note" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"focus_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"body" text NOT NULL,
	"milestone" boolean DEFAULT false NOT NULL,
	"source_event" text,
	CONSTRAINT "focus_note_event_uq" UNIQUE("source_event")
);
--> statement-breakpoint
ALTER TABLE "pipeline"."focus_note" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline"."level" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" text NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "pipeline"."level" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline"."option" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"level_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"label" text NOT NULL,
	"help" text,
	"position" text NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "pipeline"."option" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline"."pipeline" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "pipeline_community_uq" UNIQUE("community_id")
);
--> statement-breakpoint
ALTER TABLE "pipeline"."pipeline" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "pipeline"."role_state" (
	"community_id" uuid NOT NULL,
	"discipleship_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_state_discipleship_id_option_id_pk" PRIMARY KEY("discipleship_id","option_id")
);
--> statement-breakpoint
ALTER TABLE "pipeline"."role_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prayer"."list_entry" (
	"community_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_emailed_at" timestamp with time zone,
	CONSTRAINT "list_entry_owner_id_person_id_pk" PRIMARY KEY("owner_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "prayer"."list_entry" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prayer"."reminder" (
	"community_id" uuid NOT NULL,
	"owner_id" uuid PRIMARY KEY NOT NULL,
	"weekdays" smallint NOT NULL,
	"send_time" time NOT NULL,
	"per_email" smallint,
	"paused" boolean DEFAULT false NOT NULL,
	"next_send_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "prayer"."reminder" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prayer"."request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"source" jsonb,
	"asked_on" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_on" date,
	"answer_note" text,
	"answered_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "prayer"."request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling"."assignment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"schedule_type_id" uuid NOT NULL,
	"slot" integer DEFAULT 1 NOT NULL,
	"person_id" uuid,
	"household_id" uuid,
	"note" text,
	"locked" boolean DEFAULT false NOT NULL,
	"state" text NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignment_slot_uq" UNIQUE("meeting_id","schedule_type_id","slot","state")
);
--> statement-breakpoint
ALTER TABLE "scheduling"."assignment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling"."availability_reply" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "availability_reply_uq" UNIQUE("request_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "scheduling"."availability_reply" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling"."availability_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"schedule_type_id" uuid NOT NULL,
	"from_meeting" uuid NOT NULL,
	"to_meeting" uuid NOT NULL,
	"from_date" timestamp with time zone NOT NULL,
	"to_date" timestamp with time zone NOT NULL,
	"reply_by" timestamp with time zone,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scheduling"."availability_request" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling"."child_care" (
	"person_id" uuid NOT NULL,
	"community_id" uuid NOT NULL,
	CONSTRAINT "child_care_community_id_person_id_pk" PRIMARY KEY("community_id","person_id")
);
--> statement-breakpoint
ALTER TABLE "scheduling"."child_care" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling"."meeting_need" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"schedule_type_id" uuid NOT NULL,
	"needed" boolean NOT NULL,
	CONSTRAINT "meeting_need_uq" UNIQUE("meeting_id","schedule_type_id")
);
--> statement-breakpoint
ALTER TABLE "scheduling"."meeting_need" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling"."roster_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"schedule_type_id" uuid NOT NULL,
	"person_id" uuid,
	"household_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roster_one_id" CHECK (("scheduling"."roster_entry"."person_id" is null) <> ("scheduling"."roster_entry"."household_id" is null))
);
--> statement-breakpoint
ALTER TABLE "scheduling"."roster_entry" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling"."schedule_type" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"assignee_kind" text NOT NULL,
	"slots" integer DEFAULT 1 NOT NULL,
	"constraints" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skip_kinds" text[] DEFAULT '{}'::text[] NOT NULL,
	"sets_location" boolean DEFAULT false NOT NULL,
	"has_topic" boolean DEFAULT false NOT NULL,
	"hue" text DEFAULT 'slate' NOT NULL,
	"fragment_key" text NOT NULL,
	"fragment_label" text NOT NULL,
	"fragment_order" integer DEFAULT 50 NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "schedule_type_key_uq" UNIQUE("community_id","key")
);
--> statement-breakpoint
ALTER TABLE "scheduling"."schedule_type" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scheduling"."unavailable" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"meeting_id" uuid NOT NULL,
	"person_id" uuid,
	"household_id" uuid,
	"source" text DEFAULT 'app' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unavailable_one_id" CHECK (("scheduling"."unavailable"."person_id" is null) <> ("scheduling"."unavailable"."household_id" is null))
);
--> statement-breakpoint
ALTER TABLE "scheduling"."unavailable" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "songbook"."set_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"set_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"song_id" uuid NOT NULL,
	"key" text,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "songbook"."set_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "songbook"."song" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"title" text NOT NULL,
	"artist" text,
	"default_key" text,
	"tempo" integer,
	"time_sig" text,
	"ccli_song_no" text,
	"copyright" text,
	"body" text DEFAULT '' NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(artist, '')), 'B') || setweight(to_tsvector('simple', regexp_replace(coalesce(body, ''), '\[[^\]]*\]|\{[^}]*\}', ' ', 'g')), 'C')) STORED,
	"copied_from_id" uuid,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "songbook"."song" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "songbook"."song_set" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"title" text NOT NULL,
	"for_date" date,
	"meeting_id" uuid,
	"pinned" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "song_set_meeting_id_unique" UNIQUE("meeting_id")
);
--> statement-breakpoint
ALTER TABLE "songbook"."song_set" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "square"."stage_change" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"from_stage" integer,
	"to_stage" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"by" uuid NOT NULL,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "square"."stage_change" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "square"."track" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"disciple_id" uuid NOT NULL,
	"maker_id" uuid NOT NULL,
	"skill_ref" jsonb,
	"skill_text" text,
	"skill_label" text,
	"stage" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stage_since" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_stage_ck" CHECK (stage between 1 and 4),
	CONSTRAINT "track_skill_ck" CHECK ((skill_ref is null) <> (skill_text is null))
);
--> statement-breakpoint
ALTER TABLE "square"."track" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agenda"."cant_make" ADD CONSTRAINT "cant_make_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."cant_make" ADD CONSTRAINT "cant_make_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "agenda"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."cant_make" ADD CONSTRAINT "cant_make_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."email_log" ADD CONSTRAINT "email_log_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."email_log" ADD CONSTRAINT "email_log_recipient_id_person_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."invite" ADD CONSTRAINT "invite_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."invite" ADD CONSTRAINT "invite_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "agenda"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."item" ADD CONSTRAINT "item_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."item" ADD CONSTRAINT "item_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "agenda"."meeting"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."item_person" ADD CONSTRAINT "item_person_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."item_person" ADD CONSTRAINT "item_person_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "agenda"."item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."item_update" ADD CONSTRAINT "item_update_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."item_update" ADD CONSTRAINT "item_update_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "agenda"."item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."item_update" ADD CONSTRAINT "item_update_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."meeting" ADD CONSTRAINT "meeting_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."note" ADD CONSTRAINT "note_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."note" ADD CONSTRAINT "note_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "agenda"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."note" ADD CONSTRAINT "note_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."pick" ADD CONSTRAINT "pick_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."pick" ADD CONSTRAINT "pick_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "agenda"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."pick" ADD CONSTRAINT "pick_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."pick" ADD CONSTRAINT "pick_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "agenda"."topic"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic" ADD CONSTRAINT "topic_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic" ADD CONSTRAINT "topic_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "agenda"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic" ADD CONSTRAINT "topic_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic_comment" ADD CONSTRAINT "topic_comment_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic_comment" ADD CONSTRAINT "topic_comment_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "agenda"."topic"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic_comment" ADD CONSTRAINT "topic_comment_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic_support" ADD CONSTRAINT "topic_support_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic_support" ADD CONSTRAINT "topic_support_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "agenda"."topic"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agenda"."topic_support" ADD CONSTRAINT "topic_support_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar"."event" ADD CONSTRAINT "event_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar"."google_account" ADD CONSTRAINT "google_account_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar"."google_account" ADD CONSTRAINT "google_account_connected_by_person_id_fk" FOREIGN KEY ("connected_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar"."sync_run" ADD CONSTRAINT "sync_run_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."dietary" ADD CONSTRAINT "dietary_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."dietary" ADD CONSTRAINT "dietary_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."email_log" ADD CONSTRAINT "email_log_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."email_log" ADD CONSTRAINT "email_log_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."email_log" ADD CONSTRAINT "email_log_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."item" ADD CONSTRAINT "item_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."item" ADD CONSTRAINT "item_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."item" ADD CONSTRAINT "item_added_by_person_id_fk" FOREIGN KEY ("added_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."item" ADD CONSTRAINT "item_claimed_by_person_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."plan" ADD CONSTRAINT "plan_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."plan" ADD CONSTRAINT "plan_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."plan" ADD CONSTRAINT "plan_theme_id_theme_id_fk" FOREIGN KEY ("theme_id") REFERENCES "meals"."theme"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."plan" ADD CONSTRAINT "plan_chosen_by_person_id_fk" FOREIGN KEY ("chosen_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."rsvp" ADD CONSTRAINT "rsvp_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."rsvp" ADD CONSTRAINT "rsvp_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."rsvp" ADD CONSTRAINT "rsvp_answered_by_person_id_fk" FOREIGN KEY ("answered_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."theme" ADD CONSTRAINT "theme_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."theme_item" ADD CONSTRAINT "theme_item_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meals"."theme_item" ADD CONSTRAINT "theme_item_theme_id_theme_id_fk" FOREIGN KEY ("theme_id") REFERENCES "meals"."theme"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" ADD CONSTRAINT "connection_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" ADD CONSTRAINT "connection_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "ministry_map"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" ADD CONSTRAINT "connection_a_id_person_id_fk" FOREIGN KEY ("a_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" ADD CONSTRAINT "connection_b_id_person_id_fk" FOREIGN KEY ("b_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."connection" ADD CONSTRAINT "connection_created_by_person_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."dgroup" ADD CONSTRAINT "dgroup_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."dgroup" ADD CONSTRAINT "dgroup_leader_person_id_person_id_fk" FOREIGN KEY ("leader_person_id") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."discipleship" ADD CONSTRAINT "discipleship_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."discipleship" ADD CONSTRAINT "discipleship_maker_id_person_id_fk" FOREIGN KEY ("maker_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."discipleship" ADD CONSTRAINT "discipleship_disciple_id_person_id_fk" FOREIGN KEY ("disciple_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."discipleship" ADD CONSTRAINT "discipleship_created_by_person_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."import_map" ADD CONSTRAINT "import_map_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."placement" ADD CONSTRAINT "placement_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."placement" ADD CONSTRAINT "placement_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."placement" ADD CONSTRAINT "placement_tier_id_tier_id_fk" FOREIGN KEY ("tier_id") REFERENCES "ministry_map"."tier"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."placement" ADD CONSTRAINT "placement_dgroup_id_dgroup_id_fk" FOREIGN KEY ("dgroup_id") REFERENCES "ministry_map"."dgroup"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."session" ADD CONSTRAINT "session_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."session" ADD CONSTRAINT "session_started_by_person_id_fk" FOREIGN KEY ("started_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ministry_map"."tier" ADD CONSTRAINT "tier_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."column" ADD CONSTRAINT "column_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."column" ADD CONSTRAINT "column_pipeline_id_pipeline_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "pipeline"."pipeline"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."discipleship" ADD CONSTRAINT "discipleship_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."discipleship" ADD CONSTRAINT "discipleship_maker_id_person_id_fk" FOREIGN KEY ("maker_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."discipleship" ADD CONSTRAINT "discipleship_disciple_id_person_id_fk" FOREIGN KEY ("disciple_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."focus" ADD CONSTRAINT "focus_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."focus" ADD CONSTRAINT "focus_discipleship_id_discipleship_id_fk" FOREIGN KEY ("discipleship_id") REFERENCES "pipeline"."discipleship"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."focus" ADD CONSTRAINT "focus_option_id_option_id_fk" FOREIGN KEY ("option_id") REFERENCES "pipeline"."option"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."focus_note" ADD CONSTRAINT "focus_note_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."focus_note" ADD CONSTRAINT "focus_note_focus_id_focus_id_fk" FOREIGN KEY ("focus_id") REFERENCES "pipeline"."focus"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."level" ADD CONSTRAINT "level_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."level" ADD CONSTRAINT "level_pipeline_id_pipeline_id_fk" FOREIGN KEY ("pipeline_id") REFERENCES "pipeline"."pipeline"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."option" ADD CONSTRAINT "option_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."option" ADD CONSTRAINT "option_level_id_level_id_fk" FOREIGN KEY ("level_id") REFERENCES "pipeline"."level"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."option" ADD CONSTRAINT "option_column_id_column_id_fk" FOREIGN KEY ("column_id") REFERENCES "pipeline"."column"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."pipeline" ADD CONSTRAINT "pipeline_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."role_state" ADD CONSTRAINT "role_state_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."role_state" ADD CONSTRAINT "role_state_discipleship_id_discipleship_id_fk" FOREIGN KEY ("discipleship_id") REFERENCES "pipeline"."discipleship"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."role_state" ADD CONSTRAINT "role_state_option_id_option_id_fk" FOREIGN KEY ("option_id") REFERENCES "pipeline"."option"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."list_entry" ADD CONSTRAINT "list_entry_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."list_entry" ADD CONSTRAINT "list_entry_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."list_entry" ADD CONSTRAINT "list_entry_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."reminder" ADD CONSTRAINT "reminder_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."reminder" ADD CONSTRAINT "reminder_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."request" ADD CONSTRAINT "request_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."request" ADD CONSTRAINT "request_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."request" ADD CONSTRAINT "request_author_id_person_id_fk" FOREIGN KEY ("author_id") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prayer"."request" ADD CONSTRAINT "request_answered_by_person_id_fk" FOREIGN KEY ("answered_by") REFERENCES "core"."person"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."assignment" ADD CONSTRAINT "assignment_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."assignment" ADD CONSTRAINT "assignment_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."assignment" ADD CONSTRAINT "assignment_schedule_type_id_schedule_type_id_fk" FOREIGN KEY ("schedule_type_id") REFERENCES "scheduling"."schedule_type"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."availability_reply" ADD CONSTRAINT "availability_reply_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."availability_reply" ADD CONSTRAINT "availability_reply_request_id_availability_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "scheduling"."availability_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."availability_reply" ADD CONSTRAINT "availability_reply_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."availability_request" ADD CONSTRAINT "availability_request_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."availability_request" ADD CONSTRAINT "availability_request_schedule_type_id_schedule_type_id_fk" FOREIGN KEY ("schedule_type_id") REFERENCES "scheduling"."schedule_type"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."child_care" ADD CONSTRAINT "child_care_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."child_care" ADD CONSTRAINT "child_care_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."meeting_need" ADD CONSTRAINT "meeting_need_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."meeting_need" ADD CONSTRAINT "meeting_need_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."meeting_need" ADD CONSTRAINT "meeting_need_schedule_type_id_schedule_type_id_fk" FOREIGN KEY ("schedule_type_id") REFERENCES "scheduling"."schedule_type"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."roster_entry" ADD CONSTRAINT "roster_entry_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."roster_entry" ADD CONSTRAINT "roster_entry_schedule_type_id_schedule_type_id_fk" FOREIGN KEY ("schedule_type_id") REFERENCES "scheduling"."schedule_type"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."schedule_type" ADD CONSTRAINT "schedule_type_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."unavailable" ADD CONSTRAINT "unavailable_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."unavailable" ADD CONSTRAINT "unavailable_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "songbook"."set_item" ADD CONSTRAINT "set_item_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "songbook"."set_item" ADD CONSTRAINT "set_item_set_id_song_set_id_fk" FOREIGN KEY ("set_id") REFERENCES "songbook"."song_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "songbook"."set_item" ADD CONSTRAINT "set_item_song_id_song_id_fk" FOREIGN KEY ("song_id") REFERENCES "songbook"."song"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "songbook"."song" ADD CONSTRAINT "song_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "songbook"."song_set" ADD CONSTRAINT "song_set_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "songbook"."song_set" ADD CONSTRAINT "song_set_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "core"."meeting"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "square"."stage_change" ADD CONSTRAINT "stage_change_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "square"."stage_change" ADD CONSTRAINT "stage_change_track_id_track_id_fk" FOREIGN KEY ("track_id") REFERENCES "square"."track"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "square"."stage_change" ADD CONSTRAINT "stage_change_by_person_id_fk" FOREIGN KEY ("by") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "square"."track" ADD CONSTRAINT "track_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "core"."community"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "square"."track" ADD CONSTRAINT "track_disciple_id_person_id_fk" FOREIGN KEY ("disciple_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "square"."track" ADD CONSTRAINT "track_maker_id_person_id_fk" FOREIGN KEY ("maker_id") REFERENCES "core"."person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agenda_invite_meeting_idx" ON "agenda"."invite" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX "agenda_item_status_idx" ON "agenda"."item" USING btree ("community_id","status");--> statement-breakpoint
CREATE INDEX "agenda_item_person_item_idx" ON "agenda"."item_person" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "agenda_meeting_starts_idx" ON "agenda"."meeting" USING btree ("community_id","starts_at");--> statement-breakpoint
CREATE INDEX "agenda_note_meeting_idx" ON "agenda"."note" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX "agenda_topic_meeting_idx" ON "agenda"."topic" USING btree ("meeting_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mm_one_open_session" ON "ministry_map"."session" USING btree ("community_id") WHERE status = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "focus_active_uq" ON "pipeline"."focus" USING btree ("discipleship_id","option_id") WHERE removed_at is null;--> statement-breakpoint
CREATE INDEX "assignment_person_idx" ON "scheduling"."assignment" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roster_person_uq" ON "scheduling"."roster_entry" USING btree ("schedule_type_id","person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roster_household_uq" ON "scheduling"."roster_entry" USING btree ("schedule_type_id","household_id");--> statement-breakpoint
CREATE UNIQUE INDEX "unavailable_person_uq" ON "scheduling"."unavailable" USING btree ("meeting_id","person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "unavailable_household_uq" ON "scheduling"."unavailable" USING btree ("meeting_id","household_id");--> statement-breakpoint
CREATE INDEX "set_item_set_idx" ON "songbook"."set_item" USING btree ("set_id","position");--> statement-breakpoint
CREATE INDEX "set_item_song_idx" ON "songbook"."set_item" USING btree ("song_id");--> statement-breakpoint
CREATE INDEX "song_search_idx" ON "songbook"."song" USING gin ("search");--> statement-breakpoint
CREATE INDEX "song_community_idx" ON "songbook"."song" USING btree ("community_id","shared");--> statement-breakpoint
CREATE UNIQUE INDEX "song_set_one_pinned" ON "songbook"."song_set" USING btree ("community_id") WHERE pinned;--> statement-breakpoint
CREATE INDEX "track_maker_idx" ON "square"."track" USING btree ("maker_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "track_active_ref_uq" ON "square"."track" USING btree ("disciple_id","maker_id",(skill_ref ->> 'type'),(skill_ref ->> 'id')) WHERE status = 'active' and skill_ref is not null;--> statement-breakpoint
CREATE POLICY "cant_make_community" ON "agenda"."cant_make" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "email_log_community" ON "agenda"."email_log" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "invite_community" ON "agenda"."invite" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "item_community" ON "agenda"."item" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "item_person_community" ON "agenda"."item_person" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "item_update_community" ON "agenda"."item_update" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "meeting_community" ON "agenda"."meeting" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "note_community" ON "agenda"."note" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pick_community" ON "agenda"."pick" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "topic_community" ON "agenda"."topic" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "topic_comment_community" ON "agenda"."topic_comment" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "topic_support_community" ON "agenda"."topic_support" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "event_community" ON "calendar"."event" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "google_account_community" ON "calendar"."google_account" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "sync_run_community" ON "calendar"."sync_run" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "dietary_community" ON "meals"."dietary" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "email_log_community" ON "meals"."email_log" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "item_community" ON "meals"."item" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plan_community" ON "meals"."plan" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rsvp_community" ON "meals"."rsvp" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "theme_community" ON "meals"."theme" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "theme_item_community" ON "meals"."theme_item" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "connection_community" ON "ministry_map"."connection" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "dgroup_community" ON "ministry_map"."dgroup" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "discipleship_community" ON "ministry_map"."discipleship" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "import_map_community" ON "ministry_map"."import_map" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "placement_community" ON "ministry_map"."placement" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "session_community" ON "ministry_map"."session" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tier_community" ON "ministry_map"."tier" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "column_community" ON "pipeline"."column" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "discipleship_community" ON "pipeline"."discipleship" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "focus_community" ON "pipeline"."focus" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "focus_note_community" ON "pipeline"."focus_note" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "level_community" ON "pipeline"."level" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "option_community" ON "pipeline"."option" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "pipeline_community" ON "pipeline"."pipeline" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "role_state_community" ON "pipeline"."role_state" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "list_entry_community" ON "prayer"."list_entry" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "reminder_community" ON "prayer"."reminder" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "request_community" ON "prayer"."request" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "assignment_community" ON "scheduling"."assignment" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "availability_reply_community" ON "scheduling"."availability_reply" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "availability_request_community" ON "scheduling"."availability_request" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "child_care_community" ON "scheduling"."child_care" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "meeting_need_community" ON "scheduling"."meeting_need" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "roster_entry_community" ON "scheduling"."roster_entry" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "schedule_type_community" ON "scheduling"."schedule_type" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "unavailable_community" ON "scheduling"."unavailable" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "set_item_community" ON "songbook"."set_item" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "song_community" ON "songbook"."song" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "song_cross_read_shared" ON "songbook"."song" AS PERMISSIVE FOR SELECT TO public USING (current_setting('app.cross_community', true) = 'on' and shared);--> statement-breakpoint
CREATE POLICY "song_cross_update_shared" ON "songbook"."song" AS PERMISSIVE FOR UPDATE TO public USING (current_setting('app.cross_update', true) = 'on' and shared) WITH CHECK (current_setting('app.cross_update', true) = 'on' and shared);--> statement-breakpoint
CREATE POLICY "song_church_admin_update_shared" ON "songbook"."song" AS PERMISSIVE FOR UPDATE TO public USING (current_setting('app.church_admin', true) = 'on' and shared) WITH CHECK (current_setting('app.church_admin', true) = 'on');--> statement-breakpoint
CREATE POLICY "song_church_admin_read" ON "songbook"."song" AS PERMISSIVE FOR SELECT TO public USING (current_setting('app.church_admin', true) = 'on');--> statement-breakpoint
CREATE POLICY "song_church_admin_insert" ON "songbook"."song" AS PERMISSIVE FOR INSERT TO public WITH CHECK (current_setting('app.church_admin', true) = 'on');--> statement-breakpoint
CREATE POLICY "song_set_community" ON "songbook"."song_set" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "stage_change_community" ON "square"."stage_change" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "track_community" ON "square"."track" AS PERMISSIVE FOR ALL TO public USING (community_id = nullif(current_setting('app.community_id', true), '')::uuid) WITH CHECK (community_id = nullif(current_setting('app.community_id', true), '')::uuid);