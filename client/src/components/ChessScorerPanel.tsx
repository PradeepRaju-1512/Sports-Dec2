import React, { useMemo, useState } from "react";
import { Chess, type Square } from "chess.js";
import {
  AlertTriangle,
  Eye,
  FlipVertical,
  Flag,
  RotateCcw,
  Wrench,
} from "lucide-react";
import {
  INITIAL_FEN,
  type ChessBoardState,
  type ChessFixtureDetail,
  type ChessResult,
} from "../scoring/chess.ts";
import { ChessBoardCanvas } from "./ChessBoardCanvas.tsx";
import { ChessSpectatorView } from "./ChessSpectatorView.tsx";

interface RosterPlayer {
  playerProfileId: number;
  displayName: string;
  playingRole: string | null;
}

interface TeamInfo {
  id: number;
  name: string;
  shortCode: string;
  roster: RosterPlayer[];
}

interface ChessScorerPanelProps {
  teamA: TeamInfo;
  teamB: TeamInfo;
  roundLabel: string;
  detail: ChessFixtureDetail;
  canActuallyScore: boolean;
  isLive: boolean;
  isMatchDecided?: boolean;
  busy: boolean;
  highContrast: boolean;
  onSendEvent: (eventType: string, payloadJson: Record<string, unknown>) => Promise<void>;
}

const TIME_CONTROLS = ["Classical", "Rapid 15+10", "Blitz 3+2", "Armageddon"];
const WIN_REASONS = ["Checkmate", "Resignation", "Timeout", "2nd Illegal Move", "Walkover"];
const DRAW_REASONS = [
  "Mutual Agreement",
  "Stalemate",
  "Threefold Repetition",
  "50-Move Rule",
  "Insufficient Material",
  "Timeout vs. Insufficient Material",
];

