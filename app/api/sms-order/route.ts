import { NextRequest, NextResponse } from "next/server";
import { getSsentezoConfig, getCallbackUrl } from "@/lib/ssentezo";
import {
  calculateServiceFee,
  estimateUnits,
  generateExternalReference,
  isValidMeterNumber,
  normalizeUgPhone,
} from "@/lib/yaka";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const from = String(body.from ?? body.sender ?? "").trim();
    const text = String(body.text ?? body.message ?? "").trim();

    if (!from || !text) {
      return NextResponse.json(
        { error: "Both 'from' and 'text' are required." },
        { status: 400 }
      );
    }

    // Parse: YAKA <meterNumber> <powerAmount> [optionalPayerPhone]
    const match = text.match(
      /^YAKA\s+(\d{11})\s+(\d{4,7})(?:\s+([+\d]{9,14}))?$/i
    );

    if (!match) {
      return NextResponse.json(
        {
          error:
            "Invalid SMS format. Use: YAKA <11-digit meter> <amount> [optional payer phone]",
        },
        { status: 400 }
      );
    }

    const meterNumber = match[1];
    const powerAmount = Math.round(Number(match[2]));
    const rawPayerPhone = match[3] || from;

    if (!isValidMeterNumber(meterNumber)) {
      return NextResponse.json(
        { error: "Invalid 11-digit meter number." },
        { status: 400 }
      );
    }

    if (!Number.isFinite(powerAmount) || powerAmount < 5000) {
      return NextResponse.json(
        { error: "Minimum power amount is UGX 5,000." },
        { status: 400 }
      );
    }

    const msisdn = normalizeUgPhone(rawPayerPhone);
    if (!msisdn) {
      return NextResponse.json(
        { error: "Could not normalize payer Mobile Money phone number." },
        { status: 400 }
      );
    }

    const serviceFee = calculateServiceFee(powerAmount);
    const totalAmount = powerAmount + serviceFee;
    const units = estimateUnits(powerAmount);
    const externalReference = generateExternalReference();

    const { baseUrl, isConfigured, authHeader } = getSsentezoConfig();
    if (!isConfigured) {
      return NextResponse.json(
        { error: "Payment gateway is not configured." },
        { status: 503 }
      );
    }

    const callback = getCallbackUrl(req.url);

    const ssentezoRes = await fetch(`${baseUrl}/deposit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader,
      },
      body: JSON.stringify({
        externalReference,
        msisdn,
        amount: totalAmount,
        currency: "UGX",
        reason: "YakaFast Token",
        callback,
      }),
    });

    const rawText = await ssentezoRes.text();
    let providerData: Record<string, unknown> = {};
    try {
      providerData = rawText ? JSON.parse(rawText) : {};
    } catch {
      providerData = { message: rawText };
    }

    if (!ssentezoRes.ok) {
      return NextResponse.json(
        {
          error:
            (providerData.message as string) ||
            "Failed to trigger Mobile Money PIN prompt.",
          details: providerData,
        },
        { status: ssentezoRes.status >= 400 ? ssentezoRes.status : 502 }
      );
    }

    return NextResponse.json({
      success: true,
      externalReference,
      sender: normalizeUgPhone(from) ?? from,
      msisdn,
      meterNumber,
      powerAmount,
      serviceFee,
      totalAmount,
      units,
      status: "PENDING",
    });
  } catch (error) {
    console.error("[api/sms-order] error:", error);
    return NextResponse.json(
      { error: "Unable to process SMS order." },
      { status: 500 }
    );
  }
}
