export type NetworkProvider = "MTN" | "AIRTEL" | null;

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
  ownerName?: string;
  powerAmount: number;
  serviceFee: number;
  totalAmount: number;
  payerPhone: string;
  network?: NetworkProvider;
  status: "PENDING" | "SUCCEEDED" | "FAILED";
  token?: string;
  units?: number;
  source?: "MOMO" | "SMS";
  createdAt: number;
}

export function calculateServiceFee(powerAmount: number): number {
  if (!Number.isFinite(powerAmount) || powerAmount <= 0) return 0;
  return powerAmount <= 10000
    ? 800
    : Math.max(1000, Math.round(powerAmount * 0.045));
}

export function estimateUnits(powerAmount: number): number {
  if (!Number.isFinite(powerAmount) || powerAmount <= 0) return 0;
  return Math.round((powerAmount / 805) * 10) / 10;
}

export function formatUGX(amount: number): string {
  return `UGX ${Math.round(amount).toLocaleString("en-UG")}`;
}

export function normalizeUgPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("07")) {
    return `256${digits.slice(1)}`;
  }
  if (digits.length === 12 && digits.startsWith("2567")) {
    return digits;
  }
  if (digits.length === 9 && digits.startsWith("7")) {
    return `256${digits}`;
  }
  return null;
}

export function detectNetwork(raw: string): NetworkProvider {
  const digits = raw.replace(/\D/g, "");
  let local = "";
  if (digits.startsWith("256")) {
    local = digits.slice(3);
  } else if (digits.startsWith("0")) {
    local = digits.slice(1);
  } else {
    local = digits;
  }

  if (local.length < 2) return null;
  const prefix = local.slice(0, 2);

  if (["76", "77", "78", "39"].includes(prefix)) return "MTN";
  if (["70", "74", "75", "20"].includes(prefix)) return "AIRTEL";
  return null;
}

export function isValidMeterNumber(raw: string): boolean {
  return /^\d{11}$/.test(raw.replace(/\D/g, ""));
}

export function formatTokenGroups(token: string): string {
  const digits = token.replace(/\D/g, "").slice(0, 20);
  return digits.replace(/(\d{4})(?=\d)/g, "$1-");
}

export function generateExternalReference(): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `YF-${ts}-${rand}`;
}

export function generateYakaToken(meterNumber: string, powerAmount: number): {
  token: string;
  units: number;
  meterNumber: string;
  powerAmount: number;
} {
  // TODO: Plug in live Yaka biller API here
  const groups: string[] = [];
  for (let i = 0; i < 5; i++) {
    const part = Math.floor(1000 + Math.random() * 9000).toString();
    groups.push(part);
  }
  return {
    token: groups.join("-"),
    units: Math.round((powerAmount / 805) * 10) / 10,
    meterNumber,
    powerAmount,
  };
}

export function buildWhatsAppShareUrl(tx: {
  meterNumber: string;
  token: string;
  units?: number;
  powerAmount: number;
}): string {
  const lines = [
    `*YakaFast Electricity Token*`,
    `Meter: ${tx.meterNumber}`,
    `Token: ${tx.token}`,
    tx.units ? `Units: ~${tx.units} kWh` : "",
    `Amount: ${formatUGX(tx.powerAmount)}`,
  ].filter(Boolean);
  return `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
}
