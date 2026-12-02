import { type NextRequest, NextResponse } from "next/server";

import { getFacebookAppSecret, getFacebookWebhookVerifyToken } from "@/lib/facebook/env";
import {
  processFacebookWebhookPayload,
  verifyFacebookWebhookChallenge,
  verifyFacebookWebhookSignature,
  type MetaWebhookPayload,
} from "@/lib/facebook/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Meta Webhook Verification Handshake (`GET /api/webhooks/facebook?hub.mode=subscribe&...`).
 */
export async function GET(request: NextRequest) {
  const check = verifyFacebookWebhookChallenge(
    request.nextUrl.searchParams,
    getFacebookWebhookVerifyToken(),
  );
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  return new Response(check.challenge, {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

/**
 * Nhận sự kiện thời gian thực từ Facebook Messenger (`messages`, `messaging_referrals`, `messaging_postbacks`).
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const sigCheck = verifyFacebookWebhookSignature(
    rawBody,
    request.headers.get("x-hub-signature-256"),
    getFacebookAppSecret(),
  );
  if (!sigCheck.ok) {
    return NextResponse.json({ error: sigCheck.error }, { status: sigCheck.status });
  }

  let payload: MetaWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as MetaWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Payload JSON không hợp lệ." }, { status: 400 });
  }

  const summary = await processFacebookWebhookPayload(payload);
  return NextResponse.json({ ok: true, ...summary });
}
