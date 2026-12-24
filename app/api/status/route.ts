import { NextRequest, NextResponse } from "next/server";
import { getSsentezoConfig } from "@/lib/ssentezo";
import { generateYakaToken } from "@/lib/yaka";
import {
  checkPaymentAndVendYaka,
  getYoConfig,
  isYoDemoMode,
  payYakaUtility,
} from "@/lib/yopayments";

function extractStatus(payload: Record<string, unknown>): string {
  const data = (payload.data as Record<string, unknown> | undefined) ?? {};
  const raw =
    payload.transactionStatus ??
    payload.status ??
    data.transactionStatus ??
    data.status ??
    "PENDING";
  return String(raw).toUpperCase();
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const externalReference = String(body.externalReference ?? "").trim();
    const transactionReference =
      String(body.transactionReference ?? "").trim() || undefined;
    const meterNumber = String(body.meterNumber ?? "").replace(/\D/g, "");
    const powerAmount = Math.round(Number(body.powerAmount ?? 0));

    if (!externalReference) {
      return NextResponse.json(
        { error: "externalReference is required." },
        { status: 400 }
      );
    }

    const demoFallback = () => {
      const refParts = externalReference.split("-");
      const startedAt =
        refParts.length >= 2 ? parseInt(refParts[1], 36) : NaN;
      const elapsedMs = Number.isFinite(startedAt)
        ? Date.now() - startedAt
        : 3000;

      if (elapsedMs < 3000) {
        return NextResponse.json({
          status: "PENDING",
          demoMode: true,
          externalReference,
        });
      }

      const issued = generateYakaToken(meterNumber, powerAmount);
      return NextResponse.json({
        status: "SUCCEEDED",
        demoMode: true,
        externalReference,
        token: issued.token,
        units: issued.units,
        meterNumber: issued.meterNumber,
        powerAmount: issued.powerAmount,
      });
    };

    // Keep DEMO_MODE active whenever DEMO_MODE === "true" (or SSENTEZO_DEMO_MODE === "true")
    if (isYoDemoMode()) {
      return demoFallback();
    }

    // Prefer Yo! Payments XML API for status check + Yaka token vending when configured
    const yoConfig = getYoConfig();
    if (yoConfig.isConfigured) {
      const result = await checkPaymentAndVendYaka({
        externalReference,
        transactionReference,
        meterNumber,
        powerAmount,
      });

      if (result.status === "SUCCEEDED") {
        return NextResponse.json({
          status: "SUCCEEDED",
          demoMode: false,
          externalReference,
          token: result.token,
          units: result.units,
          meterNumber: result.meterNumber,
          powerAmount: result.powerAmount,
          transactionReference: result.transactionReference,
          utilityTransactionReference: result.utilityTransactionReference,
        });
      }

      if (result.status === "FAILED") {
        return NextResponse.json({
          status: "FAILED",
          demoMode: false,
          externalReference,
          transactionReference: result.transactionReference,
          reason: result.reason || "Transaction was not completed.",
        });
      }

      return NextResponse.json({
        status: "PENDING",
        demoMode: false,
        externalReference,
        transactionReference: result.transactionReference,
        message: result.reason,
      });
    }

    // DEMO_MODE fallback when neither Yo! nor Ssentezo credentials are configured
    if (!process.env.SSENTEZO_API_USER) {
      return demoFallback();
    }

    const { baseUrl, isConfigured, authHeader } = getSsentezoConfig();
    if (!isConfigured) {
      return NextResponse.json(
        { error: "Payment gateway is not configured." },
        { status: 503 }
      );
    }

    const ssentezoRes = await fetch(
      `${baseUrl}/get_status/${encodeURIComponent(externalReference)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authHeader,
        },
      }
    );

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
          status: "PENDING",
          externalReference,
          message:
            (providerData.message as string) || "Still waiting for confirmation.",
        },
        { status: 200 }
      );
    }

    const rawStatus = extractStatus(providerData);

    if (
      rawStatus === "SUCCEEDED" ||
      rawStatus === "SUCCESS" ||
      rawStatus === "COMPLETED"
    ) {
      const yoConfig = getYoConfig();
      if (yoConfig.isConfigured) {
        const yoResult = await payYakaUtility({
          meterNumber,
          amount: powerAmount,
          externalReference,
        });

        if (!yoResult.success || !yoResult.token) {
          console.error(
            "[api/status] Yo! Payments acpayutility failed:",
            yoResult.error
          );
          return NextResponse.json({
            status: "FAILED",
            externalReference,
            reason:
              yoResult.error ||
              "Payment succeeded, but electricity token generation failed.",
          });
        }

        return NextResponse.json({
          status: "SUCCEEDED",
          demoMode: false,
          externalReference,
          token: yoResult.token,
          units: yoResult.units,
          meterNumber,
          powerAmount,
          transactionReference: yoResult.transactionReference,
        });
      }

      const issued = generateYakaToken(meterNumber, powerAmount);
      return NextResponse.json({
        status: "SUCCEEDED",
        demoMode: true,
        externalReference,
        token: issued.token,
        units: issued.units,
        meterNumber: issued.meterNumber,
        powerAmount: issued.powerAmount,
      });
    }

    if (
      rawStatus === "FAILED" ||
      rawStatus === "CANCELLED" ||
      rawStatus === "REJECTED" ||
      rawStatus === "EXPIRED"
    ) {
      return NextResponse.json({
        status: "FAILED",
        externalReference,
        reason:
          (providerData.message as string) ||
          (providerData.reason as string) ||
          "Transaction was not completed.",
      });
    }

    return NextResponse.json({
      status: "PENDING",
      externalReference,
    });
  } catch (error) {
    console.error("[api/status] error:", error);
    return NextResponse.json(
      { error: "Failed to check transaction status." },
      { status: 500 }
    );
  }
}
