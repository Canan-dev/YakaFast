"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Zap,
  ShieldCheck,
  Calculator,
  Copy,
  Check,
  Share2,
  Trash2,
  Plus,
  X,
  ArrowRight,
  ClipboardPaste,
  Smartphone,
  Sparkles,
  ChevronDown,
} from "lucide-react";
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
} from "firebase/firestore";
import { db, ensureAnonymousAuth, isFirebaseConfigured } from "@/lib/firebase";
import {
  buildAirtelUssdHref,
  buildMtnUssdHref,
  buildPaymentShareText,
  buildPaymentWhatsAppUrl,
  buildWhatsAppShareUrl,
  estimateUnits,
  formatUGX,
  generateExternalReference,
  isValidMeterNumber,
  parseYakaSms,
  type ParsedYakaSms,
  type SavedMeter,
  type YakaTransaction,
} from "@/lib/yaka";
import { AdSlot } from "@/components/AdSlot";
import { ChristmasSnow } from "@/components/ChristmasSnow";

type TabId = "buy" | "vault" | "estimator";

const METERS_STORAGE_KEY = "yakafast_meters";
const SAVED_TOKENS_STORAGE_KEY = "yakafast_saved_tokens";
const SNOW_STORAGE_KEY = "yakafast_christmas_snow";
const PRESET_AMOUNTS = [
  { label: "5k", value: 5000 },
  { label: "10k", value: 10000 },
  { label: "20k", value: 20000 },
  { label: "50k", value: 50000 },
];
const NICKNAME_SUGGESTIONS = ["Home", "Shop", "Church", "Mom"];

const GLASS_CARD =
  "rounded-2xl border border-white/[0.08] bg-[#111613]/70 backdrop-blur-xl shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08),0_8px_32px_rgba(0,0,0,0.45)]";

const FAST_TAB_TRANSITION = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 },
  transition: { duration: 0.15, ease: "easeOut" as const },
};

const FAST_TAP = {
  scale: 0.96,
  transition: { duration: 0.08, ease: "easeOut" as const },
};

