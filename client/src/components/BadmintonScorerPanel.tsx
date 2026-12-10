import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ShieldAlert,
  Timer,
} from "lucide-react";
import type { MatchEventRecord, Side } from "../../../shared/scoring/types.ts";
import type { BadmintonCardType, BadmintonDetail } from "../scoring/badminton.ts";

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

interface BadmintonScorerPanelProps {
  teamA: TeamInfo;
  teamB: TeamInfo;
  detail: BadmintonDetail;
  events: MatchEventRecord[];
  canActuallyScore: boolean;
  isLive: boolean;
  isMatchDecided?: boolean;
  busy: boolean;
  highContrast: boolean;
  onSendEvent: (eventType: string, payloadJson: Record<string, unknown>) => Promise<void>;
  onUndo: () => Promise<void>;
}

function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 12);
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export function BadmintonScorerPanel({
  teamA,
  teamB,
  detail,
  events,
  canActuallyScore,
  isLive,
  isMatchDecided = false,
  busy,
  highContrast,
  onSendEvent,
  onUndo,
}: BadmintonScorerPanelProps) {
  const interactive = canActuallyScore && isLive && !isMatchDecided;
  const [intervalSec, setIntervalSec] = useState<number>(0);
  const [intervalTitle, setIntervalTitle] = useState<string>("");
  const [showDrawer, setShowDrawer] = useState<boolean>(false);
  const [cardSide, setCardSide] = useState<Side>("A");
  const [armRetireSide, setArmRetireSide] = useState<Side | null>(null);
  const [armWalkoverSide, setArmWalkoverSide] = useState<Side | null>(null);
  const lastIntervalGameRef = React.useRef<number | null>(null);

  useEffect(() => {
    if (
      detail.midGameIntervalGame &&
      lastIntervalGameRef.current !== detail.midGameIntervalGame
    ) {
      lastIntervalGameRef.current = detail.midGameIntervalGame;
      setIntervalTitle(
        detail.deciderChangeEndsGame === detail.midGameIntervalGame
          ? "60s Interval & Change Ends (11 pts)"
          : "60s Mid-Game Interval (11 pts)"
      );
      setIntervalSec(60);
    }
  }, [detail.midGameIntervalGame, detail.deciderChangeEndsGame]);

  useEffect(() => {
    if (intervalSec <= 0) return;
    const id = window.setInterval(() => {
      setIntervalSec((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [intervalSec]);

  const playerMap = useMemo(() => {
    const map = new Map<number, RosterPlayer>();
    for (const p of teamA.roster) map.set(p.playerProfileId, p);
    for (const p of teamB.roster) map.set(p.playerProfileId, p);
    return map;
  }, [teamA.roster, teamB.roster]);

  const leftSide: Side = detail.sidesSwapped ? "B" : "A";
  const rightSide: Side = detail.sidesSwapped ? "A" : "B";

  const sideMeta = (side: Side) => {
    const isA = side === "A";
    const team = isA ? teamA : teamB;
    const score = isA ? detail.currentGame.a : detail.currentGame.b;
    const gamesWon = isA ? detail.gamesWonA : detail.gamesWonB;
    const court = isA ? detail.courtA : detail.courtB;
    return { team, score, gamesWon, court };
  };

  const left = sideMeta(leftSide);
  const right = sideMeta(rightSide);

  const cardSurface = highContrast
    ? "bg-black border-white/40 text-white"
    : "bg-[#0D0D0F] border-white/10 text-[#F5F2EB]";

  const subSurface = highContrast
    ? "bg-neutral-950 border-white/30"
    : "bg-[#111113] border-white/10";

  const playerLabel = (id: number, fallback: string) => {
    const p = playerMap.get(id);
    return p ? shortName(p.displayName) : fallback;
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Match Format & Pre-Match Toss */}
      <div className={`p-4 rounded-lg border space-y-3 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {Array.from({ length: detail.bestOfGames }, (_, idx) => {
              const gNum = idx + 1;
              const g = detail.games.find((item) => item.gameNumber === gNum);
              return (
                <span
                  key={gNum}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] tabular-nums border ${
                    gNum === detail.currentGameNumber
                      ? "bg-[#D97706] text-[#08080A] border-[#D97706] font-bold"
                      : "bg-[#161618] text-[#8B8680] border-white/10"
                  }`}
                >
                  G{gNum}
                  {g && (g.a > 0 || g.b > 0 || g.winner !== null)
                    ? ` ${detail.sidesSwapped ? `${g.b}-${g.a}` : `${g.a}-${g.b}`}`
                    : ""}
                </span>
              );
            })}
          </div>

          {interactive && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("SET_FORMAT", {
                    discipline: detail.discipline === "SINGLES" ? "DOUBLES" : "SINGLES",
                  })
                }
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] font-semibold text-[10px]"
              >
                {detail.discipline}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("SET_FORMAT", {
                    bestOfGames: detail.bestOfGames === 3 ? 1 : 3,
                  })
                }
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 font-mono text-[10px]"
              >
                {detail.bestOfGames === 3 ? "Bo3" : "1-Game KO"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("SET_FORMAT", {
                    targetPoints: detail.targetPoints === 21 ? 15 : 21,
                  })
                }
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 font-mono text-[10px]"
              >
                {detail.targetPoints}pt
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSendEvent("SWAP_SIDES", {})}
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] flex items-center gap-1 text-[10px]"
              >
                <ArrowLeftRight className="w-3 h-3 text-[#D97706]" /> Swap
              </button>
            </div>
          )}
        </div>

        {/* Toss & Doubles Partner Alignment */}
        {interactive && detail.currentGame.a === 0 && detail.currentGame.b === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-white/10">
            <select
              value={detail.servesFirst}
              disabled={busy}
              onChange={(e) => onSendEvent("SET_TOSS", { servesFirst: e.target.value as Side })}
              className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
            >
              <option value="A">Serves First: {teamA.shortCode}</option>
              <option value="B">Serves First: {teamB.shortCode}</option>
            </select>
            {detail.discipline === "DOUBLES" && (
              <div className="flex gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("SET_COURT_POSITIONS", {
                      side: "A",
                      rightId: detail.courtA[1],
                      leftId: detail.courtA[0],
                    })
                  }
                  className="px-2 py-1 rounded bg-[#161618] border border-white/15 text-[10px]"
                >
                  Flip {teamA.shortCode} R/L
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("SET_COURT_POSITIONS", {
                      side: "B",
                      rightId: detail.courtB[1],
                      leftId: detail.courtB[0],
                    })
                  }
                  className="px-2 py-1 rounded bg-[#161618] border border-white/15 text-[10px]"
                >
                  Flip {teamB.shortCode} R/L
                </button>
              </div>
            )}
          </div>
        )}

        {/* Automated Interval / Change Ends / End Game */}
        {intervalSec > 0 && (
          <div className="p-2.5 rounded bg-[#1B1314] border border-[#D97706] flex items-center justify-between">
            <span className="font-semibold text-[#F59E0B] flex items-center gap-1.5">
              <Timer className="w-4 h-4" /> {intervalTitle}
            </span>
            <span className="font-mono tabular-nums font-bold text-sm">{intervalSec}s</span>
          </div>
        )}

        {(detail.matchPointSide || detail.gamePointSide) && (
          <div className="flex justify-center">
            <span
              className={`px-3 py-1 rounded-full font-mono text-[11px] font-bold uppercase ${
                detail.matchPointSide ? "bg-[#DC2626] text-white animate-pulse" : "bg-[#D97706] text-[#08080A]"
              }`}
            >
              {detail.matchPointSide
                ? `MATCH POINT — ${(detail.matchPointSide === "A" ? teamA : teamB).shortCode}`
                : `GAME POINT — ${(detail.gamePointSide === "A" ? teamA : teamB).shortCode}`}
            </span>
          </div>
        )}

        {interactive && detail.pendingEndGameConfirm && (
          <div className="p-3 rounded bg-[#09221A] border border-[#10B981] flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-[#10B981]">
              Game {detail.currentGameNumber} won by{" "}
              {detail.currentGame.winner === "A" ? teamA.shortCode : teamB.shortCode} (
              {detail.currentGame.a}–{detail.currentGame.b})
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await onSendEvent("END_GAME", {
                  gameNumber: detail.currentGameNumber,
                  winner: detail.currentGame.winner,
                  scoreA: detail.currentGame.a,
                  scoreB: detail.currentGame.b,
                });
                setIntervalTitle("120s Between-Game Break");
                setIntervalSec(120);
              }}
              className="px-3 py-1.5 rounded bg-[#10B981] text-[#08080A] font-bold uppercase text-[11px]"
            >
              Confirm End Game
            </button>
          </div>
        )}

        {/* Scoreboard + Mini-Court Diagram */}
        <div className="grid grid-cols-3 items-center text-center gap-2">
          <div>
            <div className="flex items-center justify-center gap-1">
              <span className="font-editorial text-2xl">{left.team.shortCode}</span>
              <button
                type="button"
                disabled={!interactive || busy}
                onClick={() => interactive && onSendEvent("SET_SERVER", { side: leftSide })}
                className={detail.serverSide === leftSide ? "opacity-100" : "opacity-25"}
              >
                🏸
              </button>
            </div>
            <div className="font-mono tabular-nums text-4xl font-bold text-[#F59E0B]">
              {left.score}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[10px] uppercase text-[#8B8680]">Games</div>
            <div className="font-mono tabular-nums text-2xl font-bold">
              {left.gamesWon} - {right.gamesWon}
            </div>
            <div className="text-[10px] font-mono text-[#D97706]">
              Srv: {detail.serverCourt}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-center gap-1">
              <span className="font-editorial text-2xl">{right.team.shortCode}</span>
              <button
                type="button"
                disabled={!interactive || busy}
                onClick={() => interactive && onSendEvent("SET_SERVER", { side: rightSide })}
                className={detail.serverSide === rightSide ? "opacity-100" : "opacity-25"}
              >
                🏸
              </button>
            </div>
            <div className="font-mono tabular-nums text-4xl font-bold text-[#F59E0B]">
              {right.score}
            </div>
          </div>
        </div>

        {/* Interactive Mini-Court (Right/Even vs Left/Odd Service Boxes) */}
        <div className="grid grid-cols-2 gap-1.5 p-2 rounded bg-[#09221A]/40 border border-[#10B981]/30">
          {[left, right].map((meta, idx) => {
            const side = idx === 0 ? leftSide : rightSide;
            const isServingSide = detail.serverSide === side;
            // On left half of screen, Right service court is bottom, Left is top; on right half, Right is top, Left is bottom
            const boxes: Array<{ box: "RIGHT" | "LEFT"; pid: number }> =
              idx === 0
                ? [
                    { box: "LEFT", pid: meta.court[1] },
                    { box: "RIGHT", pid: meta.court[0] },
                  ]
                : [
                    { box: "RIGHT", pid: meta.court[0] },
                    { box: "LEFT", pid: meta.court[1] },
                  ];
            return (
              <div key={side} className="space-y-1">
                {boxes.map(({ box, pid }) => {
                  const isActiveBox = detail.serverCourt === box;
                  return (
                    <button
                      key={box}
                      type="button"
                      disabled={!interactive || busy}
                      onClick={() => interactive && onSendEvent("SET_SERVER", { side })}
                      className={`w-full p-2 rounded border text-left flex items-center justify-between ${
                        isActiveBox && isServingSide
                          ? "bg-[#10B981]/25 border-[#10B981] text-[#10B981] font-bold"
                          : isActiveBox
                          ? "bg-[#D97706]/15 border-[#D97706]/50 text-[#F59E0B]"
                          : "bg-[#161618]/80 border-white/10 text-[#8B8680]"
                      }`}
                    >
                      <span className="text-[10px] font-mono">
                        {box === "RIGHT" ? "R (Even)" : "L (Odd)"}
                      </span>
                      <span className="text-[11px] truncate">
                        {detail.discipline === "DOUBLES"
                          ? playerLabel(pid, `P${pid}`)
                          : isActiveBox
                          ? isServingSide
                            ? "🏸 Server"
                            : "Receiver"
                          : "—"}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* 1-Tap Rally Scoring + Undo */}
      {interactive && (
        <div className={`p-3 rounded-lg border space-y-2.5 ${subSurface}`}>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => onSendEvent("POINT", { side: leftSide })}
              className={`py-5 rounded-lg font-editorial text-2xl font-bold active:scale-[0.98] ${
                leftSide === "A" ? "bg-[#B91C1C] hover:bg-[#DC2626] text-white" : "bg-[#D97706] hover:bg-[#F59E0B] text-[#08080A]"
              }`}
            >
              +1 {left.team.shortCode}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSendEvent("POINT", { side: rightSide })}
              className={`py-5 rounded-lg font-editorial text-2xl font-bold active:scale-[0.98] ${
                rightSide === "A" ? "bg-[#B91C1C] hover:bg-[#DC2626] text-white" : "bg-[#D97706] hover:bg-[#F59E0B] text-[#08080A]"
              }`}
            >
              +1 {right.team.shortCode}
            </button>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy || events.filter((e) => !e.voided).length === 0}
              onClick={onUndo}
              className="px-3 py-1 rounded bg-[#B91C1C]/20 border border-[#B91C1C]/60 text-[#FCA5A5] font-bold text-[11px] flex items-center gap-1 disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Undo (-1)
            </button>
          </div>
        </div>
      )}

      {/* Secondary Bottom Drawer */}
      {interactive && (
        <div className={`rounded-lg border ${subSurface}`}>
          <button
            type="button"
            onClick={() => setShowDrawer((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between font-semibold"
          >
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" />
              Let, Shuttles ({detail.shuttleCount}), Cards &amp; Retirements
            </span>
            {showDrawer ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showDrawer && (
            <div className="p-3 border-t border-white/10 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSendEvent("LET_REPLAY", {})}
                  className="py-1.5 rounded bg-[#161618] border border-white/15 font-semibold"
                >
                  Let / Replay
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSendEvent("SHUTTLE_CHANGE", {})}
                  className="py-1.5 rounded bg-[#161618] border border-white/15 font-semibold"
                >
                  +1 Shuttle Change ({detail.shuttleCount})
                </button>
              </div>

              <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-1.5">
                {(["A", "B"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setCardSide(s)}
                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                      cardSide === s ? "bg-[#D97706] text-[#08080A]" : "bg-[#161618] text-[#8B8680]"
                    }`}
                  >
                    {s === "A" ? teamA.shortCode : teamB.shortCode}
                  </button>
                ))}
                {(
                  [
                    { card: "YELLOW" as BadmintonCardType, label: "Yellow Warn", cls: "bg-[#EAB308]/20 border-[#EAB308] text-[#FDE047]" },
                    { card: "RED" as BadmintonCardType, label: "Red (+1 & Srv)", cls: "bg-[#DC2626]/25 border-[#DC2626] text-[#FCA5A5]" },
                    { card: "BLACK" as BadmintonCardType, label: "Black (DQ)", cls: "bg-black border-white/40 text-white" },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.card}
                    type="button"
                    disabled={busy}
                    onClick={() => onSendEvent("CARD", { side: cardSide, card: c.card })}
                    className={`px-2 py-1 rounded border font-bold text-[11px] ${c.cls}`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              {/* Two-Tap Retired / Walkover */}
              <div className="pt-2 border-t border-white/10 grid grid-cols-2 gap-2">
                {([
                  { side: "A" as Side, team: teamA, opp: "B" as Side },
                  { side: "B" as Side, team: teamB, opp: "A" as Side },
                ]).map(({ side, team, opp }) => (
                  <div key={side} className="space-y-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (armRetireSide === side) {
                          void onSendEvent("MATCH_END", { winnerSide: opp, reason: "RETIRED" });
                          setArmRetireSide(null);
                        } else {
                          setArmRetireSide(side);
                        }
                      }}
                      className={`w-full py-1 rounded border text-[10px] font-bold ${
                        armRetireSide === side
                          ? "bg-[#DC2626] border-[#DC2626] text-white"
                          : "bg-[#161618] border-white/15 text-[#FCA5A5]"
                      }`}
                    >
                      {armRetireSide === side ? `Confirm ${team.shortCode} Retired?` : `Retired (${team.shortCode})`}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (armWalkoverSide === side) {
                          void onSendEvent("MATCH_END", { winnerSide: opp, reason: "WALKOVER" });
                          setArmWalkoverSide(null);
                        } else {
                          setArmWalkoverSide(side);
                        }
                      }}
                      className={`w-full py-1 rounded border text-[10px] font-bold ${
                        armWalkoverSide === side
                          ? "bg-[#D97706] border-[#D97706] text-[#08080A]"
                          : "bg-[#161618] border-white/15 text-[#D6CFC2]"
                      }`}
                    >
                      {armWalkoverSide === side ? `Confirm ${team.shortCode} W/O?` : `Walkover (${team.shortCode})`}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
