export type AdCreativeStorySpec = {
  page_id?: string;
  link_data?: { name?: string; message?: string; description?: string; link?: string };
  video_data?: { title?: string; message?: string; link_description?: string };
  photo_data?: { caption?: string };
  template_data?: { name?: string; message?: string; description?: string };
};

export type AdCreative = {
  title?: string;
  body?: string;
  actor_id?: string;
  effective_object_story_id?: string;
  object_story_spec?: AdCreativeStorySpec | string | null;
  asset_feed_spec?: {
    titles?: Array<{ text?: string }>;
    bodies?: Array<{ text?: string }>;
  } | null;
};

function parseStorySpec(spec: AdCreative["object_story_spec"]): AdCreativeStorySpec | null {
  if (!spec) return null;
  if (typeof spec === "object") return spec;
  if (typeof spec === "string" && spec.trim()) {
    try {
      const parsed = JSON.parse(spec) as AdCreativeStorySpec;
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function firstNonEmpty(values: Array<string | null | undefined>): string | null {
  for (const val of values) {
    const trimmed = val?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function firstMeaningfulLine(text: string | null | undefined, maxLen = 160): string | null {
  if (!text) return null;
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  return line.length > maxLen ? `${line.slice(0, maxLen)}…` : line;
}

const GENERIC_CTA_TITLES = new Set([
  "gui tin nhan",
  "send message",
  "send whatsapp message",
  "dang ky",
  "dang ky ngay",
  "sign up",
  "nhan bao gia",
  "get quote",
  "tim hieu them",
  "learn more",
  "lien he ngay",
  "contact us",
  "dat ngay",
  "book now",
  "goi ngay",
  "call now",
  "chat ngay",
  "chat trong messenger",
  "chat in messenger",
  "messenger",
]);

function foldForCompare(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isGenericAdTitle(
  title: string | null | undefined,
  pageName?: string | null,
): boolean {
  const trimmed = title?.trim();
  if (!trimmed) return true;
  const folded = foldForCompare(trimmed);
  if (!folded) return true;
  if (GENERIC_CTA_TITLES.has(folded)) return true;
  if (pageName?.trim() && folded === foldForCompare(pageName)) return true;
  return false;
}

/** Page id trên creative của ads. Insights không trả page, nên lấy từ creative. */
export function pageIdFromCreative(creative: AdCreative | null | undefined): string | null {
  if (!creative) return null;

  const spec = parseStorySpec(creative.object_story_spec);
  const specPageId = spec?.page_id?.trim();
  if (specPageId) return specPageId;

  const actorId = creative.actor_id?.trim();
  if (actorId && /^\d{5,}$/.test(actorId)) return actorId;

  const storyPrefix = creative.effective_object_story_id?.split("_")[0]?.trim();
  if (storyPrefix && /^\d{5,}$/.test(storyPrefix)) return storyPrefix;
  return null;
}

export interface ExtractedAdCreative {
  /** Tiêu đề bài quảng cáo (Headline) lấy trực tiếp từ Creative của Meta. */
  title: string | null;
  /** Dòng đầu tiên của nội dung bài quảng cáo (Primary Text). */
  bodySnippet: string | null;
  /** Đường dẫn bài post quảng cáo công khai trên Facebook (từ `effective_object_story_id`). */
  postUrl: string | null;
}

/** Trích xuất tiêu đề, dòng mở đầu nội dung và URL bài viết chuẩn từ Meta AdCreative. */
export function extractAdCreativeDetails(
  creative: AdCreative | null | undefined,
): ExtractedAdCreative {
  if (!creative) {
    return { title: null, bodySnippet: null, postUrl: null };
  }

  const spec = parseStorySpec(creative.object_story_spec);
  const title = firstNonEmpty([
    creative.title,
    spec?.link_data?.name,
    spec?.video_data?.title,
    spec?.template_data?.name,
    creative.asset_feed_spec?.titles?.[0]?.text,
  ]);

  const rawBody = firstNonEmpty([
    creative.body,
    spec?.link_data?.message,
    spec?.video_data?.message,
    spec?.photo_data?.caption,
    spec?.template_data?.message,
    creative.asset_feed_spec?.bodies?.[0]?.text,
  ]);
  const bodySnippet = firstMeaningfulLine(rawBody, 160);

  let postUrl: string | null = null;
  const storyId = creative.effective_object_story_id?.trim();
  if (storyId) {
    const match = /^(\d{5,})_(\d{5,})$/.exec(storyId);
    if (match) {
      postUrl = `https://www.facebook.com/${match[1]}/posts/${match[2]}`;
    }
  }

  return { title, bodySnippet, postUrl };
}

/**
 * Chọn nội dung hiển thị chính xác cho trường `Nội dung quảng cáo` (`adContent`) của Lead:
 * 1. Ưu tiên `creativeTitle` (Headline hiển thị trên quảng cáo) nếu không phải nhãn nút CTA chung chung hoặc tên Fanpage.
 * 2. Nếu Headline là CTA chung chung / trống, lấy dòng mở đầu bài quảng cáo (`bodySnippet`).
 * 3. Nếu không đọc được Creative, giữ nguyên `adName` (tên bài QC trong Ads Manager) hoặc `creativeTitle`.
 */
export function resolveLeadAdContent(input: {
  adName?: string | null;
  creativeTitle?: string | null;
  creativeBody?: string | null;
  pageName?: string | null;
}): string | null {
  const title = input.creativeTitle?.trim() || null;
  const body = input.creativeBody?.trim() || null;
  const adName = input.adName?.trim() || null;

  if (title && !isGenericAdTitle(title, input.pageName)) {
    return title;
  }
  if (body) {
    return body;
  }
  return adName ?? title ?? null;
}
