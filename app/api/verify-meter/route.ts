import { NextRequest, NextResponse } from "next/server";
import { isValidMeterNumber } from "@/lib/yaka";

async function lookupMeterOwner(
  meterNumber: string
): Promise<{ valid: boolean; ownerName?: string; error?: string }> {
  // TODO: Plug in live Yaka meter validation API here (e.g., FanitePay /yaka/verify or Yo! Payments acvalidate).
  await new Promise((resolve) => setTimeout(resolve, 400));

  return {
    valid: true,
    ownerName: "TAMALE CANAN",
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
    });
  } catch (error) {
    console.error("[api/verify-meter] error:", error);
    return NextResponse.json(
      { valid: false, error: "Unable to verify meter right now." },
      { status: 500 }
    );
  }
}
