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
  Loader2,
  Phone,
  ArrowRight,
} from "lucide-react";
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { db, ensureAnonymousAuth, isFirebaseConfigured } from "@/lib/firebase";
import {
  buildWhatsAppShareUrl,
  calculateServiceFee,
  detectNetwork,
  estimateUnits,
  formatTokenGroups,
  formatUGX,
  generateExternalReference,
  isValidMeterNumber,
  normalizeUgPhone,
  type SavedMeter,
  type YakaTransaction,
} from "@/lib/yaka";

type TabId = "buy" | "vault" | "estimator";

const METERS_STORAGE_KEY = "yakafast_meters";
const SAVED_TOKENS_STORAGE_KEY = "yakafast_saved_tokens";
const PRESET_AMOUNTS = [
  { label: "5k", value: 5000 },
  { label: "10k", value: 10000 },
  { label: "20k", value: 20000 },
  { label: "50k", value: 50000 },
];
const NICKNAME_SUGGESTIONS = ["Home", "Church", "Shop", "Mom"];
const SMS_GATEWAY_NUMBER = process.env.NEXT_PUBLIC_SMS_GATEWAY_NUMBER || "";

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

export default function YakaFastApp() {
  const [activeTab, setActiveTab] = useState<TabId>("buy");
  const [isOnline, setIsOnline] = useState(true);
  const [mounted, setMounted] = useState(false);
  const [uid, setUid] = useState<string | null>(null);

  // Buy Yaka state
  const [meterNumber, setMeterNumber] = useState("");
  const [amountInput, setAmountInput] = useState("10000");
  const [payerPhone, setPayerPhone] = useState("");
  const [savedMeters, setSavedMeters] = useState<SavedMeter[]>([]);
  const [showSaveMeter, setShowSaveMeter] = useState(false);
  const [meterNickname, setMeterNickname] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // Transaction / Modal state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingTx, setPendingTx] = useState<YakaTransaction | null>(null);
  const [completedTx, setCompletedTx] = useState<YakaTransaction | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [ussdNotice, setUssdNotice] = useState<string | null>(null);

  // Meter verification state
  const [verifyingMeter, setVerifyingMeter] = useState(false);
  const [verifiedOwner, setVerifiedOwner] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // Token Vault state
  const [firestoreTransactions, setFirestoreTransactions] = useState<
    YakaTransaction[]
  >([]);
  const [localSavedTokens, setLocalSavedTokens] = useState<YakaTransaction[]>(
    []
  );
  const [showSmsModal, setShowSmsModal] = useState(false);
  const [smsTokenInput, setSmsTokenInput] = useState("");
  const [smsMeterInput, setSmsMeterInput] = useState("");
  const [smsAmountInput, setSmsAmountInput] = useState("");
  const [smsError, setSmsError] = useState<string | null>(null);
  const [savingSms, setSavingSms] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Estimator state
  const [estAmountInput, setEstAmountInput] = useState("20000");

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const snapshotUnsubRef = useRef<(() => void) | null>(null);

  // Derived calculations
  const powerAmount = useMemo(() => {
    const num = Math.round(Number(amountInput.replace(/[^\d]/g, "")));
    return Number.isFinite(num) ? num : 0;
  }, [amountInput]);

  const serviceFee = useMemo(
    () => (powerAmount >= 5000 ? calculateServiceFee(powerAmount) : 0),
    [powerAmount]
  );
  const totalAmount = powerAmount + serviceFee;
  const units = useMemo(() => estimateUnits(powerAmount), [powerAmount]);
  const detectedNetwork = useMemo(() => detectNetwork(payerPhone), [payerPhone]);
  const meterDigits = meterNumber.replace(/\D/g, "").slice(0, 11);
  const isCurrentMeterSaved = savedMeters.some((m) => m.number === meterDigits);
  const showInlineSaveRow =
    showSaveMeter ||
    (isValidMeterNumber(meterDigits) && !isCurrentMeterSaved);

  const estAmount = useMemo(() => {
    const num = Math.round(Number(estAmountInput.replace(/[^\d]/g, "")));
    return Number.isFinite(num) ? num : 0;
  }, [estAmountInput]);
  const estUnits = useMemo(() => estimateUnits(estAmount), [estAmount]);
  const estFee = useMemo(
    () => (estAmount >= 5000 ? calculateServiceFee(estAmount) : 0),
    [estAmount]
  );

  // Online/offline detection (only read navigator.onLine after mount)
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
          setSavedMeters(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
    try {
      const rawTokens = window.localStorage.getItem(SAVED_TOKENS_STORAGE_KEY);
      if (rawTokens) {
        const parsed = JSON.parse(rawTokens);
        if (Array.isArray(parsed)) {
          setLocalSavedTokens(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const persistLocalToken = useCallback((tx: YakaTransaction) => {
    setLocalSavedTokens((prev) => {
      const filtered = prev.filter((item) => item.id !== tx.id);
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

  // Automatically verify Yaka meter owner whenever 11 digits are entered
  useEffect(() => {
    if (meterDigits.length !== 11) {
      setVerifyingMeter(false);
      setVerifiedOwner(null);
      setVerifyError(null);
      return;
    }

    if (!navigator.onLine) {
      setVerifyingMeter(false);
      setVerifiedOwner(null);
      setVerifyError(null);
      return;
    }

    let cancelled = false;
    setVerifyingMeter(true);
    setVerifiedOwner(null);
    setVerifyError(null);

    fetch("/api/verify-meter", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meterNumber: meterDigits }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data.valid && data.ownerName) {
          setVerifiedOwner(String(data.ownerName));
        } else {
          setVerifyError(data.error || "Could not verify meter name.");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setVerifyError(null);
        }
      })
      .finally(() => {
        if (!cancelled) setVerifyingMeter(false);
      });

    return () => {
      cancelled = true;
    };
  }, [meterDigits]);

  // Silent Firebase Anonymous Auth on load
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
          items.push({
            id: docSnap.id,
            uid: data.uid ?? uid,
            externalReference: data.externalReference ?? docSnap.id,
            meterNumber: data.meterNumber ?? "",
            meterNickname: data.meterNickname,
            ownerName: data.ownerName,
            powerAmount: Number(data.powerAmount ?? 0),
            serviceFee: Number(data.serviceFee ?? 0),
            totalAmount: Number(data.totalAmount ?? 0),
            payerPhone: data.payerPhone ?? "",
            network: data.network ?? null,
            status: data.status ?? "PENDING",
            token: data.token,
            units: data.units,
            source: data.source ?? "MOMO",
            createdAt: Number(data.createdAt ?? Date.now()),
          });
        });
        setFirestoreTransactions(items);
      },
      () => undefined
    );
    return () => unsub();
  }, [uid]);

  const clearActiveListeners = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (snapshotUnsubRef.current) {
      snapshotUnsubRef.current();
      snapshotUnsubRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearActiveListeners();
  }, [clearActiveListeners]);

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
          if (Array.isArray(parsed) && parsed.length >= prev.length) {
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

  const handleUssdFallback = async (code: string, label: string) => {
    if (isValidMeterNumber(meterDigits)) {
      await copyText(meterDigits, "ussd-meter");
      setUssdNotice(`Meter copied. Dial ${code} (${label})`);
    } else {
      setUssdNotice(`Opening ${code} (${label})`);
    }
    setTimeout(() => setUssdNotice(null), 3500);
    const encoded = code.replace("#", "%23");
    window.location.href = `tel:${encoded}`;
  };

  const handleBuyToken = async () => {
    setFormError(null);
    setPaymentMessage(null);

    if (!isValidMeterNumber(meterDigits)) {
      setFormError("Enter a valid 11-digit Yaka meter number.");
      return;
    }
    if (powerAmount < 5000) {
      setFormError("Minimum power amount is UGX 5,000.");
      return;
    }

    // Zero Data Mode: launch pre-filled native SMS app
    if (!navigator.onLine) {
      const normalized = payerPhone.trim()
        ? normalizeUgPhone(payerPhone) || payerPhone.replace(/\D/g, "")
        : "";
      const body = `YAKA%20${meterDigits}%20${powerAmount}${
        normalized ? `%20${normalized}` : ""
      }`;
      window.location.href = `sms:${SMS_GATEWAY_NUMBER}?body=${body}`;
      return;
    }

    const normalizedPhone = normalizeUgPhone(payerPhone);
    if (!normalizedPhone) {
      setFormError("Enter a valid MTN or Airtel Mobile Money number.");
      return;
    }

    clearActiveListeners();
    setIsSubmitting(true);
    setCompletedTx(null);

    const externalReference = generateExternalReference();
    const matchedMeter = savedMeters.find((m) => m.number === meterDigits);
    let currentUid = uid;
    if (!currentUid && isFirebaseConfigured) {
      currentUid = await ensureAnonymousAuth().catch(() => null);
      if (currentUid) setUid(currentUid);
    }

    const draftTx: YakaTransaction = {
      id: externalReference,
      uid: currentUid || "local",
      externalReference,
      meterNumber: meterDigits,
      meterNickname: matchedMeter?.nickname,
      ownerName: verifiedOwner || undefined,
      powerAmount,
      serviceFee,
      totalAmount,
      payerPhone: normalizedPhone,
      network: detectedNetwork,
      status: "PENDING",
      units,
      source: "MOMO",
      createdAt: Date.now(),
    };

    if (db && currentUid) {
      setDoc(doc(db, "transactions", externalReference), draftTx).catch(
        () => undefined
      );
    }

    try {
      const res = await fetch("/api/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          externalReference,
          meterNumber: meterDigits,
          powerAmount,
          payerPhone: normalizedPhone,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        if (db && currentUid) {
          updateDoc(doc(db, "transactions", externalReference), {
            status: "FAILED",
          }).catch(() => undefined);
        }
        setFormError(data.error || "Could not start Mobile Money payment.");
        setIsSubmitting(false);
        return;
      }

      setPendingTx(draftTx);
      setPaymentMessage("Enter your Mobile Money PIN on your phone");
      setIsSubmitting(false);

      if (db && currentUid) {
        snapshotUnsubRef.current = onSnapshot(
          doc(db, "transactions", externalReference),
          (snap) => {
            if (!snap.exists()) return;
            const d = snap.data() as YakaTransaction;
            if (d.status === "SUCCEEDED" && d.token) {
              clearActiveListeners();
              const finished: YakaTransaction = {
                ...draftTx,
                ...d,
                id: snap.id,
                ownerName: d.ownerName || draftTx.ownerName,
              };
              persistLocalToken(finished);
              setPendingTx(null);
              setPaymentMessage(null);
              setCompletedTx(finished);
            } else if (d.status === "FAILED") {
              clearActiveListeners();
              setPendingTx(null);
              setPaymentMessage(null);
              setFormError("Payment was cancelled or failed. Try again.");
            }
          }
        );
      }

      let attempts = 0;
      pollTimerRef.current = setInterval(async () => {
        attempts += 1;
        if (attempts > 40) {
          clearActiveListeners();
          setPendingTx(null);
          setPaymentMessage(null);
          setFormError(
            "Timed out waiting for PIN confirmation. Check Saved Tokens shortly."
          );
          return;
        }
        try {
          const statusRes = await fetch("/api/status", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              externalReference,
              meterNumber: meterDigits,
              powerAmount,
            }),
          });
          const statusData = await statusRes.json();

          if (statusData.status === "SUCCEEDED" && statusData.token) {
            clearActiveListeners();
            const finished: YakaTransaction = {
              ...draftTx,
              status: "SUCCEEDED",
              token: statusData.token,
              units: statusData.units ?? units,
            };
            // Save immediately to localStorage AND Firestore
            persistLocalToken(finished);
            if (db && currentUid) {
              setDoc(doc(db, "transactions", externalReference), finished, {
                merge: true,
              }).catch(() => undefined);
            }
            setPendingTx(null);
            setPaymentMessage(null);
            setCompletedTx(finished);
          } else if (statusData.status === "FAILED") {
            clearActiveListeners();
            if (db && currentUid) {
              updateDoc(doc(db, "transactions", externalReference), {
                status: "FAILED",
              }).catch(() => undefined);
            }
            setPendingTx(null);
            setPaymentMessage(null);
            setFormError(
              statusData.reason || "Transaction was not completed."
            );
          }
        } catch {
          // keep polling quietly
        }
      }, 3500);
    } catch {
      setFormError("Could not reach payment server. Check your connection.");
      setIsSubmitting(false);
    }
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

  const handleSaveSmsToken = async () => {
    setSmsError(null);
    const formattedToken = formatTokenGroups(smsTokenInput);
    const tokenDigits = formattedToken.replace(/\D/g, "");
    const cleanMeter = smsMeterInput.replace(/\D/g, "").slice(0, 11);
    const amt = Math.round(Number(smsAmountInput.replace(/[^\d]/g, ""))) || 0;

    if (tokenDigits.length !== 20) {
      setSmsError("Enter all 20 digits of the Yaka token.");
      return;
    }
    if (!isValidMeterNumber(cleanMeter)) {
      setSmsError("Enter a valid 11-digit meter number.");
      return;
    }

    setSavingSms(true);
    let currentUid = uid;
    if (!currentUid && isFirebaseConfigured) {
      currentUid = await ensureAnonymousAuth().catch(() => null);
      if (currentUid) setUid(currentUid);
    }

    const id = generateExternalReference();
    const record: YakaTransaction = {
      id,
      uid: currentUid || "local",
      externalReference: id,
      meterNumber: cleanMeter,
      powerAmount: amt,
      serviceFee: amt > 0 ? calculateServiceFee(amt) : 0,
      totalAmount: amt > 0 ? amt + calculateServiceFee(amt) : 0,
      payerPhone: "",
      status: "SUCCEEDED",
      token: formattedToken,
      units: amt > 0 ? estimateUnits(amt) : undefined,
      source: "SMS",
      createdAt: Date.now(),
    };

    persistLocalToken(record);
    if (db && currentUid) {
      await setDoc(doc(db, "transactions", id), record, { merge: true }).catch(
        () => undefined
      );
    }

    setSmsTokenInput("");
    setSmsMeterInput("");
    setSmsAmountInput("");
    setSavingSms(false);
    setShowSmsModal(false);
  };

  // Merge Firestore + localStorage tokens deduplicated by id, newest first
  const succeededVaultItems = useMemo(() => {
    const map = new Map<string, YakaTransaction>();
    for (const item of localSavedTokens) {
      if (item.status === "SUCCEEDED" && item.token) {
        map.set(item.id, item);
      }
    }
    for (const item of firestoreTransactions) {
      if (item.status === "SUCCEEDED" && item.token) {
        const existing = map.get(item.id);
        map.set(item.id, existing ? { ...existing, ...item } : item);
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0)
    );
  }, [firestoreTransactions, localSavedTokens]);

  return (
    <div className="relative min-h-dvh overflow-x-clip bg-[#070908] text-[#F4F7F5]">
      {/* Subtle ambient emerald radial glow behind the top of the screen */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[440px] bg-[radial-gradient(ellipse_at_top,rgba(0,210,106,0.12),transparent_60%)]"
      />

      <div className="relative mx-auto flex min-h-dvh max-w-md flex-col">
        {/* Sticky Liquid Glass Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/[0.08] bg-[#0B0E0C]/80 px-4 py-3 backdrop-blur-2xl shadow-[inset_0_-1px_0_0_rgba(255,255,255,0.04)]">
          <div className="flex items-center gap-2.5">
            <img
              src="/logo-icon.png"
              alt="YakaFast"
              className="h-9 w-9 rounded-full object-cover shadow-[0_0_16px_rgba(0,210,106,0.28)]"
            />
            <div className="leading-tight">
              <div className="text-[18px] font-bold tracking-tight text-[#F4F7F5]">
                YakaFast
              </div>
              <div className="text-[11px] font-medium text-[#8A9990]">
                Instant Yaka Tokens
              </div>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00D26A]/25 bg-[#00D26A]/10 px-3 py-1 text-[12px] font-medium text-[#00D26A]">
            {isOnline ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-[#00D26A]" />
                Fast &amp; Safe
              </>
            ) : (
              <>⚡ No Data Mode</>
            )}
          </span>
        </header>

        {/* Main Content Area with Fast 150ms GPU Transitions */}
        <main className="flex-1 px-4 pb-28 pt-4">
          <AnimatePresence mode="wait">
            {/* ==================== TAB 1: BUY YAKA ==================== */}
            {activeTab === "buy" && (
              <motion.div
                key="tab-buy"
                {...FAST_TAB_TRANSITION}
                className="space-y-4"
              >
                {completedTx && completedTx.token ? (
                  <div className={`${GLASS_CARD} border-[#00D26A]/35 p-5`}>
                    <div className="mb-3 flex items-center justify-between">
                      <div className="flex items-center gap-2 text-[#00D26A]">
                        <Check className="h-5 w-5" />
                        <span className="text-[15px] font-semibold">
                          Token Ready
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCompletedTx(null)}
                        className="rounded-lg p-1 text-[#9AA8A0] transition hover:text-[#F4F7F5]"
                        aria-label="New purchase"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    <p className="text-[13px] font-medium text-[#9AA8A0]">
                      20-Digit Yaka Token
                    </p>
                    <div className="mt-1.5 rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 px-3 py-4 text-center font-mono text-[18px] font-bold tracking-wider text-[#F4F7F5]">
                      {completedTx.token}
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 text-[13px]">
                      <div className="rounded-xl border border-white/[0.08] bg-[#0B0E0C]/80 p-3">
                        <p className="font-medium text-[#9AA8A0]">Meter</p>
                        <p className="mt-0.5 font-mono font-semibold tracking-wider text-[#F4F7F5]">
                          {completedTx.meterNumber}
                        </p>
                        {completedTx.ownerName && (
                          <p className="mt-0.5 text-[12px] font-medium text-[#00D26A]">
                            {completedTx.ownerName}
                          </p>
                        )}
                      </div>
                      <div className="rounded-xl border border-white/[0.08] bg-[#0B0E0C]/80 p-3">
                        <p className="font-medium text-[#9AA8A0]">Units</p>
                        <p className="mt-0.5 font-semibold text-[#00D26A]">
                          ~
                          {completedTx.units ??
                            estimateUnits(completedTx.powerAmount)}{" "}
                          kWh
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2.5">
                      <motion.button
                        whileTap={FAST_TAP}
                        type="button"
                        onClick={() => copyText(completedTx.token!, "receipt")}
                        className="flex items-center justify-center gap-2 rounded-xl bg-[#00D26A] py-3 text-[14px] font-semibold text-[#050A07] shadow-[0_6px_20px_rgba(0,210,106,0.28)] transition hover:bg-[#00B85C]"
                      >
                        {copiedId === "receipt" ? (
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
                          meterNumber: completedTx.meterNumber,
                          token: completedTx.token,
                          units: completedTx.units,
                          powerAmount: completedTx.powerAmount,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0E0C]/80 py-3 text-[14px] font-semibold text-[#F4F7F5] transition hover:border-[#00D26A]/50"
                      >
                        <Share2 className="h-4 w-4" />
                        Share (WhatsApp)
                      </motion.a>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Meter Details Card (Saved Meters always visible at top) */}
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

                      {/* Always-visible Saved Meters Row (horizontal scrollable) */}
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
                          setFormError(null);
                        }}
                        placeholder="Enter 11-digit Yaka meter"
                        className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 px-3.5 py-3 font-mono text-[16px] font-semibold tracking-wider text-[#F4F7F5] placeholder:font-sans placeholder:text-[15px] placeholder:font-normal placeholder:tracking-normal placeholder:text-[#9AA8A0]/60 outline-none transition focus:border-[#00D26A] focus:shadow-[0_0_0_3px_rgba(0,210,106,0.12)]"
                      />

                      {/* Verified Meter Owner Badge */}
                      {verifyingMeter && (
                        <div className="mt-2.5 flex items-center gap-2 text-[13px] font-medium text-[#9AA8A0]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00D26A]" />
                          Checking meter name...
                        </div>
                      )}
                      {!verifyingMeter && verifiedOwner && (
                        <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-[#00D26A]/30 bg-[#00D26A]/10 px-3 py-1 text-[13px] font-semibold text-[#00D26A]">
                          <Check className="h-3.5 w-3.5" />
                          <span>
                            {(() => {
                              const saved = savedMeters.find(
                                (m) => m.number === meterDigits
                              );
                              return saved
                                ? `${saved.nickname} • ${verifiedOwner}`
                                : `Meter Owner: ${verifiedOwner}`;
                            })()}
                          </span>
                        </div>
                      )}
                      {!verifyingMeter && verifyError && (
                        <p className="mt-2 text-[12px] font-medium text-[#9AA8A0]">
                          {verifyError}
                        </p>
                      )}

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
                            setFormError(null);
                          }}
                          placeholder="10000"
                          className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 py-3 pl-13 pr-3.5 font-mono text-[16px] font-semibold text-[#F4F7F5] outline-none transition focus:border-[#00D26A] focus:shadow-[0_0_0_3px_rgba(0,210,106,0.12)]"
                        />
                      </div>
                    </section>

                    {/* Breakdown Card */}
                    <section className={`${GLASS_CARD} p-4`}>
                      <div className="space-y-2.5 text-[13px]">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[#9AA8A0]">
                            Estimated Units
                          </span>
                          <span className="font-semibold text-[#00D26A]">
                            ~{units} kWh
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[#9AA8A0]">
                            Power Value
                          </span>
                          <span className="font-mono font-semibold text-[#F4F7F5]">
                            {formatUGX(powerAmount)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[#9AA8A0]">
                            Service Fee
                          </span>
                          <span className="font-mono font-semibold text-[#F4F7F5]">
                            {formatUGX(serviceFee)}
                          </span>
                        </div>
                        <div className="my-1 border-t border-white/[0.08]" />
                        <div className="flex items-center justify-between text-[15px] font-semibold">
                          <span className="text-[#F4F7F5]">Total to Pay</span>
                          <span className="font-mono text-[#F4F7F5]">
                            {formatUGX(totalAmount)}
                          </span>
                        </div>
                      </div>
                    </section>

                    {/* Mobile Money Payer Phone Card */}
                    <section className={`${GLASS_CARD} p-4`}>
                      <div className="mb-2.5 flex items-center justify-between">
                        <label
                          htmlFor="phone-input"
                          className="text-[15px] font-semibold text-[#F4F7F5]"
                        >
                          Mobile Money number
                        </label>
                        {detectedNetwork && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[12px] font-bold tracking-wide ${
                              detectedNetwork === "MTN"
                                ? "bg-[#FFCC00]/15 text-[#FFCC00]"
                                : "bg-[#FF3B30]/15 text-[#FF5E57]"
                            }`}
                          >
                            {detectedNetwork}
                          </span>
                        )}
                      </div>
                      <div className="relative">
                        <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9AA8A0]" />
                        <input
                          id="phone-input"
                          type="tel"
                          inputMode="tel"
                          value={payerPhone}
                          onChange={(e) => {
                            setPayerPhone(e.target.value);
                            setFormError(null);
                          }}
                          placeholder="0772 123 456 or +2567..."
                          className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 py-3 pl-10 pr-3.5 font-mono text-[16px] font-semibold text-[#F4F7F5] placeholder:font-sans placeholder:text-[15px] placeholder:font-normal placeholder:text-[#9AA8A0]/60 outline-none transition focus:border-[#00D26A] focus:shadow-[0_0_0_3px_rgba(0,210,106,0.12)]"
                        />
                      </div>
                    </section>

                    {/* Pending PIN Prompt Status */}
                    {pendingTx && paymentMessage && (
                      <div className="flex items-center gap-3 rounded-2xl border border-[#00D26A]/35 bg-[#00D26A]/10 px-4 py-3.5 text-[14px] text-[#F4F7F5] backdrop-blur-xl shadow-[0_0_24px_rgba(0,210,106,0.15)]">
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#00D26A]" />
                        <p className="font-semibold text-[#00D26A]">
                          {paymentMessage}
                        </p>
                      </div>
                    )}

                    {/* Inline Validation Message */}
                    {formError && (
                      <p className="rounded-xl border border-white/[0.08] bg-[#111613]/80 px-3.5 py-2.5 text-[13px] font-medium text-[#F4F7F5] backdrop-blur-xl">
                        {formError}
                      </p>
                    )}

                    {/* Primary Button — always "Buy Token" */}
                    <motion.button
                      whileTap={FAST_TAP}
                      type="button"
                      onClick={handleBuyToken}
                      disabled={isSubmitting || Boolean(pendingTx)}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#00D26A] py-3.5 text-[16px] font-bold text-[#050A07] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.35),0_10px_28px_rgba(0,210,106,0.28)] transition hover:bg-[#00B85C] disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {(isSubmitting || pendingTx) && (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      )}
                      Buy Token
                    </motion.button>

                    {/* Subtle Zero Data Secondary USSD Links */}
                    {!isOnline && (
                      <div className="pt-1 text-center text-[13px] font-medium text-[#9AA8A0]">
                        <span>Or dial USSD (copies meter): </span>
                        <button
                          type="button"
                          onClick={() => handleUssdFallback("*165#", "MTN")}
                          className="font-semibold text-[#F4F7F5] underline underline-offset-2"
                        >
                          *165# (MTN)
                        </button>
                        <span> · </span>
                        <button
                          type="button"
                          onClick={() => handleUssdFallback("*185#", "Airtel")}
                          className="font-semibold text-[#F4F7F5] underline underline-offset-2"
                        >
                          *185# (Airtel)
                        </button>
                        {ussdNotice && (
                          <p className="mt-1 text-[#00D26A]">{ussdNotice}</p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </motion.div>
            )}

            {/* ==================== TAB 2: TOKEN VAULT ==================== */}
            {activeTab === "vault" && (
              <motion.div
                key="tab-vault"
                {...FAST_TAB_TRANSITION}
                className="space-y-4"
              >
                <div className="flex items-center justify-between">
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
                    onClick={() => {
                      setSmsError(null);
                      setShowSmsModal(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#111613]/70 px-3 py-2 text-[13px] font-semibold text-[#00D26A] backdrop-blur-xl shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)] transition hover:border-[#00D26A]/50"
                  >
                    <Plus className="h-4 w-4" />
                    Save SMS
                  </motion.button>
                </div>

                {succeededVaultItems.length === 0 ? (
                  <div className={`${GLASS_CARD} px-5 py-10 text-center`}>
                    <ShieldCheck className="mx-auto h-7 w-7 text-[#9AA8A0]/70" />
                    <p className="mt-2.5 text-[15px] font-semibold text-[#F4F7F5]">
                      No tokens saved yet
                    </p>
                    <p className="mt-1 text-[13px] font-medium text-[#9AA8A0]">
                      Purchased tokens appear here and stay available with 0 MB
                      data.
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
                            {item.meterNickname
                              ? `${item.meterNickname} · ${item.meterNumber}`
                              : `Meter ${item.meterNumber}`}
                          </p>
                          {item.ownerName && (
                            <p className="mt-0.5 text-[12px] font-medium text-[#00D26A]">
                              {item.ownerName}
                            </p>
                          )}
                          <p className="mt-1 font-mono text-[16px] font-bold tracking-wider text-[#F4F7F5]">
                            {item.token}
                          </p>
                        </div>

                        <div className="mt-2.5 flex items-center gap-3 text-[13px] font-medium text-[#9AA8A0]">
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
                            onClick={() => copyText(item.token!, item.id)}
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
                              token: item.token!,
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

                  <div className="mt-4 space-y-2.5 border-t border-white/[0.08] pt-3 text-[13px]">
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
                        Service Fee
                      </span>
                      <span className="font-mono font-semibold text-[#F4F7F5]">
                        {formatUGX(estFee)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[15px] font-semibold">
                      <span className="text-[#F4F7F5]">Total to Pay</span>
                      <span className="font-mono text-[#F4F7F5]">
                        {formatUGX(estAmount + estFee)}
                      </span>
                    </div>
                  </div>
                </section>

                <motion.button
                  whileTap={FAST_TAP}
                  type="button"
                  onClick={() => {
                    setAmountInput(String(Math.max(5000, estAmount || 5000)));
                    setActiveTab("buy");
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#00D26A] py-3.5 text-[16px] font-bold text-[#050A07] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.35),0_10px_28px_rgba(0,210,106,0.28)] transition hover:bg-[#00B85C]"
                >
                  Buy These Units Now
                  <ArrowRight className="h-4 w-4" />
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* Compact Floating Liquid Glass Bottom Nav Pill */}
        <nav className="fixed bottom-4 left-1/2 z-30 w-[92%] max-w-[380px] -translate-x-1/2 rounded-full border border-white/10 bg-[#111613]/75 px-2 py-1.5 backdrop-blur-2xl shadow-[0_12px_40px_rgba(0,0,0,0.65),inset_0_1px_0_0_rgba(255,255,255,0.1)]">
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

        {/* Save SMS Token Modal */}
        <AnimatePresence>
          {showSmsModal && (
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
                className={`w-full max-w-sm ${GLASS_CARD} p-5`}
              >
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-[15px] font-semibold text-[#F4F7F5]">
                    Save SMS Token
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowSmsModal(false)}
                    className="rounded-lg p-1 text-[#9AA8A0] hover:text-[#F4F7F5]"
                    aria-label="Close modal"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="mb-1 block text-[13px] font-medium text-[#9AA8A0]">
                      20-Digit Token
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={smsTokenInput}
                      onChange={(e) =>
                        setSmsTokenInput(formatTokenGroups(e.target.value))
                      }
                      placeholder="1234-5678-9012-3456-7890"
                      className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 px-3 py-2.5 font-mono text-[16px] font-semibold tracking-wider text-[#F4F7F5] outline-none focus:border-[#00D26A]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[13px] font-medium text-[#9AA8A0]">
                      Meter Number (11 digits)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={11}
                      value={smsMeterInput}
                      onChange={(e) =>
                        setSmsMeterInput(
                          e.target.value.replace(/\D/g, "").slice(0, 11)
                        )
                      }
                      placeholder="04212345678"
                      className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 px-3 py-2.5 font-mono text-[16px] font-semibold tracking-wider text-[#F4F7F5] outline-none focus:border-[#00D26A]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[13px] font-medium text-[#9AA8A0]">
                      Amount UGX (optional)
                    </label>
                    <input
                      type="number"
                      inputMode="numeric"
                      value={smsAmountInput}
                      onChange={(e) => setSmsAmountInput(e.target.value)}
                      placeholder="10000"
                      className="w-full rounded-xl border border-white/[0.08] bg-[#0B0E0C]/85 px-3 py-2.5 font-mono text-[16px] font-semibold text-[#F4F7F5] outline-none focus:border-[#00D26A]"
                    />
                  </div>

                  {smsError && (
                    <p className="text-[13px] font-medium text-[#F4F7F5]">
                      {smsError}
                    </p>
                  )}

                  <motion.button
                    whileTap={FAST_TAP}
                    type="button"
                    onClick={handleSaveSmsToken}
                    disabled={savingSms}
                    className="w-full rounded-xl bg-[#00D26A] py-2.5 text-[15px] font-bold text-[#050A07] shadow-[0_6px_18px_rgba(0,210,106,0.25)] transition hover:bg-[#00B85C] disabled:opacity-70"
                  >
                    {savingSms ? "Saving..." : "Save to Vault"}
                  </motion.button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
