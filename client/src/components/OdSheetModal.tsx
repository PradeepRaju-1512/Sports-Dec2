import React, { useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import { apiFetch } from "../lib/api.ts";
import { Modal } from "./Modal.tsx";

interface OdEntry {
  rollNumber: string;
  name: string;
  batch: string;
  branch: string;
  hostel: string;
  teamName: string;
  sportName: string;
  eventLabel: string;
  scheduledWindow: string;
}

interface OdSheetResponse {
  title: string;
  sportName: string;
  eventLabel: string;
  scheduledWindow: string;
  generatedAt: string;
  entries: OdEntry[];
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function OdSheetModal({
  open,
  onClose,
  apiBaseUrl,
}: {
  open: boolean;
  onClose: () => void;
  apiBaseUrl: string;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<OdSheetResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    apiFetch<OdSheetResponse>(apiBaseUrl)
      .then(setSheet)
      .catch((err) => setError((err as Error).message || "Failed to load OD sheet."))
      .finally(() => setLoading(false));
  }, [open, apiBaseUrl]);

  const csvUrl = apiBaseUrl.includes("?")
    ? `${apiBaseUrl}&format=csv`
    : `${apiBaseUrl}?format=csv`;

  const handlePrintSheet = () => {
    if (!sheet) return;
    const win = window.open("", "_blank", "width=960,height=720");
    if (!win) return;
    const rowsHtml = sheet.entries
      .map(
        (e, i) => `
        <tr>
          <td>${i + 1}</td>
          <td>${escapeHtml(e.rollNumber || "-")}</td>
          <td>${escapeHtml(e.name)}</td>
          <td>${escapeHtml(e.batch)}</td>
          <td>${escapeHtml(e.branch || "-")}</td>
          <td>${escapeHtml(e.teamName)}</td>
          <td>${escapeHtml(e.sportName)}</td>
        </tr>`
      )
      .join("");

    win.document.write(`<!doctype html>
<html>
<head>
  <title>${escapeHtml(sheet.title)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #111; padding: 28px; }
    h1 { font-size: 18px; margin: 0 0 6px; text-transform: uppercase; }
    .meta { font-size: 12px; color: #444; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; }
    th { background: #f3f4f6; font-weight: bold; }
    .signatures { margin-top: 48px; display: flex; justify-content: space-between; font-size: 12px; }
    .sig-box { border-top: 1px solid #333; padding-top: 6px; width: 220px; text-align: center; }
  </style>
</head>
<body>
  <h1>IIIT Tiruchirappalli — Official Sports On-Duty (OD) Attendance</h1>
  <div class="meta">
    <strong>Event:</strong> ${escapeHtml(sheet.eventLabel)} &nbsp;|&nbsp;
    <strong>Sport:</strong> ${escapeHtml(sheet.sportName)} &nbsp;|&nbsp;
    <strong>Window (IST):</strong> ${escapeHtml(sheet.scheduledWindow)} &nbsp;|&nbsp;
    <strong>Students:</strong> ${sheet.entries.length}
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Roll Number</th>
        <th>Student Name</th>
        <th>Batch</th>
        <th>Branch</th>
        <th>Team</th>
        <th>Sport</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="signatures">
    <div class="sig-box">Sports Secretary, IIITT</div>
    <div class="sig-box">Faculty Advisor (Sports) / PED</div>
  </div>
</body>
</html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <Modal open={open} onClose={onClose} title="Export On-Duty (OD) Attendance Sheet" maxWidthClass="max-w-3xl">
      <div className="space-y-3 text-xs">
        {loading ? (
          <div className="py-8 text-center text-[var(--ink-muted)]">Loading participating students...</div>
        ) : error ? (
          <div className="py-4 text-center text-[#DC2626]">{error}</div>
        ) : sheet ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-rule)]">
              <div className="text-[var(--ink-muted)]">
                <strong className="text-[var(--ink-primary)]">{sheet.eventLabel}</strong> • {sheet.entries.length} student(s) • {sheet.scheduledWindow}
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={csvUrl}
                  className="px-3 py-1.5 rounded bg-[#10B981] text-[#08080A] font-bold uppercase inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Download CSV
                </a>
                <button
                  type="button"
                  onClick={handlePrintSheet}
                  disabled={sheet.entries.length === 0}
                  className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold uppercase inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5" /> Print Faculty OD Sheet
                </button>
              </div>
            </div>

            {sheet.entries.length === 0 ? (
              <div className="py-6 text-center text-[var(--ink-muted)]">
                No participating student accounts found for this selection.
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto border border-[var(--border-rule)] rounded">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-[var(--bg-elevated)] border-b border-[var(--border-rule)] text-[var(--ink-muted)] uppercase">
                    <tr>
                      <th className="py-2 px-2.5">Roll No</th>
                      <th className="py-2 px-2.5">Student Name</th>
                      <th className="py-2 px-2.5">Batch / Branch</th>
                      <th className="py-2 px-2.5">Team</th>
                      <th className="py-2 px-2.5">Sport</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-rule)]">
                    {sheet.entries.map((e, idx) => (
                      <tr key={`${e.rollNumber}-${e.name}-${idx}`}>
                        <td className="py-1.5 px-2.5 font-mono">{e.rollNumber || "-"}</td>
                        <td className="py-1.5 px-2.5 font-semibold">{e.name}</td>
                        <td className="py-1.5 px-2.5">
                          {e.batch} {e.branch ? `• ${e.branch}` : ""}
                        </td>
                        <td className="py-1.5 px-2.5">{e.teamName}</td>
                        <td className="py-1.5 px-2.5">{e.sportName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
