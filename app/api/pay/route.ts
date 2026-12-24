import { NextRequest, NextResponse } from "next/server";
import { getSsentezoConfig, getCallbackUrl } from "@/lib/ssentezo";
import {
  calculateServiceFee,
  estimateUnits,
  generateExternalReference,
  isValidMeterNumber,
  normalizeUgPhone,
} from "@/lib/yaka";
import {
  getYoConfig,
  isYoDemoMode,
  requestMobileMoneyPayment,
} from "@/lib/yopayments";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawMeter = String(body.meterNumber ?? "").replace(/\D/g, "");
    const powerAmount = Math.round(Number(body.powerAmount ?? body.amount ?? 0));
    const rawPhone = String(body.payerPhone ?? body.msisdn ?? "");
    const externalReference =
      String(body.externalReference ?? "").trim() || generateExternalReference();

    if (!isValidMeterNumber(rawMeter)) {
      return NextResponse.json(
        { error: "Please enter a valid 11-digit Yaka meter number." },
        { status: 400 }
      );
    }

    if (!Number.isFinite(powerAmount) || powerAmount < 5000) {
      return NextResponse.json(
        { error: "Minimum power amount is UGX 5,000." },
        { status: 400 }
      );
    }

    const msisdn = normalizeUgPhone(rawPhone);
    if (!msisdn) {
      return NextResponse.json(
        { error: "Enter a valid Ugandan Mobile Money number (e.g. 0772123456)." },
        { status: 400 }
      );
    }

    const serviceFee = calculateServiceFee(powerAmount);
    const totalAmount = powerAmount + serviceFee;
    const units = estimateUnits(powerAmount);

    // Keep DEMO_MODE active whenever DEMO_MODE === "true" (or SSENTEZO_DEMO_MODE === "true")
    if (isYoDemoMode()) {
      return NextResponse.json({
        success: true,
        demoMode: true,
        externalReference,
        meterNumber: rawMeter,
        msisdn,
        powerAmount,
        serviceFee,
        totalAmount,
        units,
        status: "PENDING",
      });
    }

    // Prefer Yo! Payments XML API for the end-to-end flow when configured
    const yoConfig = getYoConfig();
    if (yoConfig.isConfigured) {
      const yoResult = await requestMobileMoneyPayment({
        msisdn,
        amount: totalAmount,
        externalReference,
        narrative: `YakaFast token for meter ${rawMeter}`,
      });

      if (!yoResult.success) {
        return NextResponse.json(
          {
            error: yoResult.error || "Failed to initiate Mobile Money prompt.",
            statusCode: yoResult.statusCode,
          },
          { status: 502 }
        );
      }

      return NextResponse.json({
        success: true,
        demoMode: false,
        provider: "YO_PAYMENTS",
        externalReference,
        transactionReference: yoResult.transactionReference,
        meterNumber: rawMeter,
        msisdn,
        powerAmount,
        serviceFee,
        totalAmount,
        units,
        status: yoResult.status,
      });
    }

    // DEMO_MODE fallback when neither Yo! nor Ssentezo credentials are configured
    if (!process.env.SSENTEZO_API_USER) {
      return NextResponse.json({
        success: true,
        demoMode: true,
        externalReference,
        meterNumber: rawMeter,
        msisdn,
        powerAmount,
        serviceFee,
        totalAmount,
        units,
        status: "PENDING",
      });
    }

    const { baseUrl, isConfigured, authHeader } = getSsentezoConfig();
    if (!isConfigured) {
      return NextResponse.json(
        {
          error:
            "Payment gateway is not configured yet. Add SSENTEZO_BASE_URL, SSENTEZO_API_USER, and SSENTEZO_API_KEY in environment variables.",
        },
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
            (providerData.error as string) ||
            "Failed to initiate Mobile Money prompt.",
          details: providerData,
        },
        { status: ssentezoRes.status >= 400 ? ssentezoRes.status : 502 }
      );
    }

    return NextResponse.json({
      success: true,
      externalReference,
      meterNumber: rawMeter,
      msisdn,
      powerAmount,
      serviceFee,
      totalAmount,
      units,
      status: "PENDING",
      provider: providerData,
    });
  } catch (error) {
    console.error("[api/pay] error:", error);
    return NextResponse.json(
      { error: "Unable to process payment request." },
      { status: 500 }
    );
  }
}
