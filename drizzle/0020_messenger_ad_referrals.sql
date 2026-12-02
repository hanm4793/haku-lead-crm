CREATE TABLE IF NOT EXISTS "facebook_messenger_referrals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facebook_page_id" text NOT NULL,
	"psid" text NOT NULL,
	"ad_id" text NOT NULL,
	"ad_title" text,
	"post_id" text,
	"ref_param" text,
	"campaign_id" text,
	"campaign_name" text,
	"resolved_ad_content" text,
	"post_url" text,
	"preview_url" text,
	"customer_name" text,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fb_messenger_referrals_page_psid_uidx" ON "facebook_messenger_referrals" USING btree ("facebook_page_id","psid");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fb_messenger_referrals_page_idx" ON "facebook_messenger_referrals" USING btree ("facebook_page_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fb_messenger_referrals_ad_idx" ON "facebook_messenger_referrals" USING btree ("ad_id");
