CREATE TABLE "chat_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"webhook_event_id" text,
	"role" text NOT NULL,
	"in_reply_to_id" uuid,
	"text_masked" text NOT NULL,
	"intent" text,
	"model" text,
	"handed_off" boolean DEFAULT false NOT NULL,
	"reply_status" text,
	"failure" text,
	"message_dropped" boolean DEFAULT false NOT NULL,
	"tool_calls" jsonb,
	"input_tokens" integer,
	"output_tokens" integer,
	"cache_read_tokens" integer,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_logs_webhook_event_id_unique" UNIQUE("webhook_event_id"),
	CONSTRAINT "chat_logs_event_id_by_role" CHECK (("chat_logs"."role" = 'user') = ("chat_logs"."webhook_event_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "line_users" (
	"user_id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'ai' NOT NULL,
	"mode_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handoff_requested_at" timestamp with time zone,
	"recent_tours" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"daily_ai_count" integer DEFAULT 0 NOT NULL,
	"daily_count_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "line_users_daily_ai_count" CHECK ("line_users"."daily_ai_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "search_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"filter" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_logs" ADD CONSTRAINT "chat_logs_user_id_line_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."line_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_logs" ADD CONSTRAINT "chat_logs_in_reply_to_id_chat_logs_id_fk" FOREIGN KEY ("in_reply_to_id") REFERENCES "public"."chat_logs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_history" ADD CONSTRAINT "search_history_user_id_line_users_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."line_users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_logs_user_created_idx" ON "chat_logs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "search_history_user_created_idx" ON "search_history" USING btree ("user_id","created_at");