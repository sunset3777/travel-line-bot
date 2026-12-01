CREATE TABLE "faqs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category" text NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_sample" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "itinerary_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tour_id" uuid NOT NULL,
	"day" integer NOT NULL,
	"title" text NOT NULL,
	"spots" text[] DEFAULT '{}'::text[] NOT NULL,
	"meals" text DEFAULT '' NOT NULL,
	"hotel" text DEFAULT '' NOT NULL,
	CONSTRAINT "itinerary_days_tour_day" UNIQUE("tour_id","day")
);
--> statement-breakpoint
CREATE TABLE "tour_departures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tour_id" uuid NOT NULL,
	"depart_date" date NOT NULL,
	"return_date" date NOT NULL,
	"price" integer NOT NULL,
	"total_seats" integer NOT NULL,
	"seats_left" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tour_departures_dates" CHECK ("tour_departures"."return_date" >= "tour_departures"."depart_date"),
	CONSTRAINT "tour_departures_price_positive" CHECK ("tour_departures"."price" > 0),
	CONSTRAINT "tour_departures_seats" CHECK ("tour_departures"."total_seats" >= 0 and "tour_departures"."seats_left" >= 0 and "tour_departures"."seats_left" <= "tour_departures"."total_seats")
);
--> statement-breakpoint
CREATE TABLE "tours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"area" text NOT NULL,
	"country" text NOT NULL,
	"region" text NOT NULL,
	"days" integer NOT NULL,
	"type" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"summary" text NOT NULL,
	"description" text NOT NULL,
	"cover_image_url" text,
	"official_url" text,
	"is_hot" boolean DEFAULT false NOT NULL,
	"is_promo" boolean DEFAULT false NOT NULL,
	"is_sample" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tours_slug_unique" UNIQUE("slug"),
	CONSTRAINT "tours_days_positive" CHECK ("tours"."days" >= 1)
);
--> statement-breakpoint
ALTER TABLE "itinerary_days" ADD CONSTRAINT "itinerary_days_tour_id_tours_id_fk" FOREIGN KEY ("tour_id") REFERENCES "public"."tours"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tour_departures" ADD CONSTRAINT "tour_departures_tour_id_tours_id_fk" FOREIGN KEY ("tour_id") REFERENCES "public"."tours"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tour_departures_tour_date_idx" ON "tour_departures" USING btree ("tour_id","depart_date");--> statement-breakpoint
CREATE INDEX "tours_status_idx" ON "tours" USING btree ("status");