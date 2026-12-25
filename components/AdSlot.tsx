"use client";

interface AdSlotProps {
  slotId: string;
}

/**
 * Clean Adsterra-ready Sponsored container card.
 * Paste your Adsterra banner/native script tag inside the placeholder div when ready.
 */
export function AdSlot({ slotId }: AdSlotProps) {
  return (
    <div className="pt-2">
      <div
        data-ad-slot={slotId}
        className="rounded-2xl border border-white/[0.08] bg-[#111613]/55 px-4 py-3.5 backdrop-blur-xl shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_8px_24px_rgba(0,0,0,0.35)]"
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9AA8A0]/80">
            Sponsored
          </span>
          <span className="h-1.5 w-1.5 rounded-full bg-white/15" />
        </div>

        {/* Adsterra banner / native script mount point */}
        <div
          id={`adsterra-slot-${slotId}`}
          className="flex min-h-[72px] w-full items-center justify-center rounded-xl border border-dashed border-white/[0.08] bg-[#0B0E0C]/60 px-3 py-4 text-center"
        >
          <p className="text-[12px] font-medium text-[#9AA8A0]/70">
            Ad space · Support keeping YakaFast free &amp; fast
          </p>
        </div>
      </div>

      <p className="mt-2.5 text-center text-[11px] font-medium text-[#9AA8A0]/60">
        Support YakaFast · Checkout stays 100% ad-free
      </p>
    </div>
  );
}
