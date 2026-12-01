import { describe, expect, it } from "vitest";

import {
  extractAdCreativeDetails,
  pageIdFromCreative,
  resolveLeadAdContent,
} from "./ad-page";

describe("pageIdFromCreative", () => {
  it("prefers the page id on the creative story spec", () => {
    expect(
      pageIdFromCreative({
        actor_id: "111",
        effective_object_story_id: "222_999",
        object_story_spec: { page_id: "333" },
      }),
    ).toBe("333");
  });

  it("reads a stringified story spec, then actor id, then the story prefix", () => {
    expect(pageIdFromCreative({ object_story_spec: JSON.stringify({ page_id: "444" }) })).toBe("444");
    expect(pageIdFromCreative({ actor_id: "55555" })).toBe("55555");
    expect(pageIdFromCreative({ effective_object_story_id: "66666_post" })).toBe("66666");
    expect(pageIdFromCreative(null)).toBeNull();
  });
});

describe("extractAdCreativeDetails & resolveLeadAdContent", () => {
  it("extracts headline, first body line, and Facebook post URL from creative", () => {
    const details = extractAdCreativeDetails({
      title: "Ưu đãi KIA Carnival tháng 12 - Trả trước 250tr",
      body: "Giảm ngay 50% lệ phí trước bạ\nTặng bảo hiểm thân vỏ",
      effective_object_story_id: "102838068749392_1169343658767868",
    });

    expect(details).toEqual({
      title: "Ưu đãi KIA Carnival tháng 12 - Trả trước 250tr",
      bodySnippet: "Giảm ngay 50% lệ phí trước bạ",
      postUrl: "https://www.facebook.com/102838068749392/posts/1169343658767868",
    });

    expect(
      resolveLeadAdContent({
        adName: "Ad_01_Copy",
        creativeTitle: details.title,
        creativeBody: details.bodySnippet,
        pageName: "Thaco Hòa Bình",
      }),
    ).toBe("Ưu đãi KIA Carnival tháng 12 - Trả trước 250tr");
  });

  it("falls back to first line of body when headline is a generic CTA or matches Fanpage name", () => {
    expect(
      resolveLeadAdContent({
        adName: "Ad_02",
        creativeTitle: "Đăng ký ngay",
        creativeBody: "Báo giá lăn bánh Mazda CX-5 ưu đãi đặc biệt",
        pageName: "Mazda Hòa Bình",
      }),
    ).toBe("Báo giá lăn bánh Mazda CX-5 ưu đãi đặc biệt");

    expect(
      resolveLeadAdContent({
        adName: "Ad_03",
        creativeTitle: "Thaco Hòa Bình",
        creativeBody: "KIA Seltos 2026 - Hỗ trợ trả góp 80%",
        pageName: "Thaco Hòa Bình",
      }),
    ).toBe("KIA Seltos 2026 - Hỗ trợ trả góp 80%");
  });
});
