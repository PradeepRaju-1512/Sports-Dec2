import React, { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { apiFetch } from "../lib/api.ts";

export interface DirectoryStudentItem {
  userId: number;
  playerProfileId: number;
  name: string;
  rollNumber: string | null;
  batch: string;
  branch: string | null;
}

interface StudentSearchPickerBaseProps {
  label?: string;
  placeholder?: string;
  valueKey?: "userId" | "playerProfileId";
  disabled?: boolean;
  excludeIds?: number[];
}

interface StudentSearchPickerSingleProps extends StudentSearchPickerBaseProps {
  mode: "single";
  value: number | "";
  onChange: (nextId: number | "", student?: DirectoryStudentItem | null) => void;
}

interface StudentSearchPickerMultiProps extends StudentSearchPickerBaseProps {
  mode: "multi";
  value: number[];
  onChange: (nextIds: number[], students?: DirectoryStudentItem[]) => void;
}

export type StudentSearchPickerProps =
  | StudentSearchPickerSingleProps
  | StudentSearchPickerMultiProps;

export function StudentSearchPicker(props: StudentSearchPickerProps) {
  const {
    label,
    placeholder = "Search by roll number (e.g. 251144) or name...",
    valueKey = "userId",
    disabled = false,
    excludeIds = [],
  } = props;

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DirectoryStudentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [selectedCache, setSelectedCache] = useState<Record<number, DirectoryStudentItem>>({});
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (query.trim()) qs.set("q", query.trim());
        const res = await apiFetch<{ students: DirectoryStudentItem[] }>(
          `/api/roles/directory?${qs.toString()}`
        );
        if (!cancelled) {
          const rows = res.students ?? [];
          setResults(rows);
          setSelectedCache((prev) => {
            const next = { ...prev };
            for (const s of rows) {
              next[s[valueKey]] = s;
            }
            return next;
          });
        }
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, valueKey]);

  const selectedIds =
    props.mode === "single"
      ? props.value === ""
        ? []
        : [props.value]
      : props.value;

  const excludedSet = new Set(excludeIds);
  const visibleResults = results.filter((s) => !excludedSet.has(s[valueKey]));

  const handleSelect = (student: DirectoryStudentItem) => {
    const id = student[valueKey];
    setSelectedCache((prev) => ({ ...prev, [id]: student }));
    if (props.mode === "single") {
      props.onChange(id, student);
      setOpen(false);
      setQuery("");
    } else {
      const nextIds = selectedIds.includes(id)
        ? selectedIds.filter((x) => x !== id)
        : [...selectedIds, id];
      props.onChange(
        nextIds,
        nextIds.map((x) => selectedCache[x] ?? (x === id ? student : undefined)).filter(Boolean) as DirectoryStudentItem[]
      );
    }
  };

  const handleRemove = (id: number) => {
    if (props.mode === "single") {
      props.onChange("", null);
    } else {
      const nextIds = selectedIds.filter((x) => x !== id);
      props.onChange(
        nextIds,
        nextIds.map((x) => selectedCache[x]).filter(Boolean) as DirectoryStudentItem[]
      );
    }
  };

  return (
    <div ref={wrapperRef} className="space-y-1.5 relative text-xs">
      {label && <label className="text-[var(--ink-muted)] block font-semibold">{label}</label>}

      {selectedIds.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedIds.map((id) => {
            const st = selectedCache[id];
            return (
              <span
                key={id}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-[#D97706]/15 border border-[#D97706]/50 text-[#F5F2EB] text-[11px]"
              >
                <span className="font-semibold">
                  {st
                    ? `${st.name} • ${st.rollNumber ?? "IIITT"} • ${st.batch}`
                    : `ID #${id}`}
                </span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => handleRemove(id)}
                    aria-label="Remove student"
                    className="text-[#D6CFC2] hover:text-[#DC2626]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#8B8680] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          disabled={disabled}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full bg-[#08080A] border border-white/15 focus:border-[#D97706] rounded pl-8 pr-8 py-2 text-xs text-[#F5F2EB] outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8B8680] hover:text-[#F5F2EB]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-50 mt-1 w-full max-w-full overflow-x-hidden max-h-52 overflow-y-auto rounded border border-[var(--border-rule)] bg-[var(--bg-panel)] shadow-2xl divide-y divide-white/5">
          {loading ? (
            <div className="px-3 py-2 text-[11px] text-[#8B8680]">Searching students...</div>
          ) : visibleResults.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-[#8B8680]">No matching students found.</div>
          ) : (
            visibleResults.map((s) => {
              const id = s[valueKey];
              const isSelected = selectedIds.includes(id);
              return (
                <button
                  key={s.userId}
                  type="button"
                  onClick={() => handleSelect(s)}
                  className={`w-full min-w-0 text-left px-3 py-2 flex items-center justify-between gap-2 text-[11px] transition ${
                    isSelected
                      ? "bg-[#D97706]/20 text-[#F59E0B] font-semibold"
                      : "hover:bg-[#B91C1C]/15 text-[var(--ink-primary)]"
                  }`}
                >
                  <span className="truncate font-semibold">{s.name}</span>
                  <span className="font-mono text-[10px] text-[#8B8680] shrink-0">
                    {s.rollNumber ?? "IIITT"} • {s.batch}
                    {s.branch ? ` • ${s.branch}` : ""}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
