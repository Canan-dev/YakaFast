import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  try {
    const secret = process.env.SSENTEZO_WEBHOOK_SECRET;
    if (secret) {
      const headerSecret =
        req.headers.get("x-webhook-secret") ||
        req.headers.get("x-ssentezo-secret") ||
        req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
        req.nextUrl.searchParams.get("secret");

      if (headerSecret !== secret) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    const payload = await req.json().catch(() => ({}));
    console.log("[api/webhook/ssentezo] received:", {
      externalReference:
        payload?.externalReference ?? payload?.data?.externalReference,
      status:
        payload?.transactionStatus ??
        payload?.status ??
        payload?.data?.transactionStatus ??
        payload?.data?.status,
    });

    // Respond quickly with HTTP 200 within Ssentezo's 5s SLA
    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    console.error("[api/webhook/ssentezo] error:", error);
    return NextResponse.json({ received: true }, { status: 200 });
  }
}
