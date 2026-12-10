import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Timer,
  Users,
} from "lucide-react";
import { formatClockMs, type MatchEventRecord, type Side } from "../../../shared/scoring/types.ts";
import {
  computeKhoKhoRemainingMs,
  computeKhoKhoRestRemainingMs,
  type KhoKhoDetail,
  type KhoKhoDismissalMethod,
  type KhoKhoFoulType,
} from "../scoring/khoKho.ts";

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

interface KhoKhoScorerPanelProps {
  teamA: TeamInfo;
  teamB: TeamInfo;
  scoreA: number;
  scoreB: number;
  detail: KhoKhoDetail;
  events: MatchEventRecord[];
  clockOffsetMs: number;
  canActuallyScore: boolean;
  isLive: boolean;
  isMatchDecided?: boolean;
  busy: boolean;
  highContrast: boolean;
  onSendEvent: (eventType: string, payloadJson: Record<string, unknown>) => Promise<void>;
  onUndo: () => Promise<void>;
}

const DISMISSAL_METHODS: Array<{ key: KhoKhoDismissalMethod; label: string }> = [
  { key: "TOUCH", label: "Touch" },
  { key: "DIVE", label: "Dive / Sky Dive" },
  { key: "POLE_DIVE", label: "Pole Dive" },
  { key: "OUT_OF_FIELD", label: "Out of Field" },
  { key: "LATE_ENTRY", label: "Late Entry" },
  { key: "SELF_OUT", label: "Self Out / Retired" },
];

const CHASER_FOULS: Array<{ key: KhoKhoFoulType; label: string }> = [
  { key: "EARLY_GET_UP", label: "Early Get-Up" },
  { key: "WRONG_DIRECTION", label: "Wrong Direction" },
  { key: "LINE_CUT", label: "Line Cut" },
  { key: "TOUCHING_SITTING_CHASER", label: "Touching Sitting Chaser" },
  { key: "WRONG_KHO", label: "Wrong Kho" },
];

