"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Bookmark,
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
const PRESET_AMOUNTS = [
  { label: "5k", value: 5000 },
  { label: "10k", value: 10000 },
  { label: "20k", value: 20000 },
  { label: "50k", value: 50000 },
];
const NICKNAME_SUGGESTIONS = ["Home", "Shop", "Mom", "Church"];
const SMS_GATEWAY_NUMBER = process.env.NEXT_PUBLIC_SMS_GATEWAY_NUMBER || "";

export default function YakaFastApp() {
  const [activeTab, setActiveTab] = useState<TabId>("buy");
  const [isOnline, setIsOnline] = useState<boolean>(true);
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

  // Token Vault state
  const [transactions, setTransactions] = useState<YakaTransaction[]>([]);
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

  const estAmount = useMemo(() => {
    const num = Math.round(Number(estAmountInput.replace(/[^\d]/g, "")));
    return Number.isFinite(num) ? num : 0;
  }, [estAmountInput]);
  const estUnits = useMemo(() => estimateUnits(estAmount), [estAmount]);
  const estFee = useMemo(
    () => (estAmount >= 5000 ? calculateServiceFee(estAmount) : 0),
    [estAmount]
  );

  // Online/offline detection
  useEffect(() => {
    if (typeof window === "undefined") return;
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

  // Load saved meters from localStorage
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
  }, []);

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
        setTransactions(items);
      },
      () => undefined
    );
    return () => unsub();
  }, [uid]);

  // Cleanup polling/listeners on unmount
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

  const persistMeters = (next: SavedMeter[]) => {
    setSavedMeters(next);
    try {
      window.localStorage.setItem(METERS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleSaveMeter = () => {
    if (!isValidMeterNumber(meterDigits)) {
      setFormError("Enter an 11-digit meter number before saving.");
      return;
    }
    const label = meterNickname.trim() || "Home";
    const filtered = savedMeters.filter((m) => m.number !== meterDigits);
    persistMeters([{ number: meterDigits, nickname: label }, ...filtered].slice(0, 6));
    setMeterNickname("");
    setShowSaveMeter(false);
    setFormError(null);
  };

  const handleRemoveSavedMeter = (number: string) => {
    persistMeters(savedMeters.filter((m) => m.number !== number));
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

    // Write PENDING transaction to Firestore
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
      setPaymentMessage("Check your phone and enter your Mobile Money PIN");
      setIsSubmitting(false);

      // Listen in real time via Firestore onSnapshot
      if (db && currentUid) {
        snapshotUnsubRef.current = onSnapshot(
          doc(db, "transactions", externalReference),
          (snap) => {
            if (!snap.exists()) return;
            const d = snap.data() as YakaTransaction;
            if (d.status === "SUCCEEDED" && d.token) {
              clearActiveListeners();
              setPendingTx(null);
              setPaymentMessage(null);
              setCompletedTx({ ...d, id: snap.id });
            } else if (d.status === "FAILED") {
              clearActiveListeners();
              setPendingTx(null);
              setPaymentMessage(null);
              setFormError("Payment was cancelled or failed. Try again.");
            }
          }
        );
      }

      // Poll /api/status every 3.5 seconds
      let attempts = 0;
      pollTimerRef.current = setInterval(async () => {
        attempts += 1;
        if (attempts > 40) {
          clearActiveListeners();
          setPendingTx(null);
          setPaymentMessage(null);
          setFormError(
            "Timed out waiting for PIN confirmation. Check your Token Vault shortly."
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
            if (db && currentUid) {
              updateDoc(doc(db, "transactions", externalReference), {
                status: "SUCCEEDED",
                token: finished.token,
                units: finished.units,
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
    if (db) {
      try {
        await deleteDoc(doc(db, "transactions", item.id));
      } catch {
        // Firestore offline cache queues deletion automatically
      }
    }
    setTransactions((prev) => prev.filter((t) => t.id !== item.id));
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

    if (db && currentUid) {
      await setDoc(doc(db, "transactions", id), record).catch(() => undefined);
    } else {
      setTransactions((prev) => [record, ...prev]);
    }

    setSmsTokenInput("");
    setSmsMeterInput("");
    setSmsAmountInput("");
    setSavingSms(false);
    setShowSmsModal(false);
  };

  const succeededVaultItems = useMemo(
    () => transactions.filter((t) => t.status === "SUCCEEDED" && t.token),
    [transactions]
  );

  return (
    <div className="min-h-dvh bg-[#070908] text-[#F4F7F5]">
      <div className="mx-auto flex min-h-dvh max-w-md flex-col">
        {/* Sticky Minimal Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#1E2923]/80 bg-[#070908]/95 px-4 py-3 backdrop-blur-md">
          <img
            src="/logo.png"
            alt="YakaFast"
            className="h-9 w-auto object-contain"
          />
          {!isOnline && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#1E2923] bg-[#111613] px-2.5 py-1 text-[11px] font-medium text-[#00D26A]">
              0 MB Mode ⚡
            </span>
          )}
        </header>

        {/* Main Content Area */}
        <main className="flex-1 px-4 pb-28 pt-4">
          {/* ==================== TAB 1: BUY YAKA ==================== */}
          {activeTab === "buy" && (
            <div className="space-y-4">
              {/* Completed Token Receipt View */}
              {completedTx && completedTx.token ? (
                <div className="rounded-2xl border border-[#00D26A]/40 bg-[#111613] p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[#00D26A]">
                      <Check className="h-5 w-5" />
                      <span className="text-sm font-semibold">
                        Token Ready
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCompletedTx(null)}
                      className="rounded-lg p-1 text-[#8A9990] transition hover:text-[#F4F7F5]"
                      aria-label="New purchase"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <p className="text-xs text-[#8A9990]">
                    20-Digit Yaka Token
                  </p>
                  <div className="mt-1.5 rounded-xl border border-[#1E2923] bg-[#0B0E0C] px-3 py-4 text-center font-mono text-lg font-bold tracking-wider text-[#F4F7F5]">
                    {completedTx.token}
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-[#1E2923] bg-[#0B0E0C] p-2.5">
                      <p className="text-[#8A9990]">Meter</p>
                      <p className="mt-0.5 font-mono font-semibold text-[#F4F7F5]">
                        {completedTx.meterNumber}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[#1E2923] bg-[#0B0E0C] p-2.5">
                      <p className="text-[#8A9990]">Estimated Units</p>
                      <p className="mt-0.5 font-semibold text-[#00D26A]">
                        ~{completedTx.units ?? estimateUnits(completedTx.powerAmount)} kWh
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => copyText(completedTx.token!, "receipt")}
                      className="flex items-center justify-center gap-2 rounded-xl bg-[#00D26A] py-3 text-sm font-semibold text-[#050A07] transition hover:bg-[#00B85C] active:scale-[0.98]"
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
                    </button>
                    <a
                      href={buildWhatsAppShareUrl({
                        meterNumber: completedTx.meterNumber,
                        token: completedTx.token,
                        units: completedTx.units,
                        powerAmount: completedTx.powerAmount,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-2 rounded-xl border border-[#1E2923] bg-[#0B0E0C] py-3 text-sm font-semibold text-[#F4F7F5] transition hover:border-[#00D26A]/60 active:scale-[0.98]"
                    >
                      <Share2 className="h-4 w-4" />
                      WhatsApp
                    </a>
                  </div>
                </div>
              ) : (
                <>
                  {/* Meter Details Card (Top immediately — NO hero banner) */}
                  <section className="rounded-2xl border border-[#1E2923] bg-[#111613] p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <label
                        htmlFor="meter-input"
                        className="text-xs font-medium text-[#8A9990]"
                      >
                        Meter details
                      </label>
                      <span
                        className={`font-mono text-xs font-medium ${
                          meterDigits.length === 11
                            ? "text-[#00D26A]"
                            : "text-[#8A9990]"
                        }`}
                      >
                        {meterDigits.length}/11
                      </span>
                    </div>

                    {/* Saved Meter Chips */}
                    {savedMeters.length > 0 && (
                      <div className="mb-3 flex flex-wrap gap-2">
                        {savedMeters.map((m) => {
                          const selected = meterDigits === m.number;
                          return (
                            <div
                              key={m.number}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
                                selected
                                  ? "border-[#00D26A] bg-[#00D26A]/10 text-[#00D26A]"
                                  : "border-[#1E2923] bg-[#0B0E0C] text-[#F4F7F5]"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => setMeterNumber(m.number)}
                                className="font-medium"
                              >
                                {m.nickname} · {m.number.slice(-4)}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSavedMeter(m.number)}
                                className="text-[#8A9990] hover:text-[#F4F7F5]"
                                aria-label={`Remove ${m.nickname}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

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
                      className="w-full rounded-xl border border-[#1E2923] bg-[#0B0E0C] px-3.5 py-3 font-mono text-base tracking-wider text-[#F4F7F5] placeholder:font-sans placeholder:text-sm placeholder:tracking-normal placeholder:text-[#8A9990]/60 outline-none transition focus:border-[#00D26A]"
                    />

                    {/* Save meter nickname toggle */}
                    {isValidMeterNumber(meterDigits) &&
                      !savedMeters.some((m) => m.number === meterDigits) && (
                        <div className="mt-2.5">
                          {!showSaveMeter ? (
                            <button
                              type="button"
                              onClick={() => setShowSaveMeter(true)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#00D26A] transition hover:text-[#00B85C]"
                            >
                              <Bookmark className="h-3.5 w-3.5" />
                              Save this meter
                            </button>
                          ) : (
                            <div className="mt-2 space-y-2 rounded-xl border border-[#1E2923] bg-[#0B0E0C] p-2.5">
                              <div className="flex flex-wrap gap-1.5">
                                {NICKNAME_SUGGESTIONS.map((name) => (
                                  <button
                                    key={name}
                                    type="button"
                                    onClick={() => setMeterNickname(name)}
                                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                                      meterNickname === name
                                        ? "border-[#00D26A] bg-[#00D26A]/15 text-[#00D26A]"
                                        : "border-[#1E2923] text-[#8A9990] hover:text-[#F4F7F5]"
                                    }`}
                                  >
                                    {name}
                                  </button>
                                ))}
                              </div>
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={meterNickname}
                                  onChange={(e) =>
                                    setMeterNickname(e.target.value)
                                  }
                                  placeholder="Nickname (e.g. Home)"
                                  maxLength={16}
                                  className="flex-1 rounded-lg border border-[#1E2923] bg-[#111613] px-2.5 py-1.5 text-xs text-[#F4F7F5] outline-none focus:border-[#00D26A]"
                                />
                                <button
                                  type="button"
                                  onClick={handleSaveMeter}
                                  className="rounded-lg bg-[#00D26A] px-3 py-1.5 text-xs font-semibold text-[#050A07] transition hover:bg-[#00B85C]"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                  </section>

                  {/* Amount Selection Card */}
                  <section className="rounded-2xl border border-[#1E2923] bg-[#111613] p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <label
                        htmlFor="amount-input"
                        className="text-xs font-medium text-[#8A9990]"
                      >
                        Amount (UGX)
                      </label>
                      <span className="text-[11px] text-[#8A9990]">
                        Min 5,000
                      </span>
                    </div>

                    <div className="mb-3 grid grid-cols-4 gap-2">
                      {PRESET_AMOUNTS.map((preset) => {
                        const active = powerAmount === preset.value;
                        return (
                          <button
                            key={preset.value}
                            type="button"
                            onClick={() => {
                              setAmountInput(String(preset.value));
                              setFormError(null);
                            }}
                            className={`rounded-xl border py-2.5 text-xs font-semibold transition active:scale-[0.97] ${
                              active
                                ? "border-[#00D26A] bg-[#00D26A]/15 text-[#00D26A]"
                                : "border-[#1E2923] bg-[#0B0E0C] text-[#F4F7F5] hover:border-[#00D26A]/40"
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="relative">
                      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#8A9990]">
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
                        className="w-full rounded-xl border border-[#1E2923] bg-[#0B0E0C] py-3 pl-12 pr-3.5 font-mono text-base font-semibold text-[#F4F7F5] outline-none transition focus:border-[#00D26A]"
                      />
                    </div>
                  </section>

                  {/* Breakdown Card */}
                  <section className="rounded-2xl border border-[#1E2923] bg-[#111613] p-4">
                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#8A9990]">Estimated Units</span>
                        <span className="font-semibold text-[#00D26A]">
                          ~{units} kWh
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#8A9990]">Power Value</span>
                        <span className="font-mono text-[#F4F7F5]">
                          {formatUGX(powerAmount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#8A9990]">Service Fee</span>
                        <span className="font-mono text-[#F4F7F5]">
                          {formatUGX(serviceFee)}
                        </span>
                      </div>
                      <div className="my-1 border-t border-[#1E2923]" />
                      <div className="flex items-center justify-between text-sm font-semibold">
                        <span className="text-[#F4F7F5]">Total to Pay</span>
                        <span className="font-mono text-[#F4F7F5]">
                          {formatUGX(totalAmount)}
                        </span>
                      </div>
                    </div>
                  </section>

                  {/* Mobile Money Payer Phone Card */}
                  <section className="rounded-2xl border border-[#1E2923] bg-[#111613] p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <label
                        htmlFor="phone-input"
                        className="text-xs font-medium text-[#8A9990]"
                      >
                        Mobile Money number
                      </label>
                      {detectedNetwork && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide ${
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
                      <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A9990]" />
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
                        className="w-full rounded-xl border border-[#1E2923] bg-[#0B0E0C] py-3 pl-10 pr-3.5 font-mono text-base text-[#F4F7F5] placeholder:font-sans placeholder:text-sm placeholder:text-[#8A9990]/60 outline-none transition focus:border-[#00D26A]"
                      />
                    </div>
                  </section>

                  {/* Pending PIN Prompt Status */}
                  {pendingTx && paymentMessage && (
                    <div className="flex items-center gap-3 rounded-2xl border border-[#00D26A]/40 bg-[#00D26A]/10 px-4 py-3 text-xs text-[#F4F7F5]">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#00D26A]" />
                      <div>
                        <p className="font-semibold text-[#00D26A]">
                          {paymentMessage}
                        </p>
                        <p className="mt-0.5 text-[#8A9990]">
                          Ref: {pendingTx.externalReference}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Inline Validation Message */}
                  {formError && (
                    <p className="rounded-xl border border-[#1E2923] bg-[#111613] px-3.5 py-2.5 text-xs text-[#F4F7F5]">
                      {formError}
                    </p>
                  )}

                  {/* Single Clean Primary Button — always "Buy Token" */}
                  <button
                    type="button"
                    onClick={handleBuyToken}
                    disabled={isSubmitting || Boolean(pendingTx)}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#00D26A] py-3.5 text-base font-bold text-[#050A07] transition hover:bg-[#00B85C] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    {(isSubmitting || pendingTx) && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Buy Token
                  </button>

                  {/* Subtle Zero Data Secondary USSD Links */}
                  {!isOnline && (
                    <div className="pt-1 text-center text-[11px] text-[#8A9990]">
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
            </div>
          )}

          {/* ==================== TAB 2: TOKEN VAULT ==================== */}
          {activeTab === "vault" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-base font-semibold text-[#F4F7F5]">
                    Token Vault
                  </h1>
                  <p className="text-xs text-[#8A9990]">
                    Saved offline for instant access
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSmsError(null);
                    setShowSmsModal(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#1E2923] bg-[#111613] px-3 py-2 text-xs font-semibold text-[#00D26A] transition hover:border-[#00D26A]/60 active:scale-[0.98]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save SMS Token
                </button>
              </div>

              {succeededVaultItems.length === 0 ? (
                <div className="rounded-2xl border border-[#1E2923] bg-[#111613] px-5 py-10 text-center">
                  <ShieldCheck className="mx-auto h-7 w-7 text-[#8A9990]/70" />
                  <p className="mt-2.5 text-sm font-medium text-[#F4F7F5]">
                    No tokens saved yet
                  </p>
                  <p className="mt-1 text-xs text-[#8A9990]">
                    Purchased tokens appear here and stay available with 0 MB
                    data.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {succeededVaultItems.map((item) => (
                    <article
                      key={item.id}
                      className="relative rounded-2xl border border-[#1E2923] bg-[#111613] p-4"
                    >
                      <button
                        type="button"
                        onClick={() => handleDeleteToken(item)}
                        className={`absolute right-3 top-3 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                          confirmDeleteId === item.id
                            ? "bg-[#1E2923] text-[#F4F7F5]"
                            : "text-[#8A9990] hover:text-[#F4F7F5]"
                        }`}
                        aria-label="Delete token"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {confirmDeleteId === item.id && "Confirm"}
                      </button>

                      <div className="pr-16">
                        <p className="text-[11px] text-[#8A9990]">
                          {item.meterNickname
                            ? `${item.meterNickname} · ${item.meterNumber}`
                            : `Meter ${item.meterNumber}`}
                        </p>
                        <p className="mt-1 font-mono text-base font-bold tracking-wider text-[#F4F7F5]">
                          {item.token}
                        </p>
                      </div>

                      <div className="mt-2.5 flex items-center gap-3 text-[11px] text-[#8A9990]">
                        {item.powerAmount > 0 && (
                          <span>{formatUGX(item.powerAmount)}</span>
                        )}
                        {item.units ? (
                          <span className="font-medium text-[#00D26A]">
                            ~{item.units} kWh
                          </span>
                        ) : null}
                        <span>
                          {new Date(item.createdAt).toLocaleDateString("en-UG", {
                            day: "numeric",
                            month: "short",
                          })}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => copyText(item.token!, item.id)}
                          className="flex items-center justify-center gap-1.5 rounded-xl bg-[#00D26A] py-2 text-xs font-semibold text-[#050A07] transition hover:bg-[#00B85C] active:scale-[0.98]"
                        >
                          {copiedId === item.id ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy token
                            </>
                          )}
                        </button>
                        <a
                          href={buildWhatsAppShareUrl({
                            meterNumber: item.meterNumber,
                            token: item.token!,
                            units: item.units,
                            powerAmount: item.powerAmount,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-center gap-1.5 rounded-xl border border-[#1E2923] bg-[#0B0E0C] py-2 text-xs font-semibold text-[#F4F7F5] transition hover:border-[#00D26A]/50 active:scale-[0.98]"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ==================== TAB 3: ESTIMATOR ==================== */}
          {activeTab === "estimator" && (
            <div className="space-y-4">
              <section className="rounded-2xl border border-[#1E2923] bg-[#111613] p-4">
                <h1 className="text-base font-semibold text-[#F4F7F5]">
                  Units Estimator
                </h1>
                <p className="mt-0.5 text-xs text-[#8A9990]">
                  Convert UGX to estimated Yaka kWh units (~UGX 805/kWh)
                </p>

                <div className="mt-4 grid grid-cols-4 gap-2">
                  {PRESET_AMOUNTS.map((preset) => {
                    const active = estAmount === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => setEstAmountInput(String(preset.value))}
                        className={`rounded-xl border py-2.5 text-xs font-semibold transition active:scale-[0.97] ${
                          active
                            ? "border-[#00D26A] bg-[#00D26A]/15 text-[#00D26A]"
                            : "border-[#1E2923] bg-[#0B0E0C] text-[#F4F7F5] hover:border-[#00D26A]/40"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="relative mt-3">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#8A9990]">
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
                    className="w-full rounded-xl border border-[#1E2923] bg-[#0B0E0C] py-3 pl-12 pr-3.5 font-mono text-base font-semibold text-[#F4F7F5] outline-none transition focus:border-[#00D26A]"
                  />
                </div>
              </section>

              <section className="rounded-2xl border border-[#1E2923] bg-[#111613] p-5 text-center">
                <p className="text-xs text-[#8A9990]">Estimated Units</p>
                <p className="mt-1 font-mono text-4xl font-bold text-[#00D26A]">
                  ~{estUnits}
                  <span className="ml-1.5 text-lg font-semibold text-[#8A9990]">
                    kWh
                  </span>
                </p>

                <div className="mt-4 space-y-2 border-t border-[#1E2923] pt-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8A9990]">Power Value</span>
                    <span className="font-mono text-[#F4F7F5]">
                      {formatUGX(estAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#8A9990]">Service Fee</span>
                    <span className="font-mono text-[#F4F7F5]">
                      {formatUGX(estFee)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-semibold">
                    <span className="text-[#F4F7F5]">Total to Pay</span>
                    <span className="font-mono text-[#F4F7F5]">
                      {formatUGX(estAmount + estFee)}
                    </span>
                  </div>
                </div>
              </section>

              <button
                type="button"
                onClick={() => {
                  setAmountInput(String(Math.max(5000, estAmount || 5000)));
                  setActiveTab("buy");
                }}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#00D26A] py-3.5 text-base font-bold text-[#050A07] transition hover:bg-[#00B85C] active:scale-[0.98]"
              >
                Buy These Units Now
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </main>

        {/* Bottom 3-Tab Navigation */}
        <nav className="safe-pb fixed bottom-0 left-1/2 z-30 w-full max-w-md -translate-x-1/2 border-t border-[#1E2923] bg-[#070908]/95 px-2 pt-2 backdrop-blur-md">
          <div className="grid grid-cols-3 gap-1">
            {[
              { id: "buy" as TabId, label: "Buy Yaka", Icon: Zap },
              { id: "vault" as TabId, label: "Token Vault", Icon: ShieldCheck },
              { id: "estimator" as TabId, label: "Estimator", Icon: Calculator },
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
                  className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition active:scale-[0.97] ${
                    active ? "text-[#00D26A]" : "text-[#8A9990] hover:text-[#F4F7F5]"
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Save SMS Token Modal */}
        {showSmsModal && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center">
            <div className="w-full max-w-sm rounded-2xl border border-[#1E2923] bg-[#111613] p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#F4F7F5]">
                  Save SMS Token
                </h2>
                <button
                  type="button"
                  onClick={() => setShowSmsModal(false)}
                  className="rounded-lg p-1 text-[#8A9990] hover:text-[#F4F7F5]"
                  aria-label="Close modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs text-[#8A9990]">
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
                    className="w-full rounded-xl border border-[#1E2923] bg-[#0B0E0C] px-3 py-2.5 font-mono text-sm text-[#F4F7F5] outline-none focus:border-[#00D26A]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#8A9990]">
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
                    className="w-full rounded-xl border border-[#1E2923] bg-[#0B0E0C] px-3 py-2.5 font-mono text-sm text-[#F4F7F5] outline-none focus:border-[#00D26A]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-[#8A9990]">
                    Amount UGX (optional)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    value={smsAmountInput}
                    onChange={(e) => setSmsAmountInput(e.target.value)}
                    placeholder="10000"
                    className="w-full rounded-xl border border-[#1E2923] bg-[#0B0E0C] px-3 py-2.5 font-mono text-sm text-[#F4F7F5] outline-none focus:border-[#00D26A]"
                  />
                </div>

                {smsError && (
                  <p className="text-xs text-[#F4F7F5]">{smsError}</p>
                )}

                <button
                  type="button"
                  onClick={handleSaveSmsToken}
                  disabled={savingSms}
                  className="w-full rounded-xl bg-[#00D26A] py-2.5 text-sm font-bold text-[#050A07] transition hover:bg-[#00B85C] active:scale-[0.98] disabled:opacity-70"
                >
                  {savingSms ? "Saving..." : "Save to Vault"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
