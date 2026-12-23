export function getSsentezoConfig() {
  const baseUrl = (process.env.SSENTEZO_BASE_URL || "").replace(/\/+$/, "");
  const apiUser = process.env.SSENTEZO_API_USER || "";
  const apiKey = process.env.SSENTEZO_API_KEY || "";

  const isConfigured = Boolean(baseUrl && apiUser && apiKey);
  const authHeader = isConfigured
    ? `Basic ${Buffer.from(`${apiUser}:${apiKey}`).toString("base64")}`
    : "";

  return { baseUrl, apiUser, apiKey, isConfigured, authHeader };
}

export function getCallbackUrl(requestUrl: string): string {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/+$/, "");
  if (appUrl) {
    return `${appUrl}/api/webhook/ssentezo`;
  }
  try {
    const parsed = new URL(requestUrl);
    return `${parsed.origin}/api/webhook/ssentezo`;
  } catch {
    return "";
  }
}
