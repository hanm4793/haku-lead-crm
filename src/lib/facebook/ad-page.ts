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
  "form tren facebook",
  "on facebook leads",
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

/**
 * Kiểm tra tiêu đề/tên bài QC có phải là chuỗi mặc định vô nghĩa của Meta / mã số đặt tạm
 * (VD: "3", "3 - Bản sao", "Ad 1", "Quảng cáo Khách hàng tiềm năng mới", "Đăng ký ngay", tên Fanpage) hay không.
 */
export function isGenericAdTitle(
  title: string | null | undefined,
  pageName?: string | null,
): boolean {
  const trimmed = title?.trim();
  if (!trimmed) return true;
  const folded = foldForCompare(trimmed);
  if (!folded || folded.length <= 2) return true;
  if (/^\d+$/.test(folded)) return true;
  if (/^(?:ad|qc|bai)\s*\d*(?:\s*(?:ban sao|copy)\s*\d*)?$/.test(folded)) return true;
  if (/^\d+\s*(?:ban sao|copy)(?:\s*\d+)?$/.test(folded)) return true;
  if (
    /^quang cao (?:khach hang tiem nang|luot tuong tac|tin nhan|luu luong truy cap|doanh so|muc do nhan biet) moi\b/.test(
      folded,
    )
  ) {
    return true;
  }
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
 * 1. Ưu tiên `creativeTitle` (Headline hiển thị trên quảng cáo) nếu có ý nghĩa thực sự.
 * 2. Nếu Headline chung chung / mã số ("3", "Quảng cáo Khách hàng tiềm năng mới", "Đăng ký ngay"...),
 *    lấy dòng mở đầu bài quảng cáo (`creativeBody`).
 * 3. Tiếp theo lấy `adName` nếu `adName` có ý nghĩa, cuối cùng fallback về `creativeTitle ?? adName`.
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
  if (adName && !isGenericAdTitle(adName, input.pageName)) {
    return adName;
  }
  return title ?? adName ?? null;
}
