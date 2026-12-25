export interface SavedMeter {
  number: string;
  nickname: string;
}

export interface YakaTransaction {
  id: string;
  uid: string;
  externalReference: string;
  meterNumber: string;
  meterNickname?: string;
  powerAmount: number;
  serviceFee?: number;
  totalAmount?: number;
  status: "SUCCEEDED";
  token: string;
  units?: number;
  source?: "SMS" | "CLIPBOARD" | "SHARE";
  createdAt: number;
}

export interface ParsedYakaSms {
  token: string;
  tokenDigits: string;
  meterNumber: string;
  powerAmount: number;
  units?: number;
}

export const YAKA_TOKEN_REGEX =
  /(?<!\d)(\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4})(?!\d)/;

export function estimateUnits(powerAmount: number): number {
  if (!Number.isFinite(powerAmount) || powerAmount <= 0) return 0;
  return Math.round((powerAmount / 805) * 10) / 10;
}

export function formatUGX(amount: number): string {
  return `UGX ${Math.round(amount).toLocaleString("en-UG")}`;
}

export function isValidMeterNumber(raw: string): boolean {
  return /^\d{11}$/.test(raw.replace(/\D/g, ""));
}

export function formatTokenGroups(token: string): string {
  const digits = token.replace(/\D/g, "").slice(0, 20);
  return digits.replace(/(\d{4})(?=\d)/g, "$1-");
}

export function extractTokenDigits(raw: string): string | null {
  const match = raw.match(YAKA_TOKEN_REGEX);
  if (!match) return null;
  const digits = match[1].replace(/\D/g, "");
  return digits.length === 20 ? digits : null;
}

/**
 * Extracts a 20-digit Yaka token, 11-digit meter number, kWh units,
 * and UGX amount from a raw Yaka / UEDCL / Umeme SMS message.
 */
