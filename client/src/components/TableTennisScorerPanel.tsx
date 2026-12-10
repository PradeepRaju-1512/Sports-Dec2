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
import type { TTCardType, TTDetail, TTPointTag } from "../scoring/tableTennis.ts";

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

interface TableTennisScorerPanelProps {
  teamA: TeamInfo;
  teamB: TeamInfo;
  detail: TTDetail;
  events: MatchEventRecord[];
  canActuallyScore: boolean;
  isLive: boolean;
  isMatchDecided?: boolean;
  busy: boolean;
  highContrast: boolean;
  onSendEvent: (eventType: string, payloadJson: Record<string, unknown>) => Promise<void>;
  onPatchEvent: (seq: number, payloadJson: Record<string, unknown>) => Promise<void>;
  onUndo: () => Promise<void>;
}

const TT_TAGS: Array<{ key: TTPointTag; label: string }> = [
  { key: "SERVICE_FAULT", label: "Service Fault" },
  { key: "EDGE", label: "Edge" },
  { key: "DOUBLE_BOUNCE", label: "Double Bounce" },
];

function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 12);
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export function TableTennisScorerPanel({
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
  onPatchEvent,
  onUndo,
}: TableTennisScorerPanelProps) {
  const interactive = canActuallyScore && isLive && !isMatchDecided;
  const [breakSec, setBreakSec] = useState<number>(0);
  const [breakLabel, setBreakLabel] = useState<string>("");
  const [showDrawer, setShowDrawer] = useState<boolean>(false);
  const [cardSide, setCardSide] = useState<Side>("A");

  useEffect(() => {
    if (breakSec <= 0) return;
    const id = window.setInterval(() => {
      setBreakSec((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [breakSec]);

  const playerMap = useMemo(() => {
    const map = new Map<number, RosterPlayer>();
    for (const p of teamA.roster) map.set(p.playerProfileId, p);
    for (const p of teamB.roster) map.set(p.playerProfileId, p);
    return map;
  }, [teamA.roster, teamB.roster]);

  const latestPoint = useMemo(() => {
    const active = events.filter((e) => !e.voided && e.eventType === "POINT");
    return active.length > 0 ? active[active.length - 1] : null;
  }, [events]);

  const leftSide: Side = detail.sidesSwapped ? "B" : "A";
  const rightSide: Side = detail.sidesSwapped ? "A" : "B";

  const sideMeta = (side: Side) => {
    const isA = side === "A";
    return {
      team: isA ? teamA : teamB,
      score: isA ? detail.currentGame.a : detail.currentGame.b,
      gamesWon: isA ? detail.gamesWonA : detail.gamesWonB,
      timeoutUsed: isA ? detail.timeoutUsedA : detail.timeoutUsedB,
    };
  };

  const left = sideMeta(leftSide);
  const right = sideMeta(rightSide);

  const cardSurface = highContrast
    ? "bg-black border-white/40 text-white"
    : "bg-[#0D0D0F] border-white/10 text-[#F5F2EB]";

  const subSurface = highContrast
    ? "bg-neutral-950 border-white/30"
    : "bg-[#111113] border-white/10";

  const pName = (id: number | null) => {
    if (!id) return "—";
    const p = playerMap.get(id);
    return p ? shortName(p.displayName) : `#${id}`;
  };

  return (
    <div className="space-y-4 text-xs">
      {/* Match Setup & Format Header */}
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
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 font-semibold text-[10px]"
              >
                {detail.discipline}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("SET_FORMAT", {
                    bestOfGames: detail.bestOfGames === 5 ? 7 : 5,
                  })
                }
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 font-mono text-[10px]"
              >
                Bo{detail.bestOfGames}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSendEvent("SWAP_SIDES", {})}
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] flex items-center gap-1 text-[10px]"
              >
                <ArrowLeftRight className="w-3 h-3 text-[#D97706]" /> Swap Ends
              </button>
            </div>
          )}
        </div>

        {/* Pre-Match Toss & Doubles Pairings */}
        {interactive && detail.currentGame.a === 0 && detail.currentGame.b === 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-white/10">
            <select
              value={detail.servesFirstMatch}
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
                    onSendEvent("SET_DOUBLES_PAIR", {
                      a1: detail.pairA[1],
                      a2: detail.pairA[0],
                      b1: detail.pairB[0],
                      b2: detail.pairB[1],
                    })
                  }
                  className="px-2 py-1 rounded bg-[#161618] border border-white/15 text-[10px]"
                >
                  Flip {teamA.shortCode} A1/A2
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("SET_DOUBLES_PAIR", {
                      a1: detail.pairA[0],
                      a2: detail.pairA[1],
                      b1: detail.pairB[1],
                      b2: detail.pairB[0],
                    })
                  }
                  className="px-2 py-1 rounded bg-[#161618] border border-white/15 text-[10px]"
                >
                  Flip {teamB.shortCode} B1/B2
                </button>
              </div>
            )}
          </div>
        )}

        {/* Break / Timeout / Change Ends Alerts */}
        {breakSec > 0 && (
          <div className="p-2.5 rounded bg-[#1B1314] border border-[#D97706] flex items-center justify-between">
            <span className="font-semibold text-[#F59E0B] flex items-center gap-1.5">
              <Timer className="w-4 h-4" /> {breakLabel}
            </span>
            <span className="font-mono tabular-nums font-bold text-sm">{breakSec}s</span>
          </div>
        )}

        {detail.deciderChangeEndsGame === detail.currentGameNumber && (
          <div className="p-2 rounded bg-[#D97706]/20 border border-[#D97706] text-center font-bold text-[#F59E0B]">
            Deciding Game Reached 5 Points — Ends Swapped!
          </div>
        )}

        {(detail.inDeuce || detail.matchPointSide || detail.gamePointSide) && (
          <div className="flex flex-wrap justify-center gap-2">
            {detail.inDeuce && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#10B981]/20 border border-[#10B981] text-[#10B981] font-mono text-[10px] font-bold uppercase">
                Deuce · 1-Point Serve Alternation
              </span>
            )}
            {(detail.matchPointSide || detail.gamePointSide) && (
              <span
                className={`px-3 py-0.5 rounded-full font-mono text-[10px] font-bold uppercase ${
                  detail.matchPointSide ? "bg-[#DC2626] text-white animate-pulse" : "bg-[#D97706] text-[#08080A]"
                }`}
              >
                {detail.matchPointSide
                  ? `MATCH POINT — ${(detail.matchPointSide === "A" ? teamA : teamB).shortCode}`
                  : `GAME POINT — ${(detail.gamePointSide === "A" ? teamA : teamB).shortCode}`}
              </span>
            )}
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
                setBreakLabel("60s Game Break (Ends Swapped)");
                setBreakSec(60);
              }}
              className="px-3 py-1.5 rounded bg-[#10B981] text-[#08080A] font-bold uppercase text-[11px]"
            >
              Confirm End Game
            </button>
          </div>
        )}

        {/* Scoreboard */}
        <div className="grid grid-cols-3 items-center text-center gap-2">
          <div>
            <div className="flex items-center justify-center gap-1">
              <span className="font-editorial text-2xl">{left.team.shortCode}</span>
              {detail.serverSide === leftSide && <span className="text-sm">🏓</span>}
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
            <div className="px-2 py-0.5 rounded bg-[#161618] border border-white/10 font-mono text-[10px] text-[#D97706]">
              Serve {detail.serveNumberInTurn} of {detail.serveTotalInTurn}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-center gap-1">
              <span className="font-editorial text-2xl">{right.team.shortCode}</span>
              {detail.serverSide === rightSide && <span className="text-sm">🏓</span>}
            </div>
            <div className="font-mono tabular-nums text-4xl font-bold text-[#F59E0B]">
              {right.score}
            </div>
          </div>
        </div>

        {detail.discipline === "DOUBLES" && (
          <div className="p-2 rounded bg-[#161618] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span>
              Server: <strong className="text-[#10B981]">{pName(detail.activeServerPlayerId)}</strong>
            </span>
            <span>
              Receiver: <strong className="text-[#F59E0B]">{pName(detail.activeReceiverPlayerId)}</strong>
            </span>
          </div>
        )}
      </div>

      {/* 1-Tap Rally Scoring + Timeouts (0/1) + Undo */}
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

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={busy || left.timeoutUsed}
              onClick={async () => {
                await onSendEvent("TIMEOUT", { side: leftSide });
                setBreakLabel(`60s Timeout — ${left.team.shortCode}`);
                setBreakSec(60);
              }}
              className="py-1.5 px-2 rounded bg-[#161618] border border-white/15 disabled:opacity-40 text-[11px]"
            >
              T/O {left.team.shortCode} ({left.timeoutUsed ? "1/1" : "0/1"})
            </button>
            <button
              type="button"
              disabled={busy || right.timeoutUsed}
              onClick={async () => {
                await onSendEvent("TIMEOUT", { side: rightSide });
                setBreakLabel(`60s Timeout — ${right.team.shortCode}`);
                setBreakSec(60);
              }}
              className="py-1.5 px-2 rounded bg-[#161618] border border-white/15 disabled:opacity-40 text-[11px]"
            >
              T/O {right.team.shortCode} ({right.timeoutUsed ? "1/1" : "0/1"})
            </button>
            <button
              type="button"
              disabled={busy || events.filter((e) => !e.voided).length === 0}
              onClick={onUndo}
              className="py-1.5 px-2 rounded bg-[#B91C1C]/20 border border-[#B91C1C]/60 text-[#FCA5A5] font-bold text-[11px] flex items-center justify-center gap-1 disabled:opacity-40"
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
              Let, Point Tags, Conduct Cards &amp; Expedite
            </span>
            {showDrawer ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showDrawer && (
            <div className="p-3 border-t border-white/10 space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSendEvent("LET_REPLAY", {})}
                  className="px-2.5 py-1 rounded bg-[#161618] border border-white/15 font-semibold"
                >
                  Let / Replay
                </button>
                {TT_TAGS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    disabled={busy || !latestPoint}
                    onClick={() =>
                      latestPoint &&
                      onPatchEvent(latestPoint.seq, {
                        ...(latestPoint.payloadJson ?? {}),
                        tag: t.key,
                      })
                    }
                    className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] disabled:opacity-40 text-[11px]"
                  >
                    Tag: {t.label}
                  </button>
                ))}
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
                    { card: "YELLOW" as TTCardType, label: "Yellow", cls: "bg-[#EAB308]/20 border-[#EAB308] text-[#FDE047]" },
                    { card: "YR_1" as TTCardType, label: "Y+R 1st (+1)", cls: "bg-[#D97706]/25 border-[#D97706] text-[#F59E0B]" },
                    { card: "YR_2" as TTCardType, label: "Y+R 2nd (+2)", cls: "bg-[#DC2626]/25 border-[#DC2626] text-[#FCA5A5]" },
                    { card: "RED" as TTCardType, label: "Red (DQ)", cls: "bg-[#DC2626] border-[#DC2626] text-white" },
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

              {/* Expedite System */}
              <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("EXPEDITE_TOGGLE", { active: !detail.expediteActive })
                  }
                  className={`px-2.5 py-1 rounded border font-bold text-[11px] ${
                    detail.expediteActive
                      ? "bg-[#D97706] text-[#08080A] border-[#D97706]"
                      : "bg-[#161618] border-white/15"
                  }`}
                >
                  Expedite System: {detail.expediteActive ? "ON" : "OFF"}
                </button>
                {detail.expediteActive && (
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono tabular-nums">
                      Returns: {detail.expediteShots}/13
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSendEvent("EXPEDITE_SHOT", { delta: 1 })}
                      className="px-2 py-0.5 rounded bg-[#10B981] text-[#08080A] font-bold"
                    >
                      +1 Return
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSendEvent("EXPEDITE_SHOT", { delta: 0 })}
                      className="px-2 py-0.5 rounded bg-[#161618] border border-white/15"
                    >
                      Reset
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
