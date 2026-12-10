import React, { useEffect, useRef, useState } from "react";
import { Palette } from "lucide-react";
import { useApp, type AppTheme } from "../context/AppContext.tsx";

const THEME_OPTIONS: Array<{ id: AppTheme; label: string }> = [
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
];

export function ThemeMenu({ compact = false, label = "Theme" }: { compact?: boolean; label?: string }) {
  const { theme, setTheme } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`Theme: ${theme}`}
        className={`flex items-center gap-1 rounded border text-[10px] font-semibold uppercase tracking-wider transition ${
          compact ? "p-1.5" : "px-2 py-1"
        } ${
          theme === "light"
            ? "border-[#CBD5E1] bg-[#FFFFFF] hover:border-[#D97706] text-[#191919]"
            : "border-white/15 bg-[#161618] hover:border-[#D97706] text-[#D6CFC2]"
        }`}
      >
        <Palette className="w-3.5 h-3.5 text-[#D97706]" />
        {!compact && <span>{label}</span>}
      </button>

      {open && (
        <div className="theme-popover fixed right-3 top-14 sm:absolute sm:right-0 sm:top-full sm:mt-1.5 w-40 max-w-[calc(100vw-1.5rem)] rounded-lg border border-[var(--border-rule)] bg-[var(--bg-panel)] text-[var(--ink-primary)] p-2 shadow-2xl z-50 space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider text-[var(--ink-muted)] font-bold px-1">
            Display Theme
          </div>
          <div className="grid grid-cols-2 gap-1">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setTheme(opt.id);
                  setOpen(false);
                }}
                className={`py-1 rounded text-[10px] font-bold uppercase border transition ${
                  theme === opt.id
                    ? "bg-[#D97706] !text-[#08080A] border-[#D97706]"
                    : "bg-[var(--bg-elevated)] border-[var(--border-rule)] text-[var(--ink-primary)] hover:border-[#D97706]/50"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
