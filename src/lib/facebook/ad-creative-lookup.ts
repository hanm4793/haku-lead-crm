import { extractAdCreativeDetails, type AdCreative } from "./ad-page";
import { getFacebookConfig } from "./env";
import { graphGet } from "./graph-client";
import { resolvePageAccessTokens } from "./page-tokens";

type FacebookAdNode = {
  id?: string;
  name?: string;
  preview_shareable_link?: string;
  campaign?: { id?: string; name?: string };
  creative?: AdCreative | null;
};

export interface AdCreativeLookupResult {
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  title: string | null;
  bodySnippet: string | null;
  postUrl: string | null;
  previewUrl: string | null;
}

function optionalText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

const AD_CREATIVE_FIELDS =
  "id,name,preview_shareable_link,campaign{id,name},creative{title,body,effective_object_story_id,object_story_spec,asset_feed_spec}";

/**
 * Tra cứu trực tiếp thông tin Creative & Link xem trước chuẩn (`preview_shareable_link`) của 1 bài quảng cáo Meta.
 * Có giới hạn timeout ngắn (3.2s) để không bao giờ chặn luồng mở popup Chi tiết Lead.
 */
export async function lookupAdCreativeById(
  adId: string,
  options?: { pageId?: string | null; pageAccessToken?: string | null; timeoutMs?: number },
): Promise<AdCreativeLookupResult | null> {
  const cleanId = adId.trim();
  if (!cleanId) return null;

  const config = getFacebookConfig();
  if (!config) return null;

  const timeoutMs = options?.timeoutMs ?? 3200;

  const fetchPromise = (async (): Promise<AdCreativeLookupResult | null> => {
    let node: FacebookAdNode | null = null;
    try {
      node = await graphGet<FacebookAdNode>(
        `/${cleanId}`,
        { fields: AD_CREATIVE_FIELDS },
        { accessToken: config.token },
      );
    } catch {
      let pageToken = options?.pageAccessToken ?? null;
      if (!pageToken && options?.pageId) {
        try {
          const map = await resolvePageAccessTokens([options.pageId]);
          pageToken = map.get(options.pageId)?.token ?? null;
        } catch {
          pageToken = null;
        }
      }
      if (pageToken) {
        try {
          node = await graphGet<FacebookAdNode>(
            `/${cleanId}`,
            { fields: AD_CREATIVE_FIELDS },
            { accessToken: pageToken },
          );
        } catch {
          node = null;
        }
      }
    }

    if (!node || (!node.creative && !node.name && !node.campaign && !node.preview_shareable_link)) {
      return null;
    }

    const creative = extractAdCreativeDetails(node.creative);
    return {
      adName: optionalText(node.name),
      campaignId: optionalText(node.campaign?.id),
      campaignName: optionalText(node.campaign?.name),
      title: creative.title,
      bodySnippet: creative.bodySnippet,
      postUrl: creative.postUrl,
      previewUrl: optionalText(node.preview_shareable_link),
    };
  })();

  const timeoutPromise = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), timeoutMs);
  });

  return Promise.race([fetchPromise, timeoutPromise]);
}
