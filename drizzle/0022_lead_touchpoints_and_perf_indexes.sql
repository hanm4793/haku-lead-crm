CREATE EXTENSION IF NOT EXISTS "pg_trgm";--> statement-breakpoint

ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "last_ad_touch_at" timestamp with time zone;--> statement-breakpoint

UPDATE "leads"
SET "last_ad_touch_at" = "created_at"
WHERE "last_ad_touch_at" IS NULL;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "lead_touchpoints" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "lead_id" uuid NOT NULL REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action,
  "touchpoint_key" text NOT NULL,
  "channel_detail" "channel_detail" NOT NULL,
  "facebook_page_id" text,
  "facebook_lead_id" text,
  "facebook_form_id" text,
  "facebook_campaign_id" text,
  "campaign_name" text,
  "facebook_adset_id" text,
  "facebook_ad_id" text,
  "ad_content" text,
  "ad_account_id" text,
  "post_url" text,
  "raw_message" text,
  "touched_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "lead_touchpoints_lead_key_uidx" UNIQUE("lead_id", "touchpoint_key")
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "lead_touchpoints_lead_touched_idx" ON "lead_touchpoints" USING btree ("lead_id", "touched_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_touchpoints_campaign_id_idx" ON "lead_touchpoints" USING btree ("facebook_campaign_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_touchpoints_campaign_name_idx" ON "lead_touchpoints" USING btree ("campaign_name");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_touchpoints_ad_id_idx" ON "lead_touchpoints" USING btree ("facebook_ad_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_touchpoints_ad_account_idx" ON "lead_touchpoints" USING btree ("ad_account_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_touchpoints_touched_at_idx" ON "lead_touchpoints" USING btree ("touched_at" DESC);--> statement-breakpoint

-- Backfill điểm chạm gốc cho toàn bộ lead Facebook / có thông tin chiến dịch hiện có, kèm TKQC từ meta_ad_insights
WITH ad_acct_by_ad AS (
  SELECT object_id AS ad_id,
         max(ad_account_id) AS ad_account_id,
         max(campaign_id) AS campaign_id,
         max(campaign_name) AS campaign_name,
         max(object_name) AS ad_name
  FROM meta_ad_insights
  WHERE level = 'ad'
  GROUP BY object_id
),
ad_acct_by_camp AS (
  SELECT object_id AS campaign_id,
         max(ad_account_id) AS ad_account_id,
         max(object_name) AS campaign_name
  FROM meta_ad_insights
  WHERE level = 'campaign'
  GROUP BY object_id
)
INSERT INTO "lead_touchpoints" (
  "lead_id",
  "touchpoint_key",
  "channel_detail",
  "facebook_page_id",
  "facebook_lead_id",
  "facebook_form_id",
  "facebook_campaign_id",
  "campaign_name",
  "facebook_adset_id",
  "facebook_ad_id",
  "ad_content",
  "ad_account_id",
  "post_url",
  "raw_message",
  "touched_at",
  "created_at"
)
SELECT
  l.id,
  CASE
    WHEN l.facebook_lead_id IS NOT NULL AND l.facebook_lead_id <> '' THEN
      CASE
        WHEN l.channel_detail = 'FORM' THEN 'form:' || l.facebook_lead_id
        WHEN l.channel_detail = 'COMMENT' THEN 'cmt:' || l.facebook_lead_id
        WHEN l.channel_detail = 'TIN_NHAN' THEN 'conv:' || l.facebook_lead_id
        ELSE 'fb:' || l.facebook_lead_id
      END
    ELSE 'seed:lead:' || l.id::text
  END AS touchpoint_key,
  l.channel_detail,
  l.facebook_page_id,
  l.facebook_lead_id,
  l.facebook_form_id,
  COALESCE(l.facebook_campaign_id, aba.campaign_id),
  COALESCE(NULLIF(l.campaign, ''), aba.campaign_name, abc.campaign_name),
  l.facebook_adset_id,
  l.facebook_ad_id,
  COALESCE(NULLIF(l.ad_content, ''), aba.ad_name),
  COALESCE(aba.ad_account_id, abc.ad_account_id),
  NULLIF(l.attrs->>'_ad_post_url', ''),
  COALESCE(NULLIF(l.attrs->>'noi_dung_tin_nhan', ''), NULLIF(l.attrs->>'noi_dung_comment', '')),
  l.created_at,
  l.created_at
FROM "leads" l
LEFT JOIN ad_acct_by_ad aba ON l.facebook_ad_id IS NOT NULL AND aba.ad_id = l.facebook_ad_id
LEFT JOIN ad_acct_by_camp abc ON COALESCE(l.facebook_campaign_id, aba.campaign_id) IS NOT NULL
  AND abc.campaign_id = COALESCE(l.facebook_campaign_id, aba.campaign_id)
WHERE l.source = 'FACEBOOK'
   OR l.facebook_page_id IS NOT NULL
   OR l.facebook_lead_id IS NOT NULL
   OR (l.campaign IS NOT NULL AND l.campaign <> '')
   OR l.facebook_campaign_id IS NOT NULL
   OR l.facebook_ad_id IS NOT NULL
ON CONFLICT ("lead_id", "touchpoint_key") DO NOTHING;--> statement-breakpoint

-- Các index tăng tốc truy vấn danh sách Lead, KPI, check trùng SĐT và báo cáo Marketing
CREATE INDEX IF NOT EXISTS "leads_project_updated_idx" ON "leads" USING btree ("project_id", "updated_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_last_ad_touch_at_idx" ON "leads" USING btree ("project_id", "last_ad_touch_at" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_project_kpi_cover_idx" ON "leads" USING btree ("project_id", "created_at" DESC) INCLUDE ("contact_status", "category", "callback_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_page_norm_phone_idx" ON "leads" USING btree (
  "facebook_page_id",
  regexp_replace(regexp_replace(regexp_replace("phone", '\D', '', 'g'), '^840(\d{9,10})$', '0\1'), '^84(\d{9}|2\d{9})$', '0\1')
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_project_manual_norm_phone_idx" ON "leads" USING btree (
  "project_id",
  regexp_replace(regexp_replace(regexp_replace("phone", '\D', '', 'g'), '^840(\d{9,10})$', '0\1'), '^84(\d{9}|2\d{9})$', '0\1')
) WHERE "facebook_page_id" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_phone_trgm_idx" ON "leads" USING gin ("phone" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_ad_insights_level_date_desc_idx" ON "meta_ad_insights" USING btree ("level", "date_start" DESC) WHERE COALESCE("spend", 0) > 0 OR COALESCE("impressions", 0) > 0 OR COALESCE("clicks", 0) > 0 OR COALESCE("leads", 0) > 0;