function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 12);
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export function ChessScorerPanel({
  teamA,
  teamB,
  roundLabel,
  detail,
  canActuallyScore,
  isLive,
  isMatchDecided = false,
  busy,
  highContrast,
  onSendEvent,
}: ChessScorerPanelProps) {
  const interactive = canActuallyScore && isLive && !isMatchDecided;
  const [selectedBoardNo, setSelectedBoardNo] = useState<number>(1);
  const [projectorMode, setProjectorMode] = useState<boolean>(false);
  const [flipped, setFlipped] = useState<boolean>(false);
  const [selectedSq, setSelectedSq] = useState<string | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: string; to: string } | null>(null);
  const [showSyncModal, setShowSyncModal] = useState<boolean>(false);
  const [fenDraft, setFenDraft] = useState<string>(INITIAL_FEN);
  const [showFlagModal, setShowFlagModal] = useState<boolean>(false);
  const [resultReason, setResultReason] = useState<string>("Checkmate");

  const board: ChessBoardState =
    detail.boards.find((b) => b.boardNo === selectedBoardNo) ?? detail.boards[0];

  const playerMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of teamA.roster) map.set(p.playerProfileId, p.displayName);
    for (const p of teamB.roster) map.set(p.playerProfileId, p.displayName);
    return map;
  }, [teamA.roster, teamB.roster]);

  const chessInstance = useMemo(() => {
    try {
      return new Chess(board.fen);
    } catch {
      return new Chess(INITIAL_FEN);
    }
  }, [board.fen]);

  const legalTargets = useMemo<string[]>(() => {
    if (!selectedSq || !interactive || board.mode === "RESULT_ONLY") return [];
    try {
      const moves = chessInstance.moves({ square: selectedSq as Square, verbose: true });
      return moves.map((m) => m.to);
    } catch {
      return [];
    }
  }, [chessInstance, selectedSq, interactive, board.mode]);

  if (!canActuallyScore || projectorMode) {
    return (
      <div className="space-y-3">
        {canActuallyScore && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setProjectorMode(false)}
              className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold text-xs"
            >
              Exit Projector View
            </button>
          </div>
        )}
        <ChessSpectatorView
          teamA={teamA}
          teamB={teamB}
          roundLabel={roundLabel}
          detail={detail}
          highContrast={highContrast}
        />
      </div>
    );
  }

  const executeMove = async (from: string, to: string, promotion?: string) => {
    if (!interactive || busy) return;
    try {
      const g = new Chess(board.fen);
      const move = g.move({ from, to, promotion: promotion as "q" | "r" | "b" | "n" | undefined });
      setSelectedSq(null);
      setPendingPromo(null);
      await onSendEvent("MOVE_PLAYED", {
        board_no: board.boardNo,
        ply: board.moves.length + 1,
        san: move.san,
        fen: g.fen(),
        from: move.from,
        to: move.to,
        ...(promotion ? { promotion } : {}),
      });
    } catch {
      setSelectedSq(null);
    }
  };

  const handleSquareClick = (sq: string) => {
    if (!interactive || busy || board.mode === "RESULT_ONLY" || board.result) return;
    if (selectedSq && legalTargets.includes(sq)) {
      const moves = chessInstance.moves({ square: selectedSq as Square, verbose: true });
      const matching = moves.filter((m) => m.to === sq);
      if (matching.some((m) => m.promotion)) {
        setPendingPromo({ from: selectedSq, to: sq });
        return;
      }
      void executeMove(selectedSq, sq);
      return;
    }
    const piece = chessInstance.get(sq as Square);
    if (piece && piece.color === chessInstance.turn()) {
      setSelectedSq(sq);
    } else {
      setSelectedSq(null);
    }
  };

  const finishBoard = async (result: ChessResult, reason: string) => {
    if (!interactive || busy) return;
    await onSendEvent("BOARD_FINISHED", {
      board_no: board.boardNo,
      result,
      reason,
    });
  };

  const whiteTeam = board.whiteSide === "A" ? teamA : teamB;
  const blackTeam = board.whiteSide === "A" ? teamB : teamA;
  const whiteName = board.whitePlayerId
    ? playerMap.get(board.whitePlayerId) ?? `${whiteTeam.shortCode} B${board.boardNo}`
    : `${whiteTeam.shortCode} B${board.boardNo}`;
  const blackName = board.blackPlayerId
    ? playerMap.get(board.blackPlayerId) ?? `${blackTeam.shortCode} B${board.boardNo}`
    : `${blackTeam.shortCode} B${board.boardNo}`;

  const isBlitz = board.timeControl.toLowerCase().includes("blitz");
  const illegalBonusSec = isBlitz ? 60 : 120;

  return (
    <div className="space-y-4 text-xs">
      {/* ZONE 1: Fixture & Board Switcher Header */}
      <div className="p-3.5 rounded-lg bg-[#0D0D0F] border border-white/10 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-mono tabular-nums text-lg font-bold text-[#F5F2EB]">
            {teamA.shortCode}{" "}
            <span className="text-[#F59E0B]">
              {detail.scoreA} – {detail.scoreB}
            </span>{" "}
            {teamB.shortCode}
          </div>
          <div className="flex items-center gap-1.5">
            {interactive && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("MODE_SWITCHED", {
                    board_no: board.boardNo,
                    mode: board.mode === "LIVE_BOARD" ? "RESULT_ONLY" : "LIVE_BOARD",
                  })
                }
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] text-[10px] font-semibold"
              >
                Mode: {board.mode === "LIVE_BOARD" ? "Live Board" : "Result-Only"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setProjectorMode(true)}
              className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] text-[10px] flex items-center gap-1"
            >
              <Eye className="w-3 h-3 text-[#D97706]" /> Projector
            </button>
          </div>
        </div>

        {/* Board Selector Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {detail.boards.map((b) => {
            const wTeam = b.whiteSide === "A" ? teamA : teamB;
            const bTeam = b.whiteSide === "A" ? teamB : teamA;
            const status = b.result
              ? b.result === "0.5-0.5"
                ? "½–½"
                : b.result
              : b.moves.length > 0
              ? `Live • M${Math.ceil(b.moves.length / 2)}`
              : "Not Started";
            return (
              <button
                key={b.boardNo}
                type="button"
                onClick={() => {
                  setSelectedBoardNo(b.boardNo);
                  setSelectedSq(null);
                }}
                className={`p-2 rounded border text-left space-y-0.5 ${
                  b.boardNo === board.boardNo
                    ? "bg-[#D97706]/20 border-[#D97706]"
                    : "bg-[#161618] border-white/10 hover:border-white/25"
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[10px]">
                  <span className="font-bold text-[#F59E0B]">
                    {b.isArmageddon ? `B${b.boardNo} ARM` : `B${b.boardNo}`}
                  </span>
                  <span className={b.result ? "text-[#10B981] font-bold" : "text-[#8B8680]"}>
                    {status}
                  </span>
                </div>
                <div className="text-[10px] truncate text-[#D6CFC2]">
                  ⬜ {b.whitePlayerId ? shortName(playerMap.get(b.whitePlayerId) ?? wTeam.shortCode) : wTeam.shortCode}
                </div>
                <div className="text-[10px] truncate text-[#8B8680]">
                  ⬛ {b.blackPlayerId ? shortName(playerMap.get(b.blackPlayerId) ?? bTeam.shortCode) : bTeam.shortCode}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ZONE 2: Interactive Live Chess Board */}
      {board.mode === "LIVE_BOARD" && (
        <div className="p-3 rounded-lg bg-[#111113] border border-white/10 space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold">
              {flipped ? `⬜ ${whiteName}` : `⬛ ${blackName}`}
            </span>
            <span className="font-mono text-[#D97706]">
              {chessInstance.turn() === "w" ? "White to move" : "Black to move"}
            </span>
          </div>

          {interactive && (board.isCheckmate || board.isStalemate || board.isThreefoldRepetition || board.isInsufficientMaterial || board.isDraw50) && !board.result && (
            <div className="p-2.5 rounded bg-[#1B1314] border border-[#D97706] flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#F59E0B]">
                {board.isCheckmate
                  ? `Checkmate! Confirm ${chessInstance.turn() === "w" ? "0–1" : "1–0"}`
                  : board.isStalemate
                  ? "Stalemate! Confirm ½–½"
                  : board.isThreefoldRepetition
                  ? "Threefold Repetition Detected"
                  : board.isInsufficientMaterial
                  ? "Insufficient Mating Material"
                  : "50-Move Rule Reached"}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  board.isCheckmate
                    ? finishBoard(chessInstance.turn() === "w" ? "0-1" : "1-0", "Checkmate")
                    : finishBoard(
                        "0.5-0.5",
                        board.isStalemate
                          ? "Stalemate"
                          : board.isThreefoldRepetition
                          ? "Threefold Repetition"
                          : board.isInsufficientMaterial
                          ? "Insufficient Material"
                          : "50-Move Rule"
                      )
                }
                className="px-2.5 py-1 rounded bg-[#10B981] text-[#08080A] font-bold text-[11px]"
              >
                Confirm {board.isCheckmate ? (chessInstance.turn() === "w" ? "0–1" : "1–0") : "½–½"}
              </button>
            </div>
          )}

          <div className="max-w-[380px] mx-auto">
            <ChessBoardCanvas
              fen={board.fen}
              flipped={flipped}
              lastMove={board.lastMove}
              inCheck={board.inCheck}
              selectedSquare={selectedSq}
              legalTargets={legalTargets}
              highContrast={highContrast}
              onSquareClick={interactive ? handleSquareClick : undefined}
            />
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold">
              {flipped ? `⬛ ${blackName}` : `⬜ ${whiteName}`}
            </span>
            <div className="flex items-center gap-1.5">
              {interactive && (
                <>
                  <button
                    type="button"
                    disabled={busy || board.moves.length === 0}
                    onClick={() => {
                      const prev = board.moves[board.moves.length - 2];
                      void onSendEvent("MOVE_UNDONE", {
                        board_no: board.boardNo,
                        reverted_to_ply: Math.max(0, board.moves.length - 1),
                        fen: prev?.fen ?? INITIAL_FEN,
                      });
                    }}
                    className="px-2 py-1 rounded bg-[#161618] border border-white/15 disabled:opacity-40 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Undo Move
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlipped((f) => !f)}
                    className="px-2 py-1 rounded bg-[#161618] border border-white/15 flex items-center gap-1"
                  >
                    <FlipVertical className="w-3 h-3" /> Flip
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFenDraft(board.fen);
                      setShowSyncModal(true);
                    }}
                    className="px-2 py-1 rounded bg-[#161618] border border-white/15 flex items-center gap-1"
                  >
                    <Wrench className="w-3 h-3" /> Sync FEN
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Promotion Modal */}
      {pendingPromo && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="rdr-panel rounded-lg p-4 border border-[#D97706] space-y-3 text-center">
            <div className="font-editorial text-lg text-[#F59E0B]">Choose Promotion</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { k: "q", label: "♛ Q" },
                  { k: "r", label: "♜ R" },
                  { k: "b", label: "♝ B" },
                  { k: "n", label: "♞ N" },
                ] as const
              ).map((p) => (
                <button
                  key={p.k}
                  type="button"
                  onClick={() => void executeMove(pendingPromo.from, pendingPromo.to, p.k)}
                  className="px-4 py-3 rounded bg-[#161618] border border-white/20 hover:border-[#D97706] font-bold text-base"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Sync / Edit Position Modal */}
      {showSyncModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rdr-panel rounded-lg p-4 border border-white/15 space-y-3">
            <div className="font-editorial text-lg text-[#D97706]">Sync / Edit Board {board.boardNo} FEN</div>
            <input
              type="text"
              value={fenDraft}
              onChange={(e) => setFenDraft(e.target.value)}
              className="w-full bg-[#161618] border border-white/15 rounded px-2.5 py-1.5 font-mono text-[11px]"
            />
            <div className="flex flex-wrap justify-between gap-2">
              <button
                type="button"
                onClick={() => setFenDraft(INITIAL_FEN)}
                className="px-2.5 py-1 rounded bg-[#161618] border border-white/15 text-[11px]"
              >
                Reset Start FEN
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowSyncModal(false)}
                  className="px-3 py-1 rounded bg-white/10 text-[11px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onSendEvent("POSITION_SYNCED", {
                      board_no: board.boardNo,
                      fen: fenDraft.trim(),
                      note: "Manual FEN sync",
                    });
                    setShowSyncModal(false);
                  }}
                  className="px-3 py-1 rounded bg-[#D97706] text-[#08080A] font-bold text-[11px]"
                >
                  Apply FEN
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ZONE 3: Move Strip & Clocks / Arbiter Controls */}
      <div className="p-3 rounded-lg bg-[#0D0D0F] border border-white/10 space-y-2.5">
        <div className="max-h-20 overflow-y-auto font-mono text-[11px] flex flex-wrap gap-x-2.5 gap-y-1">
          {board.moves.length === 0 ? (
            <span className="text-[#8B8680]">No moves played on Board {board.boardNo}.</span>
          ) : (
            Array.from({ length: Math.ceil(board.moves.length / 2) }, (_, i) => {
              const w = board.moves[i * 2];
              const b = board.moves[i * 2 + 1];
              return (
                <span key={i}>
                  <span className="text-[#8B8680]">{i + 1}.</span>{" "}
                  <span className={i * 2 === board.moves.length - 1 ? "text-[#F59E0B] font-bold" : ""}>
                    {w?.san}
                  </span>{" "}
                  {b && (
                    <span className={i * 2 + 1 === board.moves.length - 1 ? "text-[#F59E0B] font-bold" : ""}>
                      {b.san}
                    </span>
                  )}
                </span>
              );
            })
          )}
        </div>

        {interactive && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
            <select
              value={board.timeControl}
              disabled={busy}
              onChange={(e) =>
                onSendEvent("TIME_CONTROL_SET", {
                  board_no: board.boardNo,
                  time_control: e.target.value,
                })
              }
              className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
            >
              {TIME_CONTROLS.map((tc) => (
                <option key={tc} value={tc}>
                  {tc}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("CLOCK_BONUS", {
                    board_no: board.boardNo,
                    player_color: "w",
                    bonus_seconds: 120,
                  })
                }
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 text-[10px]"
              >
                +2m White ({Math.round(board.bonusSecondsW / 60)}m)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("CLOCK_BONUS", {
                    board_no: board.boardNo,
                    player_color: "b",
                    bonus_seconds: 120,
                  })
                }
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 text-[10px]"
              >
                +2m Black ({Math.round(board.bonusSecondsB / 60)}m)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowFlagModal((v) => !v)}
                className="px-2 py-1 rounded bg-[#DC2626]/20 border border-[#DC2626] text-[#FCA5A5] text-[10px] font-bold flex items-center gap-1"
              >
                <Flag className="w-3 h-3" /> Flag Fall
              </button>
            </div>
          </div>
        )}

        {showFlagModal && interactive && (
          <div className="p-2 rounded bg-[#161618] border border-[#DC2626]/50 flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold">Flag Fall Outcome:</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void finishBoard("1-0", "Timeout");
                  setShowFlagModal(false);
                }}
                className="px-2 py-1 rounded bg-[#10B981] text-[#08080A] font-bold text-[10px]"
              >
                1–0 (Black Flagged)
              </button>
              <button
                type="button"
                onClick={() => {
                  void finishBoard("0-1", "Timeout");
                  setShowFlagModal(false);
                }}
                className="px-2 py-1 rounded bg-[#D97706] text-[#08080A] font-bold text-[10px]"
              >
                0–1 (White Flagged)
              </button>
              <button
                type="button"
                onClick={() => {
                  void finishBoard("0.5-0.5", "Timeout vs. Insufficient Material");
                  setShowFlagModal(false);
                }}
                className="px-2 py-1 rounded bg-white/15 text-[10px]"
              >
                ½–½ (Insuff. Mat.)
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ZONE 4: Illegal Move & Rule Infraction Tracker */}
      {interactive && (
        <div className="p-3 rounded-lg bg-[#0D0D0F] border border-white/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 text-[#D97706]" />
            Illegal Moves:
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { color: "w" as const, label: "White", count: board.illegalW, forfeitRes: "0-1" as ChessResult },
                { color: "b" as const, label: "Black", count: board.illegalB, forfeitRes: "1-0" as ChessResult },
              ] as const
            ).map((side) => (
              <button
                key={side.color}
                type="button"
                disabled={busy}
                onClick={async () => {
                  const nextCount = Math.min(2, side.count + 1);
                  await onSendEvent("ILLEGAL_MOVE_LOGGED", {
                    board_no: board.boardNo,
                    player_color: side.color,
                    count: nextCount,
                    bonus_seconds: nextCount === 1 ? illegalBonusSec : 0,
                  });
                  if (nextCount >= 2) {
                    await finishBoard(side.forfeitRes, "2nd Illegal Move");
                  }
                }}
                className={`px-2.5 py-1 rounded border text-[11px] font-semibold ${
                  side.count >= 2
                    ? "bg-[#DC2626]/25 border-[#DC2626] text-[#FCA5A5]"
                    : "bg-[#161618] border-white/15 hover:border-[#D97706]"
                }`}
              >
                {side.label} ({side.count}/2)
                {side.count === 0 ? ` · +${illegalBonusSec / 60}m Opp` : side.count === 1 ? " · 2nd=Forfeit" : ""}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ZONE 5: Hybrid Final Result & Termination Panel (Always Visible) */}
      {interactive && (
        <div className="p-3 rounded-lg bg-[#111113] border border-white/10 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] uppercase tracking-wider text-[#D97706] font-bold">
              Board {board.boardNo} Final Result
            </span>
            <select
              value={resultReason}
              onChange={(e) => setResultReason(e.target.value)}
              className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
            >
              {[...WIN_REASONS, ...DRAW_REASONS].map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => finishBoard("1-0", resultReason)}
              className="py-2 rounded bg-[#B91C1C] hover:bg-[#DC2626] text-white font-bold"
            >
              1 – 0 (White)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => finishBoard("0.5-0.5", DRAW_REASONS.includes(resultReason) ? resultReason : "Mutual Agreement")}
              className="py-2 rounded bg-white/15 hover:bg-white/25 font-bold"
            >
              ½ – ½ (Draw)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => finishBoard("0-1", resultReason)}
              className="py-2 rounded bg-[#D97706] hover:bg-[#F59E0B] text-[#08080A] font-bold"
            >
              0 – 1 (Black)
            </button>
          </div>

          {detail.isFixtureTied && (
            <div className="p-2.5 rounded bg-[#1B1314] border border-[#D97706] space-y-2">
              <div className="font-semibold text-[#F59E0B]">
                {detail.tieBreakSummary}
              </div>
              {!detail.hasArmageddon && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("ARMAGEDDON_SPAWNED", {
                      board_no: detail.boards.length + 1,
                      white_side: "A",
                      time_control: "Armageddon (5m vs 4m)",
                    })
                  }
                  className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold text-[11px]"
                >
                  Spawn Armageddon Board (Draw = Black Wins)
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
