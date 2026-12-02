import React, { useMemo, useState } from "react";
import { Maximize2, Minimize2, AlertTriangle } from "lucide-react";
import type { ChessBoardState, ChessFixtureDetail } from "../scoring/chess.ts";
import { ChessBoardCanvas } from "./ChessBoardCanvas.tsx";

interface TeamInfo {
  id: number;
  name: string;
  shortCode: string;
  roster: Array<{ playerProfileId: number; displayName: string; playingRole: string | null }>;
}

interface ChessSpectatorViewProps {
  teamA: TeamInfo;
  teamB: TeamInfo;
  roundLabel: string;
  detail: ChessFixtureDetail;
  highContrast?: boolean;
}

function formatMovePairs(moves: ChessBoardState["moves"]): Array<{ no: number; w: string; b?: string }> {
  const pairs: Array<{ no: number; w: string; b?: string }> = [];
  for (let i = 0; i < moves.length; i += 2) {
    pairs.push({
      no: Math.floor(i / 2) + 1,
      w: moves[i].san,
      b: moves[i + 1]?.san,
    });
  }
  return pairs;
}

export function ChessSpectatorView({
  teamA,
  teamB,
  roundLabel,
  detail,
  highContrast = false,
}: ChessSpectatorViewProps) {
  const [spotlightBoardNo, setSpotlightBoardNo] = useState<number | null>(null);

  const playerMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of teamA.roster) map.set(p.playerProfileId, p.displayName);
    for (const p of teamB.roster) map.set(p.playerProfileId, p.displayName);
    return map;
  }, [teamA.roster, teamB.roster]);

  const pName = (id: number | null, fallback: string) =>
    id ? playerMap.get(id) ?? fallback : fallback;

  const spotlightBoard =
    spotlightBoardNo !== null
      ? detail.boards.find((b) => b.boardNo === spotlightBoardNo) ?? null
      : null;

  const renderBoardCard = (b: ChessBoardState, compact: boolean) => {
    const whiteTeam = b.whiteSide === "A" ? teamA : teamB;
    const blackTeam = b.whiteSide === "A" ? teamB : teamA;
    const whiteName = pName(b.whitePlayerId, `${whiteTeam.shortCode} Board ${b.boardNo}`);
    const blackName = pName(b.blackPlayerId, `${blackTeam.shortCode} Board ${b.boardNo}`);

    return (
      <div
        key={b.boardNo}
        className={`rounded-lg border p-3 space-y-2 ${
          highContrast ? "bg-black border-white/40" : "bg-[#0D0D0F] border-white/10"
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-mono font-bold text-[#D97706]">
            {b.isArmageddon ? `B${b.boardNo} ARMAGEDDON` : `Board ${b.boardNo}`}
          </span>
          <div className="flex items-center gap-1.5">
            {b.inCheck && !b.result && (
              <span className="px-1.5 py-0.5 rounded bg-[#DC2626] text-white font-bold text-[10px]">
                CHECK
              </span>
            )}
            {b.result && (
              <span className="px-1.5 py-0.5 rounded bg-[#10B981] text-[#08080A] font-bold text-[10px]">
                {b.result === "0.5-0.5" ? "½–½" : b.result} FINAL
              </span>
            )}
            <button
              type="button"
              onClick={() =>
                setSpotlightBoardNo(spotlightBoardNo === b.boardNo ? null : b.boardNo)
              }
              className="p-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706]"
              title={spotlightBoardNo === b.boardNo ? "Exit Spotlight" : "Spotlight Board"}
            >
              {spotlightBoardNo === b.boardNo ? (
                <Minimize2 className="w-3 h-3" />
              ) : (
                <Maximize2 className="w-3 h-3" />
              )}
            </button>
          </div>
        </div>

        {/* Black Player Row */}
        <div className="flex items-center justify-between text-[11px]">
          <span className="truncate font-semibold">
            ⬛ {blackName}{" "}
            <span className="text-[#8B8680] font-normal">({blackTeam.shortCode})</span>
          </span>
          {b.illegalB > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-[#D97706]/20 text-[#F59E0B] font-mono text-[9px] flex items-center gap-0.5">
              <AlertTriangle className="w-2.5 h-2.5" /> {b.illegalB}/2
            </span>
          )}
        </div>

        {b.mode === "RESULT_ONLY" ? (
          <div className="aspect-square w-full rounded border border-white/10 bg-[#161618] flex flex-col items-center justify-center text-center p-4 space-y-1">
            <span className="font-mono text-xs uppercase text-[#D97706] font-bold">
              Result-Only Mode
            </span>
            <span className="text-[11px] text-[#8B8680]">
              {b.result ? `${b.result} (${b.reason ?? "Completed"})` : "Fast time scramble — awaiting final result"}
            </span>
          </div>
        ) : (
          <ChessBoardCanvas
            fen={b.fen}
            lastMove={b.lastMove}
            inCheck={b.inCheck}
            compact={compact}
            highContrast={highContrast}
          />
        )}

        {/* White Player Row */}
        <div className="flex items-center justify-between text-[11px]">
          <span className="truncate font-semibold">
            ⬜ {whiteName}{" "}
            <span className="text-[#8B8680] font-normal">({whiteTeam.shortCode})</span>
          </span>
          {b.illegalW > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-[#D97706]/20 text-[#F59E0B] font-mono text-[9px] flex items-center gap-0.5">
              <AlertTriangle className="w-2.5 h-2.5" /> {b.illegalW}/2
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Match Banner */}
      <div
        className={`p-4 rounded-lg border flex flex-wrap items-center justify-between gap-3 ${
          highContrast ? "bg-black border-white/40" : "bg-[#0D0D0F] border-white/10"
        }`}
      >
        <div>
          <div className="text-[10px] uppercase tracking-widest text-[#D97706] font-bold">
            {roundLabel} · {detail.boards[0]?.timeControl ?? "Rapid 15+10"}
          </div>
          <div className="font-editorial text-xl sm:text-2xl text-[#F5F2EB]">
            {teamA.name} vs {teamB.name}
          </div>
        </div>
        <div className="flex items-center gap-3 font-mono tabular-nums text-2xl sm:text-3xl font-bold">
          <span>{teamA.shortCode}</span>
          <span className="px-3 py-1 rounded bg-[#161618] border border-[#D97706]/40 text-[#F59E0B]">
            {detail.scoreA} – {detail.scoreB}
          </span>
          <span>{teamB.shortCode}</span>
        </div>
      </div>

      {/* Spotlight / Projector Focus Mode OR Multi-Board Grid */}
      {spotlightBoard ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7">{renderBoardCard(spotlightBoard, false)}</div>
          <div className="lg:col-span-5 space-y-3">
            <div className="p-3 rounded-lg bg-[#0D0D0F] border border-white/10 space-y-2">
              <div className="text-[10px] uppercase tracking-wider text-[#D97706] font-bold">
                Board {spotlightBoard.boardNo} Move List
              </div>
              <div className="max-h-44 overflow-y-auto font-mono text-xs flex flex-wrap gap-x-2.5 gap-y-1">
                {spotlightBoard.moves.length === 0 ? (
                  <span className="text-[#8B8680]">No moves recorded yet.</span>
                ) : (
                  formatMovePairs(spotlightBoard.moves).map((pair) => (
                    <span key={pair.no}>
                      <span className="text-[#8B8680]">{pair.no}.</span> {pair.w}{" "}
                      {pair.b ?? ""}
                    </span>
                  ))
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {detail.boards
                .filter((b) => b.boardNo !== spotlightBoard.boardNo)
                .map((b) => renderBoardCard(b, true))}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {detail.boards.map((b) => renderBoardCard(b, true))}
        </div>
      )}
    </div>
  );
}
