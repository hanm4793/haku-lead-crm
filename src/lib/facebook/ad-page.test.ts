import { describe, expect, it } from "vitest";

import {
  extractAdCreativeDetails,
  isGenericAdTitle,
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
        adName: "3",
        creativeTitle: details.title,
        creativeBody: details.bodySnippet,
        pageName: "Thaco Hòa Bình",
      }),
    ).toBe("Ưu đãi KIA Carnival tháng 12 - Trả trước 250tr");
  });

  it("rejects numeric codes ('3', '3 - Bản sao') and Meta default ad names in favor of body text", () => {
    expect(isGenericAdTitle("3")).toBe(true);
    expect(isGenericAdTitle("3 - Bản sao 2")).toBe(true);
    expect(isGenericAdTitle("Quảng cáo Khách hàng tiềm năng mới - Bản sao")).toBe(true);

    expect(
      resolveLeadAdContent({
        adName: "3",
        creativeTitle: "Đăng ký ngay",
        creativeBody: "Sở hữu Mercedes-Benz GLC 200 4MATIC ưu đãi tháng 11",
        pageName: "Mercedes-Benz - An Du Hải Phòng",
      }),
    ).toBe("Sở hữu Mercedes-Benz GLC 200 4MATIC ưu đãi tháng 11");
  });
});