export function parseYakaSms(rawText: string): ParsedYakaSms | null {
  if (!rawText || typeof rawText !== "string") return null;

  const tokenDigits = extractTokenDigits(rawText);
  if (!tokenDigits) return null;

  const formattedToken = formatTokenGroups(tokenDigits);

  // Strip the matched 20-digit token before searching for meter/amount/units
  const withoutToken = rawText.replace(YAKA_TOKEN_REGEX, " ");

  // Meter number (prefer labeled match, otherwise first standalone 11-digit number)
  let meterNumber = "";
  const labeledMeter = withoutToken.match(
    /(?:meter(?:\s*(?:no|num|number))?|mtr|account|acc)[\s:#.-]*(\d{11})(?!\d)/i
  );
  if (labeledMeter) {
    meterNumber = labeledMeter[1];
  } else {
    const anyMeter = withoutToken.match(/(?<!\d)(\d{11})(?!\d)/);
    if (anyMeter) {
      meterNumber = anyMeter[1];
    }
  }

  // Units (kWh)
  let units: number | undefined;
  const unitsMatch = withoutToken.match(
    /(?:units?[\s:#.-]*)?(\d+(?:\.\d+)?)\s*(?:kwh|kw\s*h|units?)\b/i
  );
  if (unitsMatch) {
    const parsedUnits = parseFloat(unitsMatch[1]);
    if (Number.isFinite(parsedUnits) && parsedUnits > 0) {
      units = Math.round(parsedUnits * 10) / 10;
    }
  } else {
    const labeledUnits = withoutToken.match(
      /units?[\s:#.-]*(\d+(?:\.\d+)?)/i
    );
    if (labeledUnits) {
      const parsedUnits = parseFloat(labeledUnits[1]);
      if (Number.isFinite(parsedUnits) && parsedUnits > 0) {
        units = Math.round(parsedUnits * 10) / 10;
      }
    }
  }

  // UGX Amount
  let powerAmount = 0;
  const ugxMatch = withoutToken.match(
    /(?:ugx|ush|shs?)[\s.:]*([\d,]+(?:\.\d{1,2})?)/i
  );
  if (ugxMatch) {
    const parsed = Math.round(Number(ugxMatch[1].replace(/,/g, "")));
    if (Number.isFinite(parsed) && parsed > 0) {
      powerAmount = parsed;
    }
  } else {
    const labeledAmt = withoutToken.match(
      /(?:amount|amt|paid|total|cost|value)[\s.:]*(?:ugx|ush|shs?)?[\s.:]*([\d,]+(?:\.\d{1,2})?)/i
    );
    if (labeledAmt) {
      const parsed = Math.round(Number(labeledAmt[1].replace(/,/g, "")));
      if (Number.isFinite(parsed) && parsed > 0) {
        powerAmount = parsed;
      }
    }
  }

  // Fallback: estimate units from amount if SMS omitted kWh
  if (units === undefined && powerAmount > 0) {
    units = estimateUnits(powerAmount);
  }

  return {
    token: formattedToken,
    tokenDigits,
    meterNumber,
    powerAmount,
    units,
  };
}

export function generateExternalReference(): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `YF-${ts}-${rand}`;
}

export function buildWhatsAppShareUrl(tx: {
  meterNumber: string;
  token: string;
  units?: number;
  powerAmount: number;
}): string {
  const lines = [
    `*YakaFast Electricity Token*`,
    tx.meterNumber ? `Meter: ${tx.meterNumber}` : "",
    `Token: ${tx.token}`,
    tx.units ? `Units: ~${tx.units} kWh` : "",
    tx.powerAmount > 0 ? `Amount: ${formatUGX(tx.powerAmount)}` : "",
  ].filter(Boolean);
  return `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
}

export function buildMtnUssdHref(meterNumber: string, amount: number): string {
  const cleanMeter = meterNumber.replace(/\D/g, "").slice(0, 11);
  const cleanAmount = Math.max(0, Math.round(amount));
  return `tel:*165*4*1*${cleanMeter}*${cleanAmount}%23`;
}

export function buildAirtelUssdHref(
  meterNumber: string,
  amount: number
): string {
  const cleanMeter = meterNumber.replace(/\D/g, "").slice(0, 11);
  const cleanAmount = Math.max(0, Math.round(amount));
  return `tel:*185*4*1*${cleanMeter}*${cleanAmount}%23`;
}

export function buildPaymentShareText(params: {
  meterNumber: string;
  label?: string;
  amount: number;
  units?: number;
  appUrl?: string;
}): string {
  const cleanMeter = params.meterNumber.replace(/\D/g, "").slice(0, 11);
  const cleanAmount = Math.max(0, Math.round(params.amount));
  const meterLine = params.label
    ? `Meter: ${params.label} (${cleanMeter})`
    : `Meter: ${cleanMeter}`;

  const lines = [
    `*Yaka Electricity Payment Request*`,
    meterLine,
    `Amount: ${formatUGX(cleanAmount)}${
      params.units ? ` (~${params.units} kWh)` : ""
    }`,
    ``,
    `Dial on your phone to pay directly:`,
    `• MTN MoMo: *165*4*1*${cleanMeter}*${cleanAmount}#`,
    `• Airtel Money: *185*4*1*${cleanMeter}*${cleanAmount}#`,
    ``,
    `Confirm the UEDCL meter owner name before entering your PIN.`,
    params.appUrl ? `Or open YakaFast: ${params.appUrl}` : "",
  ].filter((line, idx, arr) => line !== "" || (idx > 0 && arr[idx - 1] !== ""));

  return lines.join("\n").trim();
}

export function buildPaymentWhatsAppUrl(params: {
  meterNumber: string;
  label?: string;
  amount: number;
  units?: number;
  appUrl?: string;
}): string {
  return `https://wa.me/?text=${encodeURIComponent(
    buildPaymentShareText(params)
  )}`;
}
