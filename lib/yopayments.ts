import { estimateUnits, formatTokenGroups } from "@/lib/yaka";

export interface YoConfig {
  apiUrl: string;
  apiUsername: string;
  apiPassword: string;
  utilityCode: string;
  demoMode: boolean;
  isConfigured: boolean;
}

export interface YoValidateResult {
  valid: boolean;
  ownerName?: string;
  error?: string;
  statusCode?: string;
}

export interface YoPayUtilityResult {
  success: boolean;
  token?: string;
  units?: number;
  transactionReference?: string;
  transactionStatus?: string;
  error?: string;
}

export function getYoConfig(): YoConfig {
  const apiUrl = (
    process.env.YO_API_URL || "https://paymentsapi1.yo.co.ug/ybs/task.php"
  ).trim();
  const apiUsername = (process.env.YO_API_USERNAME || "").trim();
  const apiPassword = (process.env.YO_API_PASSWORD || "").trim();
  const utilityCode = (process.env.YO_UTILITY_CODE || "UEDCL").trim();
  const demoMode = process.env.SSENTEZO_DEMO_MODE === "true";

  const isConfigured = Boolean(apiUsername && apiPassword && !demoMode);

  return {
    apiUrl,
    apiUsername,
    apiPassword,
    utilityCode,
    demoMode,
    isConfigured,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractXmlTag(xml: string, tagName: string): string | undefined {
  const regex = new RegExp(
    `<${tagName}[^>]*>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))\\s*</${tagName}>`,
    "i"
  );
  const match = xml.match(regex);
  if (!match) return undefined;
  const raw = match[1] !== undefined ? match[1] : match[2];
  const value = unescapeXml(raw).trim();
  return value || undefined;
}

function extractFirstTag(xml: string, tagNames: string[]): string | undefined {
  for (const tag of tagNames) {
    const value = extractXmlTag(xml, tag);
    if (value) return value;
  }
  return undefined;
}

function extract20DigitToken(text?: string): string | undefined {
  if (!text) return undefined;
  const match = text.match(/\b(\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4})\b/);
  if (!match) return undefined;
  return formatTokenGroups(match[1]);
}

async function sendYoXmlRequest(
  apiUrl: string,
  xmlBody: string
): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch(apiUrl, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml",
      "Content-Transfer-Encoding": "text",
    },
    body: xmlBody,
    signal: AbortSignal.timeout(25000),
  });

  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

export async function validateYakaMeter(
  meterNumber: string
): Promise<YoValidateResult> {
  const config = getYoConfig();
  if (!config.isConfigured) {
    return { valid: false, error: "Yo! Payments API is not configured." };
  }

  const cleanMeter = meterNumber.replace(/\D/g, "");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<AutoCreate>
  <Request>
    <APIUsername>${escapeXml(config.apiUsername)}</APIUsername>
    <APIPassword>${escapeXml(config.apiPassword)}</APIPassword>
    <Method>acvalidate</Method>
    <UtilityCode>${escapeXml(config.utilityCode)}</UtilityCode>
    <AccountReference>${escapeXml(cleanMeter)}</AccountReference>
  </Request>
</AutoCreate>`;

  const res = await sendYoXmlRequest(config.apiUrl, xml);
  if (!res.ok) {
    console.error("[yopayments] acvalidate HTTP error:", res.status, res.text);
    return {
      valid: false,
      error: "Unable to reach Yo! Payments meter validation service.",
    };
  }

  const status = (extractXmlTag(res.text, "Status") || "").toUpperCase();
  const statusCode = extractXmlTag(res.text, "StatusCode");
  const statusMessage = extractFirstTag(res.text, [
    "StatusMessage",
    "ErrorMessage",
  ]);

  if (status !== "OK" && statusCode !== "0") {
    return {
      valid: false,
      statusCode,
      error: statusMessage || "Meter number not found.",
    };
  }

  const ownerName = extractFirstTag(res.text, [
    "CustomerName",
    "AccountName",
    "AccountHolder",
    "FullName",
    "Name",
  ]);

  if (!ownerName) {
    return {
      valid: false,
      statusCode,
      error: statusMessage || "Could not retrieve meter owner name.",
    };
  }

  return {
    valid: true,
    ownerName: ownerName.toUpperCase(),
    statusCode,
  };
}

export async function payYakaUtility(params: {
  meterNumber: string;
  amount: number;
  externalReference: string;
  narrative?: string;
}): Promise<YoPayUtilityResult> {
  const config = getYoConfig();
  if (!config.isConfigured) {
    return { success: false, error: "Yo! Payments API is not configured." };
  }

  const cleanMeter = params.meterNumber.replace(/\D/g, "");
  const amount = Math.round(params.amount);
  const narrative =
    params.narrative || `YakaFast electricity token for meter ${cleanMeter}`;

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<AutoCreate>
  <Request>
    <APIUsername>${escapeXml(config.apiUsername)}</APIUsername>
    <APIPassword>${escapeXml(config.apiPassword)}</APIPassword>
    <Method>acpayutility</Method>
    <UtilityCode>${escapeXml(config.utilityCode)}</UtilityCode>
    <AccountReference>${escapeXml(cleanMeter)}</AccountReference>
    <Amount>${escapeXml(String(amount))}</Amount>
    <Currency>UGX</Currency>
    <ExternalReference>${escapeXml(params.externalReference)}</ExternalReference>
    <Narrative>${escapeXml(narrative)}</Narrative>
  </Request>
</AutoCreate>`;

  const res = await sendYoXmlRequest(config.apiUrl, xml);
  if (!res.ok) {
    console.error("[yopayments] acpayutility HTTP error:", res.status, res.text);
    return {
      success: false,
      error: "Unable to reach Yo! Payments utility service.",
    };
  }

  const status = (extractXmlTag(res.text, "Status") || "").toUpperCase();
  const statusCode = extractXmlTag(res.text, "StatusCode");
  const transactionStatus = (
    extractXmlTag(res.text, "TransactionStatus") || ""
  ).toUpperCase();
  const transactionReference = extractFirstTag(res.text, [
    "TransactionReference",
    "MNOTransactionReferenceId",
    "InternalReference",
  ]);
  const statusMessage = extractFirstTag(res.text, [
    "StatusMessage",
    "ErrorMessage",
  ]);

  const apiOk = status === "OK" || statusCode === "0";
  const txFailed =
    transactionStatus === "FAILED" || transactionStatus === "REJECTED";

  if (!apiOk || txFailed) {
    return {
      success: false,
      transactionReference,
      transactionStatus,
      error: statusMessage || "Utility payment was not completed.",
    };
  }

  const rawToken = extractFirstTag(res.text, [
    "UtilityToken",
    "ElectricityToken",
    "Token",
    "ReceiptToken",
    "Pin",
  ]);
  const token =
    extract20DigitToken(rawToken) ||
    (rawToken ? formatTokenGroups(rawToken) : undefined) ||
    extract20DigitToken(statusMessage) ||
    extract20DigitToken(res.text);

  if (!token) {
    return {
      success: false,
      transactionReference,
      transactionStatus,
      error:
        statusMessage ||
        "Payment accepted but no 20-digit electricity token was returned.",
    };
  }

  const rawUnits = extractFirstTag(res.text, [
    "UtilityUnits",
    "Units",
    "Kwh",
  ]);
  const parsedUnits = rawUnits ? Number(rawUnits) : NaN;
  const units = Number.isFinite(parsedUnits)
    ? parsedUnits
    : estimateUnits(amount);

  return {
    success: true,
    token,
    units,
    transactionReference,
    transactionStatus: transactionStatus || "SUCCEEDED",
  };
}