function readStoredTokens(): YakaTransaction[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SAVED_TOKENS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function YakaFastApp() {
  const [activeTab, setActiveTab] = useState<TabId>("buy");
  const [isOnline, setIsOnline] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  const [snowEnabled, setSnowEnabled] = useState(true);

  // Buy Yaka state
  const [meterNumber, setMeterNumber] = useState("");
  const [amountInput, setAmountInput] = useState("10000");
  const [savedMeters, setSavedMeters] = useState<SavedMeter[]>([]);
  const [showSaveMeter, setShowSaveMeter] = useState(false);
  const [meterNickname, setMeterNickname] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [showCheckoutCard, setShowCheckoutCard] = useState(false);
  const [showOtherPhone, setShowOtherPhone] = useState(false);
  const [otherPhoneInput, setOtherPhoneInput] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Token Vault state
  const [firestoreTransactions, setFirestoreTransactions] = useState<
    YakaTransaction[]
  >([]);
  const [localSavedTokens, setLocalSavedTokens] = useState<YakaTransaction[]>(
    []
  );
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [rawSmsInput, setRawSmsInput] = useState("");
  const [smsError, setSmsError] = useState<string | null>(null);
  const [vaultBanner, setVaultBanner] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Clipboard Auto-Detect Toast
  const [detectedClipboardSms, setDetectedClipboardSms] =
    useState<ParsedYakaSms | null>(null);
  const dismissedTokensRef = useRef<Set<string>>(new Set());
  const shareHandledRef = useRef(false);

  // Estimator state
  const [estAmountInput, setEstAmountInput] = useState("20000");

  // Derived calculations
  const powerAmount = useMemo(() => {
    const num = Math.round(Number(amountInput.replace(/[^\d]/g, "")));
    return Number.isFinite(num) ? num : 0;
  }, [amountInput]);

  const units = useMemo(() => estimateUnits(powerAmount), [powerAmount]);
  const meterDigits = meterNumber.replace(/\D/g, "").slice(0, 11);
  const activeSavedMeter = savedMeters.find((m) => m.number === meterDigits);
  const isCurrentMeterSaved = Boolean(activeSavedMeter);
  const showInlineSaveRow =
    showSaveMeter ||
    (isValidMeterNumber(meterDigits) && !isCurrentMeterSaved);

  const estAmount = useMemo(() => {
    const num = Math.round(Number(estAmountInput.replace(/[^\d]/g, "")));
    return Number.isFinite(num) ? num : 0;
  }, [estAmountInput]);
  const estUnits = useMemo(() => estimateUnits(estAmount), [estAmount]);

  // Live preview inside the Paste SMS modal
  const parsedModalSms = useMemo(() => parseYakaSms(rawSmsInput), [rawSmsInput]);

  // Merge Firestore + localStorage tokens deduplicated by id/tokenDigits, newest first
  const succeededVaultItems = useMemo(() => {
    const byToken = new Map<string, YakaTransaction>();
    for (const item of localSavedTokens) {
      if (item.token) {
        const key = item.token.replace(/\D/g, "") || item.id;
        byToken.set(key, item);
      }
    }
    for (const item of firestoreTransactions) {
      if (item.token) {
        const key = item.token.replace(/\D/g, "") || item.id;
        const existing = byToken.get(key);
        byToken.set(key, existing ? { ...existing, ...item } : item);
      }
    }
    return Array.from(byToken.values()).sort(
      (a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0)
    );
  }, [firestoreTransactions, localSavedTokens]);

  const savedTokenDigitsSet = useMemo(() => {
    const set = new Set<string>();
    for (const item of succeededVaultItems) {
      const digits = (item.token || "").replace(/\D/g, "");
      if (digits.length === 20) set.add(digits);
    }
    return set;
  }, [succeededVaultItems]);

  const savedTokenDigitsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    savedTokenDigitsRef.current = savedTokenDigitsSet;
  }, [savedTokenDigitsSet]);

  const persistLocalToken = useCallback((tx: YakaTransaction) => {
    const digits = tx.token.replace(/\D/g, "");
    setLocalSavedTokens((prev) => {
      const filtered = prev.filter(
        (item) =>
          item.id !== tx.id &&
          (digits.length !== 20 || item.token.replace(/\D/g, "") !== digits)
      );
      const next = [tx, ...filtered].sort(
        (a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0)
      );
      try {
        window.localStorage.setItem(
          SAVED_TOKENS_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const removeLocalToken = useCallback((id: string) => {
    setLocalSavedTokens((prev) => {
      const next = prev.filter((item) => item.id !== id);
      try {
        window.localStorage.setItem(
          SAVED_TOKENS_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const showTemporaryVaultBanner = useCallback((msg: string) => {
    setVaultBanner(msg);
    setTimeout(() => {
      setVaultBanner((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const saveParsedSms = useCallback(
    async (
      parsed: ParsedYakaSms,
      source: "SMS" | "CLIPBOARD" | "SHARE"
    ): Promise<"saved" | "duplicate"> => {
      const currentStored = readStoredTokens();
      const alreadyExists =
        savedTokenDigitsRef.current.has(parsed.tokenDigits) ||
        currentStored.some(
          (item) => item.token.replace(/\D/g, "") === parsed.tokenDigits
        );

      if (alreadyExists) {
        return "duplicate";
      }

      let currentUid = uid;
      if (!currentUid && isFirebaseConfigured) {
        currentUid = await ensureAnonymousAuth().catch(() => null);
        if (currentUid) setUid(currentUid);
      }

      const effectiveMeter = parsed.meterNumber || meterDigits || "";
      const matchedMeter = savedMeters.find((m) => m.number === effectiveMeter);
      const id = generateExternalReference();

      const record: YakaTransaction = {
        id,
        uid: currentUid || "local",
        externalReference: id,
        meterNumber: effectiveMeter,
        meterNickname: matchedMeter?.nickname,
        powerAmount: parsed.powerAmount || 0,
        status: "SUCCEEDED",
        token: parsed.token,
        units: parsed.units,
        source,
        createdAt: Date.now(),
      };

      persistLocalToken(record);
      if (db && currentUid) {
        setDoc(doc(db, "transactions", id), record, { merge: true }).catch(
          () => undefined
        );
      }

      return "saved";
    },
    [meterDigits, persistLocalToken, savedMeters, uid]
  );

  // Online/offline detection
  useEffect(() => {
    setMounted(true);
    setIsOnline(navigator.onLine);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // Load saved meters and locally cached tokens from localStorage
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(METERS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setSavedMeters(parsed.slice(0, 5));
        }
      }
    } catch {
      // ignore storage errors
    }
    setLocalSavedTokens(readStoredTokens());
    try {
      const savedSnow = window.localStorage.getItem(SNOW_STORAGE_KEY);
      if (savedSnow === "off") setSnowEnabled(false);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleSnow = useCallback(() => {
    setSnowEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SNOW_STORAGE_KEY, next ? "on" : "off");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  // Silent Firebase Anonymous Auth on load (optional cloud sync)
  useEffect(() => {
    if (!isFirebaseConfigured) return;
    ensureAnonymousAuth()
      .then((userId) => {
        if (userId) setUid(userId);
      })
      .catch(() => undefined);
  }, []);

  // Real-time Token Vault subscription (with offline persistence via IndexedDB)
  useEffect(() => {
    if (!db || !uid) return;
    const q = query(
      collection(db, "transactions"),
      where("uid", "==", uid),
      orderBy("createdAt", "desc")
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: YakaTransaction[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data() as Partial<YakaTransaction>;
          if (!data.token) return;
          items.push({
            id: docSnap.id,
            uid: data.uid ?? uid,
            externalReference: data.externalReference ?? docSnap.id,
            meterNumber: data.meterNumber ?? "",
            meterNickname: data.meterNickname,
            powerAmount: Number(data.powerAmount ?? 0),
            status: "SUCCEEDED",
            token: data.token,
            units: data.units,
            source: data.source ?? "SMS",
            createdAt: Number(data.createdAt ?? Date.now()),
          });
        });
        setFirestoreTransactions(items);
      },
      () => undefined
    );
    return () => unsub();
  }, [uid]);

  // PWA Share Target: handle ?sms=... on load
  useEffect(() => {
    if (typeof window === "undefined" || shareHandledRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const sharedSms = params.get("sms");
    if (!sharedSms) return;
    shareHandledRef.current = true;

    const cleanUrl = window.location.pathname + window.location.hash;
    window.history.replaceState({}, "", cleanUrl);

    const parsed = parseYakaSms(sharedSms);
    if (parsed) {
      saveParsedSms(parsed, "SHARE").then((result) => {
        setActiveTab("vault");
        showTemporaryVaultBanner(
          result === "saved"
            ? "Token extracted and saved from shared SMS"
            : "This token is already in your Saved Tokens"
        );
      });
    } else {
      setActiveTab("vault");
      setRawSmsInput(sharedSms);
      setSmsError("No 20-digit token found in the shared text. Check below.");
      setShowPasteModal(true);
    }
  }, [saveParsedSms, showTemporaryVaultBanner]);

  // Auto-detect 20-digit Yaka token on clipboard when returning to the app
  useEffect(() => {
    if (typeof document === "undefined") return;

    const checkClipboard = async () => {
      if (document.visibilityState !== "visible") return;
      if (!navigator.clipboard?.readText) return;
      try {
        const text = await navigator.clipboard.readText();
        if (!text || text.length < 20) return;
        const parsed = parseYakaSms(text);
        if (!parsed) return;
        if (dismissedTokensRef.current.has(parsed.tokenDigits)) return;

        const currentStored = readStoredTokens();
        const exists =
          savedTokenDigitsRef.current.has(parsed.tokenDigits) ||
          currentStored.some(
            (item) => item.token.replace(/\D/g, "") === parsed.tokenDigits
          );
        if (!exists) {
          setDetectedClipboardSms(parsed);
        }
      } catch {
        // Silent fail when clipboard permission isn't granted
      }
    };

    document.addEventListener("visibilitychange", checkClipboard);
    return () => {
      document.removeEventListener("visibilitychange", checkClipboard);
    };
  }, []);

  const copyText = useCallback(async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }, []);

  const handleSaveMeter = (overrideLabel?: string) => {
    const cleanNumber = meterDigits.replace(/\D/g, "").slice(0, 11);
    if (!isValidMeterNumber(cleanNumber)) {
      setFormError("Enter an 11-digit meter number before saving.");
      return;
    }
    const finalLabel = (overrideLabel ?? meterNickname).trim() || "Home";

    setSavedMeters((prev) => {
      let existing: SavedMeter[] = prev;
      try {
        const raw = window.localStorage.getItem(METERS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            existing = parsed;
          }
        }
      } catch {
        // fallback to React state
      }

      const filtered = existing.filter((m) => m.number !== cleanNumber);
      const updated = [
        { nickname: finalLabel, number: cleanNumber },
        ...filtered,
      ].slice(0, 5);

      try {
        window.localStorage.setItem(
          METERS_STORAGE_KEY,
          JSON.stringify(updated)
        );
      } catch {
        // ignore storage errors
      }
      return updated;
    });

    setMeterNickname("");
    setShowSaveMeter(false);
    setFormError(null);
  };

  const handleRemoveSavedMeter = (targetNumber: string) => {
    setSavedMeters((prev) => {
      const updated = prev.filter((m) => m.number !== targetNumber);
      try {
        window.localStorage.setItem(
          METERS_STORAGE_KEY,
          JSON.stringify(updated)
        );
      } catch {
        // ignore storage errors
      }
      return updated;
    });
  };

  const handleBuyToken = async () => {
    setFormError(null);

    if (!isValidMeterNumber(meterDigits)) {
      setFormError("Enter a valid 11-digit Yaka meter number.");
      setShowCheckoutCard(false);
      return;
    }
    if (powerAmount < 5000) {
      setFormError("Minimum power amount is UGX 5,000.");
      setShowCheckoutCard(false);
      return;
    }

    // Automatically copy meterNumber to clipboard as a backup
    try {
      await navigator.clipboard.writeText(meterDigits);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = meterDigits;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }

    setShowCheckoutCard(true);
  };

  const handlePasteYakaSmsClick = async () => {
    setSmsError(null);
    if (!navigator.clipboard?.readText) {
      setRawSmsInput("");
      setShowPasteModal(true);
      return;
    }

    try {
      const clipText = await navigator.clipboard.readText();
      const parsed = parseYakaSms(clipText);
      // ONLY auto-fill the textarea if clipboard actually matches a 20-digit Yaka token
      setRawSmsInput(parsed ? clipText.trim() : "");
    } catch {
      // Clipboard permission blocked — open clean empty box
      setRawSmsInput("");
    }
    setShowPasteModal(true);
  };

  const handlePasteInsideModal = async () => {
    setSmsError(null);
    if (!navigator.clipboard?.readText) {
      setSmsError("Long-press inside the box to paste your Yaka SMS.");
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText?.trim()) {
        setSmsError("Your clipboard is empty. Copy your Yaka SMS first.");
        return;
      }
      setRawSmsInput(clipText.trim());
    } catch {
      setSmsError("Clipboard access blocked. Long-press the box to paste.");
    }
  };

  const buildOtherPhoneInstructions = useCallback(() => {
    const meterLabel = activeSavedMeter?.nickname
      ? `${activeSavedMeter.nickname} (${meterDigits})`
      : meterDigits;
    return [
      "Yaka Payment Request",
      `Meter: ${meterLabel}`,
      `Amount: ${formatUGX(powerAmount)}`,
      "",
      "MTN MoMo: Dial *165*4*1#",
      "Airtel Money: Dial *185*4*1#",
      "",
      "1. Select 1) UEDCL Light",
      `2. Enter meter ${meterDigits} & amount ${powerAmount}`,
      "3. Verify the official UEDCL owner name & enter your PIN",
    ].join("\n");
  }, [activeSavedMeter?.nickname, meterDigits, powerAmount]);

  const formatUgWhatsAppPhone = (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    if (!digits) return "";
    if (digits.startsWith("0") && digits.length === 10) {
      return `256${digits.slice(1)}`;
    }
    if (digits.startsWith("7") && digits.length === 9) {
      return `256${digits}`;
    }
    return digits;
  };

  const handleSendOtherPhoneWhatsApp = async () => {
    const text = buildOtherPhoneInstructions();
    const formattedPhone = formatUgWhatsAppPhone(otherPhoneInput);
    const waUrl = formattedPhone
      ? `https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;

    if (!formattedPhone && typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({
          title: "Yaka Electricity Payment",
          text,
        });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === "AbortError") return;
      }
    }

    window.open(waUrl, "_blank", "noopener,noreferrer");
  };

  const handleCopyOtherPhoneSms = async () => {
    await copyText(buildOtherPhoneInstructions(), "other-phone-sms");
  };

  const handleSaveManualSms = async () => {
    setSmsError(null);
    const parsed = parseYakaSms(rawSmsInput);
    if (!parsed) {
      setSmsError(
        "Paste a message containing a 20-digit Yaka token (e.g. 1234-5678-9012-3456-7890)."
      );
      return;
    }

    const result = await saveParsedSms(parsed, "SMS");
    setRawSmsInput("");
    setShowPasteModal(false);
    showTemporaryVaultBanner(
      result === "saved"
        ? "Token extracted and saved offline"
        : "This token is already in your Saved Tokens"
    );
  };

  const handleSaveDetectedToast = async () => {
    if (!detectedClipboardSms) return;
    const sms = detectedClipboardSms;
    setDetectedClipboardSms(null);
    const result = await saveParsedSms(sms, "CLIPBOARD");
    setActiveTab("vault");
    showTemporaryVaultBanner(
      result === "saved"
        ? "New token saved permanently to your vault"
        : "This token is already in your Saved Tokens"
    );
  };

  const handleDeleteToken = async (item: YakaTransaction) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    setConfirmDeleteId(null);
    removeLocalToken(item.id);
    setFirestoreTransactions((prev) => prev.filter((t) => t.id !== item.id));
    if (db) {
      try {
        await deleteDoc(doc(db, "transactions", item.id));
      } catch {
        // Firestore offline cache queues deletion automatically
      }
    }
  };

  return (
    <div className="relative min-h-dvh overflow-x-clip bg-[#070908] text-[#F4F7F5]">
      <ChristmasSnow enabled={snowEnabled} />

      {/* Subtle ambient emerald radial glow behind the top of the screen */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[440px] bg-[radial-gradient(ellipse_at_top,rgba(0,210,106,0.12),transparent_60%)]"
      />

      {/* Floating Auto-Detect Clipboard Token Toast */}
      <AnimatePresence>
        {detectedClipboardSms && (
          <motion.div
            initial={{ opacity: 0, y: -24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -24 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed left-1/2 top-3 z-50 w-[94%] max-w-2xl -translate-x-1/2 rounded-2xl border border-[#00D26A]/45 bg-[#0B140F]/95 px-3.5 py-2.5 backdrop-blur-2xl shadow-[0_12px_36px_rgba(0,0,0,0.65),0_0_24px_rgba(0,210,106,0.2)]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Sparkles className="h-4 w-4 shrink-0 text-[#00D26A]" />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-[#F4F7F5]">
                    New Yaka Token Detected!
                  </p>
                  <p className="truncate font-mono text-[11px] text-[#00D26A]">
                    {detectedClipboardSms.token}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <motion.button
                  whileTap={FAST_TAP}
                  type="button"
                  onClick={handleSaveDetectedToast}
                  className="rounded-xl bg-[#00D26A] px-3 py-1.5 text-[12px] font-bold text-[#050A07] transition hover:bg-[#00B85C]"
                >
                  Save Now
                </motion.button>
                <button
                  type="button"
                  onClick={() => {
                    dismissedTokensRef.current.add(
                      detectedClipboardSms.tokenDigits
                    );
                    setDetectedClipboardSms(null);
                  }}
                  className="rounded-lg p-1 text-[#9AA8A0] hover:text-[#F4F7F5]"
                  aria-label="Dismiss detected token"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="relative mx-auto flex min-h-[100dvh] w-full max-w-4xl flex-col justify-between px-4 pb-24 sm:px-6">
        {/* Sticky Liquid Glass Header */}
        <header className="sticky top-0 z-30 -mx-4 flex items-center justify-between border-b border-white/[0.08] bg-[#0B0E0C]/80 px-4 py-3 backdrop-blur-2xl shadow-[inset_0_-1px_0_0_rgba(255,255,255,0.04)] sm:-mx-6 sm:px-6">
          <div className="flex items-center gap-2.5">
            <img
              src="/logo-icon.png"
              alt="YakaFast"
              width={36}
              height={36}
              style={{ width: 36, height: 36 }}
              className="w-9 h-9 object-cover rounded-full shadow-[0_0_16px_rgba(0,210,106,0.28)]"
            />
            <div className="leading-tight">
              <div className="text-[18px] font-bold tracking-tight text-[#F4F7F5]">
                YakaFast
              </div>
              <div className="text-[11px] font-medium text-[#B8D6C6]/90">
                🎄 Merry Christmas • Fast Yaka
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleSnow}
              aria-label={snowEnabled ? "Turn off snowfall" : "Turn on snowfall"}
              title={snowEnabled ? "Turn off snow" : "Turn on snow"}
              className={`flex h-7 w-7 items-center justify-center rounded-full border text-[13px] transition ${
                snowEnabled
                  ? "border-[#A8F5CC]/35 bg-[#00D26A]/15 opacity-100"
                  : "border-white/[0.08] bg-[#111613]/70 opacity-50 hover:opacity-80"
              }`}
            >
              ❄️
            </button>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00D26A]/25 bg-[#00D26A]/10 px-3 py-1 text-[12px] font-medium text-[#00D26A]">
              {isOnline ? (
                <>
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00D26A]" />
                  Fast &amp; Safe
                </>
              ) : (
                <>⚡ Offline Ready</>
              )}
            </span>
          </div>
        </header>

        {/* Main Content Area with Fast 150ms GPU Transitions */}
        <main className="flex flex-1 flex-col pb-4 pt-4">
          <AnimatePresence mode="wait">
            {/* ==================== TAB 1: BUY YAKA ==================== */}
            {activeTab === "buy" && (
              <motion.div
                key="tab-buy"
                {...FAST_TAB_TRANSITION}
                className="flex flex-1 flex-col justify-between gap-4"
              >
                <div className="space-y-4">
                {/* Meter Details Card */}
                <section className={`${GLASS_CARD} p-4`}>
                  <div className="mb-2.5 flex items-center justify-between">
                    <label
                      htmlFor="meter-input"
                      className="text-[15px] font-semibold text-[#F4F7F5]"
                    >
                      Meter details
                    </label>
                    <span
                      className={`font-mono text-[13px] font-semibold ${
                        meterDigits.length === 11
                          ? "text-[#00D26A]"
                          : "text-[#9AA8A0]"
                      }`}
                    >
                      {meterDigits.length}/11
                    </span>
                  </div>

                  {/* Horizontal scrollable row of up to 5 saved meter chips */}
                  <div className="no-scrollbar mb-3 flex items-center gap-2 overflow-x-auto pb-0.5">
                    {savedMeters.map((m) => {
                      const selected = meterDigits === m.number;
                      return (
                        <motion.div
                          key={m.number}
                          whileTap={FAST_TAP}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium backdrop-blur-md transition ${
                            selected
                              ? "border-[#00D26A]/70 bg-[#00D26A]/15 text-[#00D26A] shadow-[0_0_12px_rgba(0,210,106,0.18)]"
                              : "border-white/[0.08] bg-[#0B0E0C]/75 text-[#F4F7F5]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setMeterNumber(m.number);
                              setShowSaveMeter(false);
                              setShowCheckoutCard(false);
                              setFormError(null);
                            }}
                            className="flex items-center gap-1 whitespace-nowrap"
                          >
                            <span>{m.nickname}</span>
                            <span className="font-mono text-[12px] opacity-75">
                              · {m.number.slice(-4)}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveSavedMeter(m.number)}
                            className="ml-0.5 text-[#9AA8A0] hover:text-[#F4F7F5]"
                            aria-label={`Remove ${m.nickname}`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </motion.div>
                      );
                    })}

                    <motion.button
                      whileTap={FAST_TAP}
                      type="button"
                      onClick={() => setShowSaveMeter((v) => !v)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-[#00D26A]/45 bg-[#00D26A]/10 px-3 py-1.5 text-[13px] font-medium whitespace-nowrap text-[#00D26A] transition hover:bg-[#00D26A]/15"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Save
                    </motion.button>
                  </div>

                  <input
                    id="meter-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={11}
                    value={meterDigits}
                    onChange={(e) => {
                      setMeterNumber(
                        e.target.value.replace(/\D/g, "").slice(0, 11)
                      );
                      setShowCheckoutCard(false);
                      setFormError(null);
                    }}
                    placeholder="Enter 11-digit Yaka meter"
                    className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 px-3.5 py-3 font-mono text-[16px] font-semibold tracking-wider text-[#F4F7F5] placeholder:font-sans placeholder:text-[15px] placeholder:font-normal placeholder:tracking-normal placeholder:text-[#9AA8A0]/60 outline-none transition focus:border-[#00D26A] focus:shadow-[0_0_0_3px_rgba(0,210,106,0.12)]"
                  />

                  {/* Inline Quick-Save Meter Row */}
                  {showInlineSaveRow && (
                    <div className="mt-3 space-y-2.5 rounded-xl border border-white/[0.08] bg-[#0B0E0C]/80 p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {NICKNAME_SUGGESTIONS.map((name) => (
                          <motion.button
                            key={name}
                            whileTap={FAST_TAP}
                            type="button"
                            onClick={() => setMeterNickname(name)}
                            className={`rounded-full border px-3 py-1 text-[13px] font-medium transition ${
                              meterNickname === name
                                ? "border-[#00D26A] bg-[#00D26A]/15 text-[#00D26A]"
                                : "border-white/[0.08] bg-[#111613]/80 text-[#9AA8A0] hover:text-[#F4F7F5]"
                            }`}
                          >
                            {name}
                          </motion.button>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={meterNickname}
                          onChange={(e) => setMeterNickname(e.target.value)}
                          placeholder="Custom label"
                          maxLength={16}
                          className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-[#111613]/80 px-3 py-2 text-[14px] font-medium text-[#F4F7F5] placeholder:text-[#9AA8A0]/60 outline-none focus:border-[#00D26A]"
                        />
                        <motion.button
                          whileTap={FAST_TAP}
                          type="button"
                          onClick={() => handleSaveMeter()}
                          className="shrink-0 rounded-xl bg-[#00D26A] px-3.5 py-2 text-[13px] font-semibold text-[#050A07] transition hover:bg-[#00B85C]"
                        >
                          Save Meter
                        </motion.button>
                      </div>
                    </div>
                  )}
                </section>

                {/* Amount Selection Card */}
                <section className={`${GLASS_CARD} p-4`}>
                  <div className="mb-2.5 flex items-center justify-between">
                    <label
                      htmlFor="amount-input"
                      className="text-[15px] font-semibold text-[#F4F7F5]"
                    >
                      Amount (UGX)
                    </label>
                    <span className="text-[13px] font-medium text-[#9AA8A0]">
                      Min 5,000
                    </span>
                  </div>

                  <div className="mb-3 grid grid-cols-4 gap-2">
                    {PRESET_AMOUNTS.map((preset) => {
                      const active = powerAmount === preset.value;
                      return (
                        <motion.button
                          key={preset.value}
                          whileTap={FAST_TAP}
                          type="button"
                          onClick={() => {
                            setAmountInput(String(preset.value));
                            setShowCheckoutCard(false);
                            setFormError(null);
                          }}
                          className={`rounded-xl border py-2.5 text-[14px] font-semibold transition ${
                            active
                              ? "border-[#00D26A]/80 bg-[#00D26A]/15 text-[#00D26A] shadow-[inset_0_1px_0_0_rgba(0,210,106,0.25),0_0_16px_rgba(0,210,106,0.16)]"
                              : "border-white/[0.08] bg-[#0B0E0C]/75 text-[#F4F7F5] hover:border-[#00D26A]/40"
                          }`}
                        >
                          {preset.label}
                        </motion.button>
                      );
                    })}
                  </div>

                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-[#9AA8A0]">
                      UGX
                    </span>
                    <input
                      id="amount-input"
                      type="number"
                      inputMode="numeric"
                      min={5000}
                      step={500}
                      value={amountInput}
                      onChange={(e) => {
                        setAmountInput(e.target.value);
                        setShowCheckoutCard(false);
                        setFormError(null);
                      }}
                      placeholder="10000"
                      className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 py-3 pl-13 pr-3.5 font-mono text-[16px] font-semibold text-[#F4F7F5] outline-none transition focus:border-[#00D26A] focus:shadow-[0_0_0_3px_rgba(0,210,106,0.12)]"
                    />
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-white/[0.08] pt-2.5 text-[13px]">
                    <span className="font-medium text-[#9AA8A0]">
                      Estimated Units
                    </span>
                    <span className="font-mono font-semibold text-[#00D26A]">
                      ~{units} kWh
                    </span>
                  </div>
                </section>

                {/* Inline Validation Message */}
                {formError && (
                  <p className="rounded-xl border border-white/[0.08] bg-[#111613]/80 px-3.5 py-2.5 text-[13px] font-medium text-[#F4F7F5] backdrop-blur-xl">
                    {formError}
                  </p>
                )}

                {/* Primary Buy Token Button */}
                <motion.button
                  whileTap={FAST_TAP}
                  type="button"
                  onClick={handleBuyToken}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#00D26A] py-3.5 text-[16px] font-bold text-[#050A07] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.35),0_10px_28px_rgba(0,210,106,0.28)] transition hover:bg-[#00B85C]"
                >
                  <Zap className="h-4 w-4" />
                  Buy Token
                </motion.button>

                {/* Choose Mobile Money Direct Checkout Card */}
                <AnimatePresence>
                  {showCheckoutCard && isValidMeterNumber(meterDigits) && (
                    <motion.section
                      initial={{ opacity: 0, y: 10, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.18, ease: "easeOut" }}
                      className={`${GLASS_CARD} border-[#00D26A]/35 p-4`}
                    >
                      <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-[15px] font-semibold text-[#F4F7F5]">
                          Choose Mobile Money
                        </h2>
                        <button
                          type="button"
                          onClick={() => setShowCheckoutCard(false)}
                          className="rounded-lg p-1 text-[#9AA8A0] hover:text-[#F4F7F5]"
                          aria-label="Close payment options"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mb-3.5 inline-flex w-full items-center gap-1.5 rounded-xl border border-[#00D26A]/30 bg-[#00D26A]/10 px-3 py-2 text-[13px] font-semibold text-[#00D26A]">
                        <Check className="h-4 w-4 shrink-0" />
                        <span className="truncate">
                          Ready for {activeSavedMeter?.nickname || "Meter"} (
                          <span className="font-mono">{meterDigits}</span>) •{" "}
                          {formatUGX(powerAmount)}
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        <motion.a
                          whileTap={FAST_TAP}
                          href="tel:*165*4*1%23"
                          onClick={() => copyText(meterDigits, "meter-copy")}
                          className="flex w-full items-center justify-between rounded-xl border border-[#FFCC00]/45 bg-[#FFCC00]/10 px-4 py-3.5 text-[15px] font-bold text-[#F4F7F5] shadow-[0_6px_18px_rgba(255,204,0,0.08)] transition hover:border-[#FFCC00]/75 hover:bg-[#FFCC00]/15"
                        >
                          <span className="flex items-center gap-3">
                            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#FFCC00]/50 bg-[#FFCC00]/20 text-[#FFCC00]">
                              <Smartphone className="h-4 w-4" />
                            </span>
                            Pay with MTN MoMo
                          </span>
                          <ArrowRight className="h-4 w-4 text-[#FFCC00]" />
                        </motion.a>

                        <motion.a
                          whileTap={FAST_TAP}
                          href="tel:*185*4*1%23"
                          onClick={() => copyText(meterDigits, "meter-copy")}
                          className="flex w-full items-center justify-between rounded-xl border border-[#FF3B30]/45 bg-[#FF3B30]/10 px-4 py-3.5 text-[15px] font-bold text-[#F4F7F5] shadow-[0_6px_18px_rgba(255,59,48,0.08)] transition hover:border-[#FF3B30]/75 hover:bg-[#FF3B30]/15"
                        >
                          <span className="flex items-center gap-3">
                            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[#FF3B30]/50 bg-[#FF3B30]/20 text-[#FF5E57]">
                              <Smartphone className="h-4 w-4" />
                            </span>
                            Pay with Airtel Money
                          </span>
                          <ArrowRight className="h-4 w-4 text-[#FF5E57]" />
                        </motion.a>

                        {/* Expandable Money on Another Phone toggle */}
                        <div className="pt-0.5">
                          <motion.button
                            whileTap={FAST_TAP}
                            type="button"
                            onClick={() => setShowOtherPhone((v) => !v)}
                            className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#0B0E0C]/70 px-3.5 py-2.5 text-[12px] font-semibold text-[#B8D6C6] transition hover:border-[#00D26A]/35 hover:text-[#F4F7F5]"
                          >
                            <span className="flex items-center gap-1.5">
                              <Share2 className="h-3.5 w-3.5 text-[#00D26A]" />
                              Money is on another phone?
                            </span>
                            <ChevronDown
                              className={`h-4 w-4 text-[#9AA8A0] transition-transform ${
                                showOtherPhone ? "rotate-180" : ""
                              }`}
                            />
                          </motion.button>

                          <AnimatePresence>
                            {showOtherPhone && (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: "auto" }}
                                exit={{ opacity: 0, height: 0 }}
                                transition={{ duration: 0.16, ease: "easeOut" }}
                                className="overflow-hidden"
                              >
                                <div className="mt-2.5 space-y-2.5 rounded-xl border border-white/[0.08] bg-[#0B0E0C]/80 p-3">
                                  <div>
                                    <label
                                      htmlFor="other-phone-input"
                                      className="mb-1 block text-[11px] font-medium text-[#9AA8A0]"
                                    >
                                      Recipient phone number (optional)
                                    </label>
                                    <input
                                      id="other-phone-input"
                                      type="tel"
                                      inputMode="tel"
                                      value={otherPhoneInput}
                                      onChange={(e) =>
                                        setOtherPhoneInput(e.target.value)
                                      }
                                      placeholder="077... / 075..."
                                      className="w-full rounded-lg border border-white/[0.08] bg-[#111613]/85 px-3 py-2 font-mono text-[13px] font-medium text-[#F4F7F5] placeholder:font-sans placeholder:text-[#9AA8A0]/55 outline-none focus:border-[#00D26A]"
                                    />
                                  </div>

                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    <motion.button
                                      whileTap={FAST_TAP}
                                      type="button"
                                      onClick={handleSendOtherPhoneWhatsApp}
                                      className="flex items-center justify-center gap-1.5 rounded-xl bg-[#00D26A] px-3 py-2.5 text-[12px] font-bold text-[#050A07] transition hover:bg-[#00B85C]"
                                    >
                                      <Share2 className="h-3.5 w-3.5 shrink-0" />
                                      Send Payment Instructions via WhatsApp
                                    </motion.button>

                                    <motion.button
                                      whileTap={FAST_TAP}
                                      type="button"
                                      onClick={handleCopyOtherPhoneSms}
                                      className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#111613]/90 px-3 py-2.5 text-[12px] font-semibold text-[#F4F7F5] transition hover:border-[#00D26A]/50"
                                    >
                                      {copiedId === "other-phone-sms" ? (
                                        <>
                                          <Check className="h-3.5 w-3.5 shrink-0 text-[#00D26A]" />
                                          Copied for SMS!
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="h-3.5 w-3.5 shrink-0 text-[#00D26A]" />
                                          Copy Instructions for SMS
                                        </>
                                      )}
                                    </motion.button>
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      </div>

                      <div className="mt-3.5 space-y-1 border-t border-white/[0.08] pt-3 text-[12px] font-medium text-[#9AA8A0]">
                        <p>1. Select 1) UEDCL Light</p>
                        <p>
                          2. Paste your copied meter (
                          <span className="font-mono text-[#F4F7F5]">
                            {meterDigits}
                          </span>
                          ) &amp; enter {formatUGX(powerAmount)}
                        </p>
                        <p>
                          3. Verify the official UEDCL owner name &amp; enter
                          your PIN
                        </p>
                      </div>
                    </motion.section>
                  )}
                </AnimatePresence>
                </div>

                {/* 2-Column Liquid Glass Quick-Action Strip */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {/* Card 1: Last Saved Token */}
                  <div className={`${GLASS_CARD} flex flex-col justify-between p-4`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#F4F7F5]">
                        Last Saved Token
                      </span>
                      {succeededVaultItems[0] ? (
                        <motion.button
                          whileTap={FAST_TAP}
                          type="button"
                          onClick={() =>
                            copyText(
                              succeededVaultItems[0].token,
                              `quick-${succeededVaultItems[0].id}`
                            )
                          }
                          aria-label="Copy last saved token"
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0B0E0C]/80 text-[#00D26A] transition hover:border-[#00D26A]/50 hover:bg-[#00D26A]/10"
                        >
                          {copiedId === `quick-${succeededVaultItems[0].id}` ? (
                            <Check className="h-4 w-4" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </motion.button>
                      ) : null}
                    </div>

                    {succeededVaultItems[0] ? (
                      <div className="mt-2 min-w-0">
                        <p className="truncate font-mono text-[14px] font-bold tracking-wide text-[#00D26A]">
                          {succeededVaultItems[0].token}
                        </p>
                        <p className="mt-0.5 truncate text-[12px] font-medium text-[#9AA8A0]">
                          {succeededVaultItems[0].meterNickname ||
                            (succeededVaultItems[0].meterNumber
                              ? `Meter · ${succeededVaultItems[0].meterNumber.slice(-4)}`
                              : "Saved offline")}
                          {succeededVaultItems[0].units
                            ? ` • ~${succeededVaultItems[0].units} kWh`
                            : ""}
                        </p>
                      </div>
                    ) : (
                      <div className="mt-2">
                        <p className="text-[12px] font-medium text-[#9AA8A0]">
                          No tokens saved yet — tap{" "}
                          <button
                            type="button"
                            onClick={handlePasteYakaSmsClick}
                            className="inline-flex items-center gap-1 font-semibold text-[#00D26A] transition hover:underline"
                          >
                            + Paste Yaka SMS
                          </button>
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Card 2: Offline USSD Ready */}
                  <div className={`${GLASS_CARD} flex flex-col justify-between p-4`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#F4F7F5]">
                        Offline USSD Ready
                      </span>
                      <ShieldCheck className="h-4 w-4 shrink-0 text-[#00D26A]" />
                    </div>
                    <p className="mt-2 text-[12px] font-medium leading-snug text-[#9AA8A0]">
                      Works with 0 MB data • MTN MoMo &amp; Airtel Money direct checkout
                    </p>
                  </div>
                </div>
              </motion.div>
            )}

            {/* ==================== TAB 2: TOKEN VAULT ==================== */}
            {activeTab === "vault" && (
              <motion.div
                key="tab-vault"
                {...FAST_TAB_TRANSITION}
                className="space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h1 className="text-[15px] font-semibold text-[#F4F7F5]">
                      Saved Tokens
                    </h1>
                    <p className="text-[13px] font-medium text-[#9AA8A0]">
                      Always available, even offline
                    </p>
                  </div>
                  <motion.button
                    whileTap={FAST_TAP}
                    type="button"
                    onClick={handlePasteYakaSmsClick}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#00D26A] px-3.5 py-2.5 text-[13px] font-bold text-[#050A07] shadow-[0_6px_18px_rgba(0,210,106,0.24)] transition hover:bg-[#00B85C]"
                  >
                    <ClipboardPaste className="h-4 w-4" />+ Paste Yaka SMS
                  </motion.button>
                </div>

                {/* Inline feedback banner after pasting/sharing */}
                <AnimatePresence>
                  {vaultBanner && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      className="flex items-center gap-2 rounded-xl border border-[#00D26A]/35 bg-[#00D26A]/10 px-3.5 py-2.5 text-[13px] font-semibold text-[#00D26A]"
                    >
                      <Check className="h-4 w-4 shrink-0" />
                      <span>{vaultBanner}</span>
                    </motion.div>
                  )}
                </AnimatePresence>

                {succeededVaultItems.length === 0 ? (
                  <div className={`${GLASS_CARD} px-5 py-10 text-center`}>
                    <ShieldCheck className="mx-auto h-7 w-7 text-[#9AA8A0]/70" />
                    <p className="mt-2.5 text-[15px] font-semibold text-[#F4F7F5]">
                      No tokens saved yet
                    </p>
                    <p className="mt-1 text-[13px] font-medium text-[#9AA8A0]">
                      Copy your Yaka SMS and tap + Paste Yaka SMS, or share it
                      straight to YakaFast.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {succeededVaultItems.map((item) => (
                      <article
                        key={item.id}
                        className={`relative ${GLASS_CARD} p-4`}
                      >
                        <motion.button
                          whileTap={FAST_TAP}
                          type="button"
                          onClick={() => handleDeleteToken(item)}
                          className={`absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium transition ${
                            confirmDeleteId === item.id
                              ? "border border-white/[0.1] bg-[#1E2923] text-[#F4F7F5]"
                              : "text-[#9AA8A0] hover:text-[#F4F7F5]"
                          }`}
                          aria-label="Delete token"
                        >
                          <Trash2 className="h-4 w-4" />
                          {confirmDeleteId === item.id && "Confirm"}
                        </motion.button>

                        <div className="pr-16">
                          <p className="text-[13px] font-medium text-[#9AA8A0]">
                            {item.meterNumber
                              ? item.meterNickname
                                ? `${item.meterNickname} · ${item.meterNumber}`
                                : `Meter ${item.meterNumber}`
                              : "Yaka Token"}
                          </p>
                          <p className="mt-1 font-mono text-[16px] font-bold tracking-wider text-[#F4F7F5]">
                            {item.token}
                          </p>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[13px] font-medium text-[#9AA8A0]">
                          {item.powerAmount > 0 && (
                            <span className="font-mono">
                              {formatUGX(item.powerAmount)}
                            </span>
                          )}
                          {item.units ? (
                            <span className="font-semibold text-[#00D26A]">
                              ~{item.units} kWh
                            </span>
                          ) : null}
                          <span>
                            {mounted
                              ? new Date(item.createdAt).toLocaleDateString(
                                  "en-UG",
                                  {
                                    day: "numeric",
                                    month: "short",
                                  }
                                )
                              : ""}
                          </span>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2">
                          <motion.button
                            whileTap={FAST_TAP}
                            type="button"
                            onClick={() => copyText(item.token, item.id)}
                            className="flex items-center justify-center gap-1.5 rounded-xl bg-[#00D26A] py-2.5 text-[13px] font-semibold text-[#050A07] shadow-[0_4px_14px_rgba(0,210,106,0.22)] transition hover:bg-[#00B85C]"
                          >
                            {copiedId === item.id ? (
                              <>
                                <Check className="h-4 w-4" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-4 w-4" />
                                Copy token
                              </>
                            )}
                          </motion.button>
                          <motion.a
                            whileTap={FAST_TAP}
                            href={buildWhatsAppShareUrl({
                              meterNumber: item.meterNumber,
                              token: item.token,
                              units: item.units,
                              powerAmount: item.powerAmount,
                            })}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0E0C]/80 py-2.5 text-[13px] font-semibold text-[#F4F7F5] transition hover:border-[#00D26A]/50"
                          >
                            <Share2 className="h-4 w-4" />
                            WhatsApp
                          </motion.a>
                        </div>
                      </article>
                    ))}
                  </div>
                )}

                <AdSlot slotId="saved-tokens" />
              </motion.div>
            )}

            {/* ==================== TAB 3: ESTIMATOR ==================== */}
            {activeTab === "estimator" && (
              <motion.div
                key="tab-estimator"
                {...FAST_TAB_TRANSITION}
                className="space-y-4"
              >
                <section className={`${GLASS_CARD} p-4`}>
                  <h1 className="text-[15px] font-semibold text-[#F4F7F5]">
                    Units Estimator
                  </h1>
                  <p className="mt-0.5 text-[13px] font-medium text-[#9AA8A0]">
                    Convert UGX to estimated Yaka kWh units (~UGX 805/kWh)
                  </p>

                  <div className="mt-4 grid grid-cols-4 gap-2">
                    {PRESET_AMOUNTS.map((preset) => {
                      const active = estAmount === preset.value;
                      return (
                        <motion.button
                          key={preset.value}
                          whileTap={FAST_TAP}
                          type="button"
                          onClick={() => setEstAmountInput(String(preset.value))}
                          className={`rounded-xl border py-2.5 text-[14px] font-semibold transition ${
                            active
                              ? "border-[#00D26A]/80 bg-[#00D26A]/15 text-[#00D26A] shadow-[inset_0_1px_0_0_rgba(0,210,106,0.25),0_0_16px_rgba(0,210,106,0.16)]"
                              : "border-white/[0.08] bg-[#0B0E0C]/75 text-[#F4F7F5] hover:border-[#00D26A]/40"
                          }`}
                        >
                          {preset.label}
                        </motion.button>
                      );
                    })}
                  </div>

                  <div className="relative mt-3">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-[#9AA8A0]">
                      UGX
                    </span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={5000}
                      step={500}
                      value={estAmountInput}
                      onChange={(e) => setEstAmountInput(e.target.value)}
                      placeholder="20000"
                      className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 py-3 pl-13 pr-3.5 font-mono text-[16px] font-semibold text-[#F4F7F5] outline-none transition focus:border-[#00D26A] focus:shadow-[0_0_0_3px_rgba(0,210,106,0.12)]"
                    />
                  </div>
                </section>

                <section className={`${GLASS_CARD} p-5 text-center`}>
                  <p className="text-[13px] font-medium text-[#9AA8A0]">
                    Estimated Units
                  </p>
                  <p className="mt-1 font-mono text-4xl font-bold text-[#00D26A] drop-shadow-[0_0_18px_rgba(0,210,106,0.25)]">
                    ~{estUnits}
                    <span className="ml-1.5 text-lg font-semibold text-[#9AA8A0]">
                      kWh
                    </span>
                  </p>

                  <div className="mt-4 space-y-2 border-t border-white/[0.08] pt-3 text-[13px]">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[#9AA8A0]">
                        Power Value
                      </span>
                      <span className="font-mono font-semibold text-[#F4F7F5]">
                        {formatUGX(estAmount)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[#9AA8A0]">
                        Approx. Tariff
                      </span>
                      <span className="font-mono font-semibold text-[#F4F7F5]">
                        UGX 805 / kWh
                      </span>
                    </div>
                  </div>
                </section>

                <motion.button
                  whileTap={FAST_TAP}
                  type="button"
                  onClick={() => {
                    setAmountInput(String(Math.max(5000, estAmount || 5000)));
                    setShowCheckoutCard(false);
                    setActiveTab("buy");
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#00D26A] py-3.5 text-[16px] font-bold text-[#050A07] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.35),0_10px_28px_rgba(0,210,106,0.28)] transition hover:bg-[#00B85C]"
                >
                  Buy These Units Now
                  <ArrowRight className="h-4 w-4" />
                </motion.button>

                <AdSlot slotId="units" />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* Compact Floating Liquid Glass Bottom Nav Pill */}
        <nav className="fixed bottom-4 left-1/2 z-30 w-[92%] max-w-[460px] -translate-x-1/2 rounded-full border border-white/10 bg-[#111613]/75 px-2 py-1.5 backdrop-blur-2xl shadow-[0_12px_40px_rgba(0,0,0,0.65),inset_0_1px_0_0_rgba(255,255,255,0.1)]">
          <div className="grid grid-cols-3 gap-1">
            {[
              { id: "buy" as TabId, label: "Buy Yaka", Icon: Zap },
              { id: "vault" as TabId, label: "Saved Tokens", Icon: ShieldCheck },
              { id: "estimator" as TabId, label: "Units", Icon: Calculator },
            ].map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setActiveTab(id);
                  }}
                  className={`relative flex flex-col items-center gap-0.5 rounded-full px-3 py-1.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? "text-[#00D26A]"
                      : "text-[#9AA8A0] hover:text-[#F4F7F5]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="navPill"
                      transition={{ duration: 0.18, ease: "easeOut" }}
                      className="absolute inset-0 rounded-full border border-[#00D26A]/25 bg-[#00D26A]/15 shadow-[0_0_16px_rgba(0,210,106,0.22)]"
                    />
                  )}
                  <Icon className="relative z-10 h-[18px] w-[18px]" />
                  <span className="relative z-10">{label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Clean Paste Yaka SMS Fallback Modal */}
        <AnimatePresence>
          {showPasteModal && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
            >
              <motion.div
                initial={{ opacity: 0, y: 12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                transition={{ duration: 0.15, ease: "easeOut" }}
                className={`w-full max-w-lg ${GLASS_CARD} p-5`}
              >
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-[15px] font-semibold text-[#F4F7F5]">
                    Paste Yaka SMS
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setShowPasteModal(false);
                      setSmsError(null);
                    }}
                    className="rounded-lg p-1 text-[#9AA8A0] hover:text-[#F4F7F5]"
                    aria-label="Close modal"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <p className="mb-2.5 text-[12px] font-medium text-[#9AA8A0]">
                  Paste the full SMS message — we automatically pull out the
                  20-digit token, meter number, amount, and units.
                </p>

                <div className="relative">
                  <textarea
                    rows={5}
                    value={rawSmsInput}
                    onChange={(e) => {
                      setRawSmsInput(e.target.value);
                      setSmsError(null);
                    }}
                    placeholder="Paste your MTN or Airtel Yaka SMS here..."
                    className="scrollbar-none w-full resize-none rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 p-4 pb-12 text-[14px] font-normal leading-relaxed text-[#F4F7F5] placeholder:text-[#9AA8A0]/55 outline-none transition focus:border-[#00D26A]"
                  />
                  <button
                    type="button"
                    onClick={handlePasteInsideModal}
                    className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#111613]/90 px-2.5 py-1.5 text-[11px] font-semibold text-[#B8D6C6] backdrop-blur-md transition hover:border-[#00D26A]/45 hover:text-[#00D26A]"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                    Paste from Clipboard
                  </button>
                </div>

                {/* Live Regex Extraction Preview */}
                {parsedModalSms && (
                  <div className="mt-3 space-y-1 rounded-xl border border-[#00D26A]/30 bg-[#00D26A]/10 p-3 text-[12px]">
                    <p className="font-semibold text-[#00D26A]">
                      ✓ Ready to save
                    </p>
                    <p className="font-mono font-bold text-[#F4F7F5]">
                      {parsedModalSms.token}
                    </p>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[#9AA8A0]">
                      {parsedModalSms.meterNumber && (
                        <span>Meter: {parsedModalSms.meterNumber}</span>
                      )}
                      {parsedModalSms.units ? (
                        <span>~{parsedModalSms.units} kWh</span>
                      ) : null}
                      {parsedModalSms.powerAmount > 0 && (
                        <span>{formatUGX(parsedModalSms.powerAmount)}</span>
                      )}
                    </div>
                  </div>
                )}

                {smsError && (
                  <p className="mt-2.5 text-[12px] font-medium text-[#FF5E57]">
                    {smsError}
                  </p>
                )}

                <motion.button
                  whileTap={FAST_TAP}
                  type="button"
                  onClick={handleSaveManualSms}
                  className="mt-3.5 w-full rounded-xl bg-[#00D26A] py-2.5 text-[14px] font-bold text-[#050A07] shadow-[0_6px_18px_rgba(0,210,106,0.25)] transition hover:bg-[#00B85C]"
                >
                  Save Token
                </motion.button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
