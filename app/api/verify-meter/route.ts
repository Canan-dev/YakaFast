import { NextRequest, NextResponse } from "next/server";
import { isValidMeterNumber } from "@/lib/yaka";
import { getYoConfig, validateYakaMeter } from "@/lib/yopayments";

async function lookupMeterOwner(
  meterNumber: string
): Promise<{
  valid: boolean;
  ownerName?: string;
  error?: string;
  demoMode?: boolean;
}> {
  const { isConfigured } = getYoConfig();
  if (isConfigured) {
    const result = await validateYakaMeter(meterNumber);
    return { ...result, demoMode: false };
  }

  // DEMO_MODE fallback when SSENTEZO_DEMO_MODE === "true" or Yo! credentials are unset
  await new Promise((resolve) => setTimeout(resolve, 400));

  return {
    valid: true,
    ownerName: "TAMALE CANAN",
    demoMode: true,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const meterNumber = String(body.meterNumber ?? "").replace(/\D/g, "");

    if (!isValidMeterNumber(meterNumber)) {
      return NextResponse.json(
        { valid: false, error: "Please enter a valid 11-digit meter number." },
        { status: 400 }
      );
    }

    const result = await lookupMeterOwner(meterNumber);

    if (!result.valid) {
      return NextResponse.json(
        { valid: false, error: result.error || "Meter number not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      valid: true,
      ownerName: result.ownerName,
      meterNumber,
      demoMode: Boolean(result.demoMode),
    });
  } catch (error) {
    console.error("[api/verify-meter] error:", error);
    return NextResponse.json(
      { valid: false, error: "Unable to verify meter right now." },
      { status: 500 }
    );
  }
}
