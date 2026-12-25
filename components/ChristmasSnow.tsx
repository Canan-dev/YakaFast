"use client";

interface Snowflake {
  id: number;
  left: string;
  size: number;
  duration: number;
  delay: number;
  drift: number;
  opacityClass: string;
  colorClass: string;
}

// 28 deterministic snowflakes to keep SSR/hydration clean and mobile FPS smooth
const SNOWFLAKES: Snowflake[] = Array.from({ length: 28 }, (_, i) => {
  const leftPct = (i * 3.6 + ((i * 19) % 7)) % 98;
  const size = 2.5 + ((i * 3) % 5) * 0.9; // 2.5px – 6.1px
  const duration = 9 + ((i * 7) % 10); // 9s – 18s
  const delay = -((i * 1.7) % 16); // pre-seeded across the viewport on load
  const drift = ((i % 2 === 0 ? 1 : -1) * (10 + ((i * 5) % 18))); // gentle horizontal sway
  const opacityOptions = [
    "opacity-25",
    "opacity-30",
    "opacity-35",
    "opacity-40",
    "opacity-45",
  ];
  const opacityClass = opacityOptions[i % opacityOptions.length];
  const colorClass =
    i % 3 === 0 ? "bg-[#A8F5CC]" : i % 5 === 0 ? "bg-[#D8FCE9]" : "bg-white";

  return {
    id: i,
    left: `${leftPct.toFixed(2)}%`,
    size,
    duration,
    delay,
    drift,
    opacityClass,
    colorClass,
  };
});

interface ChristmasSnowProps {
  enabled: boolean;
}

export function ChristmasSnow({ enabled }: ChristmasSnowProps) {
  if (!enabled) return null;

  return (
    <div
      aria-hidden="true"
      className="christmas-snow pointer-events-none fixed inset-0 z-40 overflow-hidden"
    >
      {SNOWFLAKES.map((flake) => (
        <span
          key={flake.id}
          className={`christmas-flake absolute -top-4 rounded-full ${flake.colorClass} ${flake.opacityClass}`}
          style={
            {
              left: flake.left,
              width: `${flake.size}px`,
              height: `${flake.size}px`,
              animationDuration: `${flake.duration}s`,
              animationDelay: `${flake.delay}s`,
              ["--snow-drift" as string]: `${flake.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