function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 12);
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export function KhoKhoScorerPanel({
  teamA,
  teamB,
  scoreA,
  scoreB,
  detail,
  events,
  clockOffsetMs,
  canActuallyScore,
  isLive,
  isMatchDecided = false,
  busy,
  highContrast,
  onSendEvent,
  onUndo,
}: KhoKhoScorerPanelProps) {
  const interactive = canActuallyScore && isLive && !isMatchDecided;
  const scoringAllowed = interactive && !detail.turnLocked;

  const [nowMs, setNowMs] = useState(() => Date.now() + clockOffsetMs);
  const [selectedMethod, setSelectedMethod] = useState<KhoKhoDismissalMethod>("TOUCH");
  const [showChaserGrid, setShowChaserGrid] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [subSide, setSubSide] = useState<Side>(detail.chasingSide);
  const [subOutId, setSubOutId] = useState<number>(0);
  const [subInId, setSubInId] = useState<number>(0);
  const [sanctionSide, setSanctionSide] = useState<Side>(detail.chasingSide);
  const [sanctionPlayerId, setSanctionPlayerId] = useState<number>(0);
  const autoHooterSentRef = useRef<number | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 250);
    return () => window.clearInterval(id);
  }, [clockOffsetMs]);

  const remainingMs = computeKhoKhoRemainingMs(detail.turnClock, nowMs);
  const restRemainingMs = computeKhoKhoRestRemainingMs(detail.restClock, nowMs);

  // Auto-hooter at 00:00
  useEffect(() => {
    if (
      interactive &&
      detail.turnClock.running &&
      !detail.turnLocked &&
      remainingMs === 0 &&
      autoHooterSentRef.current !== detail.turn
    ) {
      autoHooterSentRef.current = detail.turn;
      void onSendEvent("TURN_END", { anchorEpochMs: Date.now() + clockOffsetMs });
    }
    if (remainingMs > 0 && autoHooterSentRef.current === detail.turn) {
      autoHooterSentRef.current = null;
    }
  }, [interactive, detail.turnClock.running, detail.turnLocked, detail.turn, remainingMs, clockOffsetMs, onSendEvent]);

  const playerMap = useMemo(() => {
    const map = new Map<number, { player: RosterPlayer; jersey: number }>();
    teamA.roster.forEach((p, idx) => map.set(p.playerProfileId, { player: p, jersey: idx + 1 }));
    teamB.roster.forEach((p, idx) => map.set(p.playerProfileId, { player: p, jersey: idx + 1 }));
    return map;
  }, [teamA.roster, teamB.roster]);

  const chasingTeam = detail.chasingSide === "A" ? teamA : teamB;
  const defendingTeam = detail.defendingSide === "A" ? teamA : teamB;

  const activeBatchIds = useMemo(() => {
    if (detail.activeBatch.length > 0) return detail.activeBatch;
    const dismissedThisTurn = new Set(
      detail.dismissals
        .filter((d) => d.turn === detail.turn && d.defenderId)
        .map((d) => d.defenderId!)
    );
    const available = defendingTeam.roster
      .map((p) => p.playerProfileId)
      .filter((id) => !dismissedThisTurn.has(id) && !detail.expelledIds.includes(id));
    return available.slice(0, 3);
  }, [detail.activeBatch, detail.dismissals, detail.turn, detail.expelledIds, defendingTeam.roster]);

  const nextBatchIds = useMemo(() => {
    if (detail.nextBatch.length > 0) return detail.nextBatch;
    const activeSet = new Set(activeBatchIds);
    const dismissedThisTurn = new Set(
      detail.dismissals
        .filter((d) => d.turn === detail.turn && d.defenderId)
        .map((d) => d.defenderId!)
    );
    return defendingTeam.roster
      .map((p) => p.playerProfileId)
      .filter((id) => !activeSet.has(id) && !dismissedThisTurn.has(id) && !detail.expelledIds.includes(id))
      .slice(0, 3);
  }, [detail.nextBatch, activeBatchIds, detail.dismissals, detail.turn, detail.expelledIds, defendingTeam.roster]);

  const active9Ids = useMemo(() => {
    if (detail.active9Chasers.length > 0) return detail.active9Chasers;
    return chasingTeam.roster
      .map((p) => p.playerProfileId)
      .filter((id) => !detail.expelledIds.includes(id))
      .slice(0, 9);
  }, [detail.active9Chasers, detail.expelledIds, chasingTeam.roster]);

  const cardSurface = highContrast
    ? "bg-black border-white/40 text-white"
    : "bg-[#0D0D0F] border-white/10 text-[#F5F2EB]";

  const subSurface = highContrast
    ? "bg-neutral-950 border-white/30"
    : "bg-[#111113] border-white/10";

  const handleDismissDefender = async (defenderId?: number) => {
    if (!scoringAllowed || busy) return;
    const elapsedMs = detail.turnClock.durationMs - remainingMs;
    await onSendEvent("DISMISSAL", {
      side: detail.chasingSide,
      method: selectedMethod,
      points: 1,
      elapsedMs,
      turnClockLabel: formatClockMs(remainingMs),
      ...(defenderId ? { defenderId } : {}),
      ...(detail.activeAttackerId ? { chaserId: detail.activeAttackerId } : {}),
    });
  };

  const turnDismissals = detail.dismissals.filter((d) => d.turn === detail.turn);

  const subTeam = subSide === "A" ? teamA : teamB;
  const subUsed = subSide === "A" ? detail.subsUsedA : detail.subsUsedB;
  const subActiveIds = subSide === detail.chasingSide ? active9Ids : [...activeBatchIds, ...nextBatchIds];
  const subBench = subTeam.roster.filter((p) => !subActiveIds.includes(p.playerProfileId));

  return (
    <div className="space-y-4 text-xs">
      {/* ZONE 1: Innings, Turn, Toss & Countdown Timer Header */}
      <div className={`p-4 rounded-lg border space-y-3 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-2 py-0.5 rounded bg-[#D97706]/20 border border-[#D97706]/50 text-[#F59E0B] font-mono text-[11px] font-bold">
              Innings {detail.innings}
            </span>
            {[1, 2, 3, 4].map((t) => (
              <button
                key={t}
                type="button"
                disabled={!interactive || busy}
                onClick={() =>
                  interactive &&
                  onSendEvent("TURN_SWITCH", {
                    turn: t,
                    chasingSide:
                      t % 2 === 1
                        ? detail.firstChasingSide
                        : detail.firstChasingSide === "A"
                        ? "B"
                        : "A",
                  })
                }
                className={`px-2.5 py-0.5 rounded font-mono text-[11px] border ${
                  detail.turn === t
                    ? "bg-[#D97706] text-[#08080A] border-[#D97706] font-bold"
                    : "bg-[#161618] text-[#8B8680] border-white/10 hover:border-white/30"
                }`}
              >
                T{t}
              </button>
            ))}
          </div>

          {interactive && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("SET_FORMAT", {
                    turnMinutes: detail.turnMinutes === 9 ? 7 : 9,
                  })
                }
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] font-mono text-[10px]"
                title="Toggle 9:00 / 7:00 turn duration"
              >
                {detail.turnMinutes}:00 Format
              </button>
              <select
                value={detail.firstChasingSide}
                disabled={busy || events.some((e) => !e.voided && e.eventType === "DISMISSAL")}
                onChange={(e) =>
                  onSendEvent("SET_TOSS", {
                    firstChasingSide: e.target.value as Side,
                    tossWinnerSide: e.target.value as Side,
                  })
                }
                className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[10px] disabled:opacity-50"
                title="Pre-match Toss / First Chasing Team"
              >
                <option value="A">1st Chase: {teamA.shortCode}</option>
                <option value="B">1st Chase: {teamB.shortCode}</option>
              </select>
            </div>
          )}
        </div>

        {/* Countdown Clock & Rest Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded bg-[#161618] border border-white/10">
          <div className="flex items-center gap-2.5">
            <Clock
              className={`w-5 h-5 ${
                detail.turnLocked
                  ? "text-[#DC2626]"
                  : detail.turnClock.running
                  ? "text-[#10B981]"
                  : "text-[#D97706]"
              }`}
            />
            <div>
              <div className="font-mono tabular-nums text-3xl font-bold tracking-tight">
                {formatClockMs(remainingMs)}
              </div>
              <div className="text-[10px] text-[#8B8680] uppercase tracking-wider">
                {detail.turnLocked
                  ? "Hooter Locked — Turn Finished"
                  : detail.turnClock.running
                  ? "Turn Clock Running"
                  : "Turn Clock Paused"}
              </div>
            </div>
          </div>

          {interactive && (
            <div className="flex flex-wrap items-center gap-1.5">
              {!detail.turnLocked && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onSendEvent(detail.turnClock.running ? "CLOCK_PAUSE" : "CLOCK_START", {
                        anchorEpochMs: Date.now() + clockOffsetMs,
                      })
                    }
                    className={`px-3 py-1.5 rounded font-bold text-xs flex items-center gap-1 ${
                      detail.turnClock.running
                        ? "bg-[#D97706] text-[#08080A]"
                        : "bg-[#10B981] text-[#08080A]"
                    }`}
                  >
                    {detail.turnClock.running ? (
                      <>
                        <Pause className="w-3.5 h-3.5" /> Pause
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" /> Start
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onSendEvent("CLOCK_NUDGE", { deltaMs: 5000 })}
                    className="px-2 py-1.5 rounded bg-[#0D0D0F] border border-white/15 hover:border-[#D97706] font-mono text-[11px]"
                  >
                    +5s
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onSendEvent("CLOCK_NUDGE", { deltaMs: -5000 })}
                    className="px-2 py-1.5 rounded bg-[#0D0D0F] border border-white/15 hover:border-[#D97706] font-mono text-[11px]"
                  >
                    -5s
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onSendEvent("TURN_END", { anchorEpochMs: Date.now() + clockOffsetMs })
                    }
                    className="px-2.5 py-1.5 rounded bg-[#B91C1C]/25 border border-[#B91C1C] text-[#FCA5A5] font-semibold flex items-center gap-1"
                  >
                    <Bell className="w-3.5 h-3.5" /> Hooter
                  </button>
                </>
              )}
              {detail.turnLocked && detail.turn < 4 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSendEvent("TURN_SWITCH", {})}
                  className="px-3 py-1.5 rounded bg-[#10B981] text-[#08080A] font-bold uppercase text-xs"
                >
                  Start Turn {detail.turn + 1}
                </button>
              )}
            </div>
          )}
        </div>

        {detail.restClock.active && (
          <div className="p-2.5 rounded bg-[#1B1314] border border-[#D97706] flex items-center justify-between">
            <span className="font-semibold text-[#F59E0B] flex items-center gap-1.5">
              <Timer className="w-4 h-4" /> {detail.restClock.label}
            </span>
            <span className="font-mono tabular-nums text-base font-bold text-[#F5F2EB]">
              {formatClockMs(restRemainingMs)}
            </span>
          </div>
        )}

        {/* Scoreboard with Chasing / Defending Roles */}
        <div className="grid grid-cols-2 gap-3 pt-1">
          {[
            { side: "A" as const, team: teamA, score: scoreA },
            { side: "B" as const, team: teamB, score: scoreB },
          ].map(({ side, team, score }) => {
            const isChasing = detail.chasingSide === side;
            return (
              <div
                key={side}
                className={`p-3 rounded-lg border text-center space-y-1 ${
                  isChasing
                    ? "bg-[#10B981]/10 border-[#10B981]/50"
                    : "bg-[#161618] border-white/10"
                }`}
              >
                <div className="flex items-center justify-center gap-1.5">
                  <span className="font-editorial text-2xl">{team.shortCode}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      isChasing
                        ? "bg-[#10B981] text-[#08080A]"
                        : "bg-white/10 text-[#D6CFC2]"
                    }`}
                  >
                    {isChasing ? "Chasing" : "Defending"}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-4xl font-bold text-[#F59E0B]">
                  {score}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ZONE 2: Primary Scoring & Defender Batch Controls (Chasing Team Only) */}
      <div className={`p-3 rounded-lg border space-y-3 ${subSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#10B981]">
            Active Batch of 3 ({defendingTeam.shortCode} Defending)
          </span>
          {!scoringAllowed && interactive && (
            <span className="inline-flex items-center gap-1 text-[10px] text-[#FCA5A5] font-semibold">
              <Lock className="w-3 h-3" /> Scoring Locked (Turn Ended)
            </span>
          )}
        </div>

        {/* Dismissal Type Chips (Non-blocking) */}
        {interactive && (
          <div className="flex flex-wrap gap-1.5">
            {DISMISSAL_METHODS.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setSelectedMethod(m.key)}
                className={`px-2.5 py-1 rounded border text-[11px] font-semibold ${
                  selectedMethod === m.key
                    ? "bg-[#D97706] text-[#08080A] border-[#D97706]"
                    : "bg-[#161618] border-white/15 text-[#D6CFC2]"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}

        {/* Active Batch of 3 Tap-to-Dismiss Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {activeBatchIds.map((pid) => {
            const info = playerMap.get(pid);
            return (
              <button
                key={pid}
                type="button"
                disabled={!scoringAllowed || busy}
                onClick={() => handleDismissDefender(pid)}
                className="p-3 rounded-lg bg-[#B91C1C] hover:bg-[#DC2626] disabled:opacity-45 text-white text-left flex items-center justify-between gap-2 active:scale-[0.98] transition-transform"
              >
                <div className="min-w-0">
                  <div className="font-mono text-[10px] opacity-80">
                    #{info?.jersey ?? pid} · ON MAT
                  </div>
                  <div className="font-bold text-sm truncate">
                    {info ? shortName(info.player.displayName) : `Player #${pid}`}
                  </div>
                </div>
                <span className="px-2 py-1 rounded bg-black/30 font-mono font-bold text-xs shrink-0">
                  OUT +1
                </span>
              </button>
            );
          })}
        </div>

        {/* Next Batch of 3 + Fallback +1 & Undo */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#8B8680]">
            <span className="font-bold uppercase text-[10px]">Next 3:</span>
            {nextBatchIds.length === 0 ? (
              <span>None queued</span>
            ) : (
              nextBatchIds.map((pid) => {
                const info = playerMap.get(pid);
                return (
                  <span
                    key={pid}
                    className="px-2 py-0.5 rounded bg-[#161618] border border-white/10 text-[#D6CFC2]"
                  >
                    #{info?.jersey ?? pid} {info ? shortName(info.player.displayName) : `#${pid}`}
                  </span>
                );
              })
            )}
          </div>

          {interactive && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!scoringAllowed || busy}
                onClick={() => handleDismissDefender()}
                className="px-3 py-1.5 rounded bg-[#10B981] text-[#08080A] font-bold text-[11px] disabled:opacity-40"
              >
                +1 {chasingTeam.shortCode} (Out)
              </button>
              <button
                type="button"
                disabled={busy || events.filter((e) => !e.voided).length === 0}
                onClick={onUndo}
                className="px-3 py-1.5 rounded bg-[#B91C1C]/20 border border-[#B91C1C]/60 text-[#FCA5A5] font-bold text-[11px] flex items-center gap-1 disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Undo
              </button>
            </div>
          )}
        </div>

        {/* Defender Survival Times in Current Turn */}
        {turnDismissals.length > 0 && (
          <div className="pt-2 border-t border-white/10 flex flex-wrap gap-1.5">
            {turnDismissals.map((d) => {
              const info = d.defenderId ? playerMap.get(d.defenderId) : null;
              return (
                <span
                  key={d.seq}
                  className="px-2 py-0.5 rounded bg-[#0D0D0F] border border-white/10 font-mono text-[10px] text-[#D6CFC2] tabular-nums"
                >
                  {info ? shortName(info.player.displayName) : "Out"} · @{d.turnClockLabel} (
                  {formatClockMs(d.survivalMs)} surv)
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Optional Tap-2 Chaser / Attacker Grid (9 Active Chasers) */}
      <div className={`rounded-lg border ${subSurface}`}>
        <button
          type="button"
          onClick={() => setShowChaserGrid((v) => !v)}
          className="w-full px-3 py-2 flex items-center justify-between text-left font-semibold"
        >
          <span className="flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#D97706]" />
            Active 9 Chasers ({chasingTeam.shortCode} — 8 Sitting + 1 Attacker)
          </span>
          {showChaserGrid ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showChaserGrid && (
          <div className="p-3 border-t border-white/10 grid grid-cols-3 gap-1.5">
            {active9Ids.map((pid) => {
              const info = playerMap.get(pid);
              const isAttacker = detail.activeAttackerId === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  disabled={!interactive || busy}
                  onClick={() => interactive && onSendEvent("SET_ACTIVE_ATTACKER", { chaserId: pid })}
                  className={`p-2 rounded border text-left ${
                    isAttacker
                      ? "bg-[#D97706]/25 border-[#D97706] text-[#F59E0B] font-bold"
                      : "bg-[#161618] border-white/10 text-[#D6CFC2]"
                  }`}
                >
                  <div className="text-[9px] font-mono opacity-75">
                    #{info?.jersey ?? pid} {isAttacker ? "· ATTACKER" : "· SITTING"}
                  </div>
                  <div className="text-[11px] truncate">
                    {info ? shortName(info.player.displayName) : `#${pid}`}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ZONE 3: Fouls, Sanctions & Substitutions */}
      {interactive && (
        <div className={`rounded-lg border ${subSurface}`}>
          <button
            type="button"
            onClick={() => setShowMoreMenu((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between text-left font-semibold"
          >
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" />
              Fouls, Sanctions &amp; Substitutions
            </span>
            {showMoreMenu ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showMoreMenu && (
            <div className="p-3 border-t border-white/10 space-y-3">
              {/* Chaser Fouls */}
              <div className="space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8B8680] font-bold">
                  Chaser Foul Log ({chasingTeam.shortCode} · No Points)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {CHASER_FOULS.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onSendEvent("FOUL", {
                          side: detail.chasingSide,
                          foulType: f.key,
                          ...(detail.activeAttackerId ? { chaserId: detail.activeAttackerId } : {}),
                        })
                      }
                      className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] text-[11px]"
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Sanctions */}
              <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-2">
                <div className="flex gap-1">
                  {(["A", "B"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setSanctionSide(s);
                        setSanctionPlayerId(0);
                      }}
                      className={`px-2 py-1 rounded text-[11px] font-bold ${
                        sanctionSide === s ? "bg-[#D97706] text-[#08080A]" : "bg-[#161618] text-[#8B8680]"
                      }`}
                    >
                      {s === "A" ? teamA.shortCode : teamB.shortCode}
                    </button>
                  ))}
                </div>
                <select
                  value={sanctionPlayerId}
                  onChange={(e) => setSanctionPlayerId(Number(e.target.value))}
                  className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                >
                  <option value={0}>Select Player</option>
                  {(sanctionSide === "A" ? teamA : teamB).roster.map((p) => (
                    <option key={p.playerProfileId} value={p.playerProfileId}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("SANCTION", {
                      side: sanctionSide,
                      card: "YELLOW",
                      ...(sanctionPlayerId > 0 ? { playerId: sanctionPlayerId } : {}),
                    })
                  }
                  className="px-2.5 py-1 rounded bg-[#EAB308]/20 border border-[#EAB308]/60 text-[#FDE047] font-bold"
                >
                  Yellow Card
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("SANCTION", {
                      side: sanctionSide,
                      card: "RED",
                      ...(sanctionPlayerId > 0 ? { playerId: sanctionPlayerId } : {}),
                    })
                  }
                  className="px-2.5 py-1 rounded bg-[#DC2626]/25 border border-[#DC2626] text-[#FCA5A5] font-bold"
                >
                  Red Expulsion
                </button>
              </div>

              {/* Substitutions */}
              <div className="pt-2 border-t border-white/10 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase tracking-wider text-[#8B8680] font-bold">
                    Substitutions ({subUsed}/{detail.maxSubs})
                  </span>
                  <div className="flex gap-1">
                    {(["A", "B"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setSubSide(s);
                          setSubOutId(0);
                          setSubInId(0);
                        }}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          subSide === s ? "bg-[#D97706] text-[#08080A]" : "bg-[#161618] text-[#8B8680]"
                        }`}
                      >
                        {s === "A" ? teamA.shortCode : teamB.shortCode}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <select
                    value={subOutId}
                    onChange={(e) => setSubOutId(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                  >
                    <option value={0}>Player Out</option>
                    {subActiveIds.map((id) => (
                      <option key={id} value={id}>
                        {playerMap.get(id)?.player.displayName ?? `#${id}`}
                      </option>
                    ))}
                  </select>
                  <select
                    value={subInId}
                    onChange={(e) => setSubInId(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                  >
                    <option value={0}>Bench In</option>
                    {subBench.map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || subUsed >= detail.maxSubs || !subOutId || !subInId}
                    onClick={async () => {
                      await onSendEvent("SUBSTITUTION", {
                        side: subSide,
                        outPlayerId: subOutId,
                        inPlayerId: subInId,
                      });
                      setSubOutId(0);
                      setSubInId(0);
                    }}
                    className="py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] disabled:opacity-40 font-semibold"
                  >
                    Log Sub
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
