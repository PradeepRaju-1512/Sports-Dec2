import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Clock,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Timer,
} from "lucide-react";
import {
  computeElapsedClockMs,
  formatClockMs,
  type ClockState,
  type MatchEventRecord,
  type Side,
} from "../../../shared/scoring/types.ts";
import {
  computeKabaddiRaidRemainingMs,
  type KabaddiCardType,
  type KabaddiDetail,
  type KabaddiPhase,
} from "../scoring/kabaddi.ts";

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

interface KabaddiScorerPanelProps {
  teamA: TeamInfo;
  teamB: TeamInfo;
  scoreA: number;
  scoreB: number;
  clock: ClockState;
  detail: KabaddiDetail;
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

const PHASES: Array<{ code: KabaddiPhase; label: string }> = [
  { code: "1H", label: "1st Half (20m)" },
  { code: "HT", label: "Half-Time (5m)" },
  { code: "2H", label: "2nd Half (20m)" },
  { code: "TB", label: "Tie-Breaker (5 Raids)" },
  { code: "GR", label: "Golden Raid" },
  { code: "FT", label: "Full-Time" },
];

function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 12);
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export function KabaddiScorerPanel({
  teamA,
  teamB,
  scoreA,
  scoreB,
  clock,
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
}: KabaddiScorerPanelProps) {
  const interactive = canActuallyScore && isLive && !isMatchDecided;
  const [nowMs, setNowMs] = useState(() => Date.now() + clockOffsetMs);

  // Raid builder state
  const [raiderId, setRaiderId] = useState<number>(0);
  const [tacklerId, setTacklerId] = useState<number>(0);
  const [selectedDefIds, setSelectedDefIds] = useState<number[]>([]);
  const [touchCount, setTouchCount] = useState<number>(0);
  const [bonusPoint, setBonusPoint] = useState<boolean>(false);
  const [raiderOutAfter, setRaiderOutAfter] = useState<boolean>(false);
  const [techPoints, setTechPoints] = useState<number>(0);

  // Timeouts, Subs & Cards
  const [timeoutSecLeft, setTimeoutSecLeft] = useState<number>(0);
  const [timeoutLabel, setTimeoutLabel] = useState<string | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState<boolean>(false);
  const [subSide, setSubSide] = useState<Side>("A");
  const [subOutId, setSubOutId] = useState<number>(0);
  const [subInId, setSubInId] = useState<number>(0);
  const [cardSide, setCardSide] = useState<Side>("A");
  const [cardPlayerId, setCardPlayerId] = useState<number>(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 250);
    return () => window.clearInterval(id);
  }, [clockOffsetMs]);

  useEffect(() => {
    if (timeoutSecLeft <= 0) return;
    const id = window.setInterval(() => {
      setTimeoutSecLeft((prev) => {
        if (prev <= 1) {
          setTimeoutLabel(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timeoutSecLeft]);

  // Reset raid builder whenever raiding side changes
  useEffect(() => {
    setRaiderId(0);
    setTacklerId(0);
    setSelectedDefIds([]);
    setTouchCount(0);
    setBonusPoint(false);
    setRaiderOutAfter(false);
    setTechPoints(0);
  }, [detail.raidingSide, detail.raidLog.length]);

  const playerMap = useMemo(() => {
    const map = new Map<number, RosterPlayer>();
    for (const p of teamA.roster) map.set(p.playerProfileId, p);
    for (const p of teamB.roster) map.set(p.playerProfileId, p);
    return map;
  }, [teamA.roster, teamB.roster]);

  const matchClockMs = computeElapsedClockMs(clock, nowMs);
  const raidRemainingMs = computeKabaddiRaidRemainingMs(detail.raidTimer, nowMs);
  const raidRemainingSec = Math.ceil(raidRemainingMs / 1000);
  const raidWarning = detail.raidTimer.active && raidRemainingSec <= 5;

  const leftSide: Side = detail.sidesSwapped ? "B" : "A";
  const rightSide: Side = detail.sidesSwapped ? "A" : "B";

  const raidingTeam = detail.raidingSide === "A" ? teamA : teamB;
  const defendingTeam = detail.raidingSide === "A" ? teamB : teamA;
  const raidingOnMat = detail.raidingSide === "A" ? detail.onMatA : detail.onMatB;
  const defendingOnMat = detail.raidingSide === "A" ? detail.onMatB : detail.onMatA;

  const effectiveTouches = selectedDefIds.length > 0 ? selectedDefIds.length : touchCount;
  const willAllOut = effectiveTouches >= defendingOnMat.length && defendingOnMat.length > 0;

  const resetBuilder = () => {
    setSelectedDefIds([]);
    setTouchCount(0);
    setBonusPoint(false);
    setRaiderOutAfter(false);
    setTechPoints(0);
    setRaiderId(0);
    setTacklerId(0);
  };

  const submitAtomicRaid = async (payload: Record<string, unknown>) => {
    if (!interactive || busy) return;
    await onSendEvent("RAID_COMPLETED", payload);
    resetBuilder();
  };

  const sideMeta = (side: Side) => {
    const isA = side === "A";
    const team = isA ? teamA : teamB;
    const score = isA ? scoreA : scoreB;
    const onMat = isA ? detail.onMatA : detail.onMatB;
    const queue = isA ? detail.benchQueueA : detail.benchQueueB;
    const doOrDie = isA ? detail.doOrDieA : detail.doOrDieB;
    const timeoutsUsed = detail.phase === "2H" ? (isA ? detail.timeouts2HA : detail.timeouts2HB) : isA ? detail.timeouts1HA : detail.timeouts1HB;
    const subsUsed = isA ? detail.subsUsedA : detail.subsUsedB;
    return { team, score, onMat, queue, doOrDie, timeoutsUsed, subsUsed };
  };

  const left = sideMeta(leftSide);
  const right = sideMeta(rightSide);

  const cardSurface = highContrast
    ? "bg-black border-white/40 text-white"
    : "bg-[#0D0D0F] border-white/10 text-[#F5F2EB]";

  const subSurface = highContrast
    ? "bg-neutral-950 border-white/30"
    : "bg-[#111113] border-white/10";

  const subTeam = subSide === "A" ? teamA : teamB;
  const subOnMat = subSide === "A" ? detail.onMatA : detail.onMatB;
  const subUsed = subSide === "A" ? detail.subsUsedA : detail.subsUsedB;
  const subBench = subTeam.roster.filter((p) => !subOnMat.includes(p.playerProfileId));
  const deadBallAllowed = !detail.raidTimer.active;

  return (
    <div className="space-y-4 text-xs">
      {/* ZONE 1: Match Clock, Half & 30s Raid Timer Header */}
      <div className={`p-4 rounded-lg border space-y-3 ${cardSurface}`}>
        <div className="flex flex-wrap gap-1">
          {PHASES.map((ph) => (
            <button
              key={ph.code}
              type="button"
              disabled={!interactive || busy}
              onClick={() => interactive && onSendEvent("PHASE", { phase: ph.code })}
              className={`px-2 py-1 rounded text-[11px] font-semibold border ${
                detail.phase === ph.code
                  ? "bg-[#D97706] text-[#08080A] border-[#D97706] font-bold"
                  : "bg-[#161618] text-[#8B8680] border-white/10 hover:border-white/30"
              }`}
            >
              {ph.label}
            </button>
          ))}
        </div>

        {/* Match Clock + 30s Raid Timer */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="p-2.5 rounded bg-[#161618] border border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className={`w-4 h-4 ${clock.running ? "text-[#10B981]" : "text-[#D97706]"}`} />
              <div>
                <div className="font-mono tabular-nums text-2xl font-bold">
                  {formatClockMs(matchClockMs)}
                </div>
                <div className="text-[10px] text-[#8B8680] uppercase">Match Clock</div>
              </div>
            </div>
            {interactive && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent(clock.running ? "CLOCK_PAUSE" : "CLOCK_START", {
                      anchorEpochMs: Date.now() + clockOffsetMs,
                    })
                  }
                  className={`px-2.5 py-1 rounded font-bold text-[11px] flex items-center gap-1 ${
                    clock.running ? "bg-[#D97706] text-[#08080A]" : "bg-[#10B981] text-[#08080A]"
                  }`}
                >
                  {clock.running ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  {clock.running ? "Pause" : "Start"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSendEvent("CLOCK_NUDGE", { deltaMs: 5000 })}
                  className="px-1.5 py-1 rounded bg-[#0D0D0F] border border-white/15 font-mono text-[10px]"
                >
                  +5s
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSendEvent("CLOCK_NUDGE", { deltaMs: -5000 })}
                  className="px-1.5 py-1 rounded bg-[#0D0D0F] border border-white/15 font-mono text-[10px]"
                >
                  -5s
                </button>
              </div>
            )}
          </div>

          <div
            className={`p-2.5 rounded border flex items-center justify-between gap-2 ${
              raidWarning
                ? "bg-[#DC2626]/20 border-[#DC2626] animate-pulse"
                : "bg-[#161618] border-white/10"
            }`}
          >
            <div className="flex items-center gap-2">
              <Timer className={`w-4 h-4 ${raidWarning ? "text-[#FCA5A5]" : "text-[#F59E0B]"}`} />
              <div>
                <div className="font-mono tabular-nums text-2xl font-bold">
                  {detail.raidTimer.active ? `${raidRemainingSec}s` : "30s"}
                </div>
                <div className="text-[10px] text-[#8B8680] uppercase">
                  {raidWarning ? "5s Raid Warning!" : detail.raidTimer.active ? "Raid Live" : "Raid Clock Ready"}
                </div>
              </div>
            </div>
            {interactive && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onSendEvent("RAID_TIMER_START", {
                    anchorEpochMs: Date.now() + clockOffsetMs,
                    raidingSide: detail.raidingSide,
                  })
                }
                className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold text-[11px]"
              >
                {detail.raidTimer.active ? "Restart Raid" : "Start Raid"}
              </button>
            )}
          </div>
        </div>

        {/* Toss & Court Orientation */}
        {interactive && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2">
              <select
                value={detail.firstRaidingSide}
                disabled={busy || detail.raidLog.length > 0}
                onChange={(e) =>
                  onSendEvent("SET_TOSS", {
                    firstRaidingSide: e.target.value as Side,
                    tossWinnerSide: e.target.value as Side,
                  })
                }
                className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px] disabled:opacity-50"
              >
                <option value="A">First Raid: {teamA.shortCode}</option>
                <option value="B">First Raid: {teamB.shortCode}</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSendEvent("SWAP_SIDES", {})}
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] flex items-center gap-1"
              >
                <ArrowLeftRight className="w-3 h-3 text-[#D97706]" /> Swap Court
              </button>
            </div>
            {timeoutSecLeft > 0 && timeoutLabel && (
              <span className="px-2 py-0.5 rounded bg-[#D97706]/20 border border-[#D97706] text-[#F59E0B] font-mono tabular-nums font-bold">
                T/O {timeoutLabel}: {timeoutSecLeft}s
              </span>
            )}
          </div>
        )}

        {/* ZONE 2: Scoreboard + On-Mat Counter + Do-or-Die + FIFO Queue */}
        <div className="grid grid-cols-2 gap-3 pt-1">
          {[
            { side: leftSide, meta: left },
            { side: rightSide, meta: right },
          ].map(({ side, meta }) => {
            const isRaiding = detail.raidingSide === side;
            return (
              <div
                key={side}
                className={`p-3 rounded-lg border space-y-2 ${
                  isRaiding
                    ? "bg-[#10B981]/10 border-[#10B981]/60"
                    : "bg-[#161618] border-white/10"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-editorial text-2xl">{meta.team.shortCode}</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      isRaiding ? "bg-[#10B981] text-[#08080A]" : "bg-white/10 text-[#D6CFC2]"
                    }`}
                  >
                    {isRaiding ? "Raiding" : "Defending"}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-4xl font-bold text-[#F59E0B] text-center">
                  {meta.score}
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono">
                  <span>ON MAT: {meta.onMat.length}/7</span>
                  <span
                    className={
                      meta.doOrDie >= 2
                        ? "text-[#FCA5A5] font-bold animate-pulse"
                        : meta.doOrDie === 1
                        ? "text-[#F59E0B]"
                        : "text-[#8B8680]"
                    }
                  >
                    {meta.doOrDie >= 2
                      ? "2 Empty Raids (Do-or-Die Next)"
                      : meta.doOrDie === 1
                      ? "1 Empty Raid"
                      : "Fresh Raid"}
                  </span>
                </div>
                <div className="flex gap-1">
                  {Array.from({ length: 7 }, (_, i) => (
                    <span
                      key={i}
                      className={`h-1.5 flex-1 rounded-full ${
                        i < meta.onMat.length ? "bg-[#10B981]" : "bg-white/15"
                      }`}
                    />
                  ))}
                </div>
                <div className="text-[10px] text-[#8B8680] truncate">
                  FIFO Bench ({meta.queue.length}):{" "}
                  {meta.queue.length === 0
                    ? "All on mat"
                    : meta.queue
                        .map((id) => playerMap.get(id)?.displayName.split(" ")[0] ?? `#${id}`)
                        .join(" → ")}
                </div>
              </div>
            );
          })}
        </div>

        {/* Special Active Badges */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {detail.bonusActive && (
            <span className="px-2.5 py-0.5 rounded-full bg-[#10B981]/20 border border-[#10B981] text-[#10B981] font-mono text-[10px] font-bold uppercase">
              Bonus Active ({defendingOnMat.length} Def)
            </span>
          )}
          {detail.superTackleActive && (
            <span className="px-2.5 py-0.5 rounded-full bg-[#DC2626]/25 border border-[#DC2626] text-[#FCA5A5] font-mono text-[10px] font-bold uppercase animate-pulse">
              Super Tackle Active ({defendingOnMat.length} Def)
            </span>
          )}
        </div>
      </div>

      {/* ZONE 3: Atomic Raid-Outcome Builder (Chasing/Raiding vs Defending) */}
      {interactive && (
        <div className={`p-3 rounded-lg border space-y-3 ${subSurface}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#10B981]">
              Raid Builder — {raidingTeam.shortCode} Raiding
            </span>
            <button
              type="button"
              disabled={busy || events.filter((e) => !e.voided).length === 0}
              onClick={onUndo}
              className="px-3 py-1 rounded bg-[#B91C1C]/20 border border-[#B91C1C]/60 text-[#FCA5A5] font-bold text-[11px] flex items-center gap-1 disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Undo Raid
            </button>
          </div>

          {/* Optional Tap-2 Attribution */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={raiderId}
              onChange={(e) => setRaiderId(Number(e.target.value))}
              className="bg-[#161618] border border-white/15 rounded px-2 py-1.5 text-[11px]"
            >
              <option value={0}>Raider (Optional · {raidingTeam.shortCode})</option>
              {raidingTeam.roster.map((p) => {
                const rPts = detail.playerRaidPoints[p.playerProfileId] ?? 0;
                return (
                  <option key={p.playerProfileId} value={p.playerProfileId}>
                    {p.displayName}
                    {rPts >= 10 ? ` (Super 10: ${rPts})` : rPts > 0 ? ` (${rPts}R)` : ""}
                  </option>
                );
              })}
            </select>
            <select
              value={tacklerId}
              onChange={(e) => setTacklerId(Number(e.target.value))}
              className="bg-[#161618] border border-white/15 rounded px-2 py-1.5 text-[11px]"
            >
              <option value={0}>Tackler (Optional · {defendingTeam.shortCode})</option>
              {defendingTeam.roster.map((p) => {
                const tPts = detail.playerTacklePoints[p.playerProfileId] ?? 0;
                return (
                  <option key={p.playerProfileId} value={p.playerProfileId}>
                    {p.displayName}
                    {tPts >= 5 ? ` (High 5: ${tPts})` : tPts > 0 ? ` (${tPts}T)` : ""}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Quick 1-Tap Outcomes */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                submitAtomicRaid({
                  raidingSide: detail.raidingSide,
                  raiderId: raiderId || null,
                  outcome: "EMPTY",
                  touchPoints: 0,
                  bonusPoint: false,
                  raiderOut: false,
                  superTackle: false,
                  allOut: false,
                  technicalPoints: 0,
                  defendingPoints: 0,
                })
              }
              className="py-3 rounded-lg bg-[#161618] border border-white/20 hover:border-[#D97706] font-bold"
            >
              Empty Raid
              {(detail.raidingSide === "A" ? detail.doOrDieA : detail.doOrDieB) >= 2
                ? " (DoD -> +1 Def!)"
                : ""}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                submitAtomicRaid({
                  raidingSide: detail.raidingSide,
                  raiderId: raiderId || null,
                  tacklerId: tacklerId || null,
                  outcome: "TACKLED",
                  touchPoints: 0,
                  bonusPoint: false,
                  raiderOut: true,
                  superTackle: detail.superTackleActive,
                  allOut: false,
                  technicalPoints: 0,
                  defendingPoints: detail.superTackleActive ? 2 : 1,
                })
              }
              className="py-3 rounded-lg bg-[#B91C1C] hover:bg-[#DC2626] text-white font-bold"
            >
              {detail.superTackleActive
                ? `Super Tackle +2 (${defendingTeam.shortCode})`
                : `Raider Out / Tackled +1 (${defendingTeam.shortCode})`}
            </button>
          </div>

          {/* Multi-Point Raid Builder */}
          <div className="p-2.5 rounded bg-[#0D0D0F] border border-white/10 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-wider text-[#D97706] font-bold">
                Multi-Point Raid Builder
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDefIds([]);
                    setTouchCount((c) => Math.max(0, c - 1));
                  }}
                  className="px-2 py-0.5 rounded bg-[#161618] border border-white/15 font-mono"
                >
                  -1
                </button>
                <span className="font-mono tabular-nums font-bold px-1">
                  Touch: {effectiveTouches}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDefIds([]);
                    setTouchCount((c) => Math.min(7, c + 1));
                  }}
                  className="px-2 py-0.5 rounded bg-[#161618] border border-white/15 font-mono"
                >
                  +1
                </button>
              </div>
            </div>

            {/* Defender Chips on Mat */}
            <div className="flex flex-wrap gap-1">
              {defendingOnMat.map((pid) => {
                const p = playerMap.get(pid);
                const selected = selectedDefIds.includes(pid);
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => {
                      setTouchCount(0);
                      setSelectedDefIds((prev) =>
                        prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
                      );
                    }}
                    className={`px-2 py-1 rounded border text-[10px] font-semibold ${
                      selected
                        ? "bg-[#10B981] text-[#08080A] border-[#10B981] font-bold"
                        : "bg-[#161618] border-white/15 text-[#D6CFC2]"
                    }`}
                  >
                    {p ? shortName(p.displayName) : `Def #${pid}`}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!detail.bonusActive}
                onClick={() => setBonusPoint((b) => !b)}
                className={`px-2.5 py-1 rounded border text-[11px] font-bold disabled:opacity-35 ${
                  bonusPoint
                    ? "bg-[#10B981] text-[#08080A] border-[#10B981]"
                    : "bg-[#161618] border-white/15"
                }`}
              >
                Bonus +1
              </button>
              <button
                type="button"
                onClick={() => setRaiderOutAfter((v) => !v)}
                className={`px-2.5 py-1 rounded border text-[11px] font-bold ${
                  raiderOutAfter
                    ? "bg-[#DC2626] text-white border-[#DC2626]"
                    : "bg-[#161618] border-white/15"
                }`}
              >
                Raider Tackled Too
              </button>
              <button
                type="button"
                onClick={() => setTechPoints((t) => (t + 1) % 3)}
                className={`px-2.5 py-1 rounded border text-[11px] font-bold ${
                  techPoints > 0
                    ? "bg-[#D97706] text-[#08080A] border-[#D97706]"
                    : "bg-[#161618] border-white/15"
                }`}
              >
                Technical Pt (+{techPoints || 1})
              </button>
              {willAllOut && (
                <span className="px-2 py-0.5 rounded bg-[#10B981]/20 text-[#10B981] font-bold text-[10px] uppercase">
                  Auto All-Out +2 Lona!
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={busy || (effectiveTouches === 0 && !bonusPoint && !raiderOutAfter && techPoints === 0)}
              onClick={() =>
                submitAtomicRaid({
                  raidingSide: detail.raidingSide,
                  raiderId: raiderId || null,
                  tacklerId: raiderOutAfter && tacklerId ? tacklerId : null,
                  outcome:
                    effectiveTouches > 0 || bonusPoint
                      ? "RAID_SUCCESS"
                      : raiderOutAfter
                      ? "TACKLED"
                      : "TECHNICAL",
                  touchPoints: effectiveTouches,
                  eliminatedDefenderIds: selectedDefIds,
                  bonusPoint,
                  raiderOut: raiderOutAfter,
                  superTackle: raiderOutAfter && detail.superTackleActive,
                  allOut: willAllOut,
                  technicalPoints: techPoints,
                  technicalSide: detail.raidingSide,
                  defendingPoints: raiderOutAfter ? (detail.superTackleActive ? 2 : 1) : 0,
                })
              }
              className="w-full py-2.5 rounded bg-[#D97706] hover:bg-[#F59E0B] text-[#08080A] font-bold uppercase disabled:opacity-40"
            >
              Log Multi-Point Raid (+{effectiveTouches + (bonusPoint ? 1 : 0) + (willAllOut ? 2 : 0) + techPoints} Raid /{" "}
              {raiderOutAfter ? (detail.superTackleActive ? 2 : 1) : 0} Def)
            </button>
          </div>
        </div>
      )}

      {/* ZONE 4: Timeouts (0/2 per half), Substitutions (0/5 dead-ball) & Cards */}
      {interactive && (
        <div className={`rounded-lg border ${subSurface}`}>
          <button
            type="button"
            onClick={() => setShowMoreMenu((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between text-left font-semibold"
          >
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" />
              Timeouts, Substitutions (0/5) &amp; Cards
            </span>
            {showMoreMenu ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showMoreMenu && (
            <div className="p-3 border-t border-white/10 space-y-3">
              {/* Timeouts */}
              <div className="grid grid-cols-2 gap-2">
                {[
                  { side: leftSide, meta: left },
                  { side: rightSide, meta: right },
                ].map(({ side, meta }) => (
                  <button
                    key={side}
                    type="button"
                    disabled={busy || meta.timeoutsUsed >= 2}
                    onClick={async () => {
                      await onSendEvent("TIMEOUT", { side });
                      setTimeoutLabel(meta.team.shortCode);
                      setTimeoutSecLeft(30);
                    }}
                    className="py-1.5 px-2.5 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] disabled:opacity-40 flex items-center justify-between"
                  >
                    <span>Timeout {meta.team.shortCode}</span>
                    <span className="font-mono tabular-nums text-[#D97706] font-bold">
                      {meta.timeoutsUsed}/2
                    </span>
                  </button>
                ))}
              </div>

              {/* Cards */}
              <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-1.5">
                {(["A", "B"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setCardSide(s);
                      setCardPlayerId(0);
                    }}
                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                      cardSide === s ? "bg-[#D97706] text-[#08080A]" : "bg-[#161618] text-[#8B8680]"
                    }`}
                  >
                    {s === "A" ? teamA.shortCode : teamB.shortCode}
                  </button>
                ))}
                <select
                  value={cardPlayerId}
                  onChange={(e) => setCardPlayerId(Number(e.target.value))}
                  className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                >
                  <option value={0}>Select Player</option>
                  {(cardSide === "A" ? teamA : teamB).roster.map((p) => (
                    <option key={p.playerProfileId} value={p.playerProfileId}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
                {(
                  [
                    { card: "GREEN" as KabaddiCardType, label: "Green Warn", cls: "bg-[#10B981]/20 border-[#10B981] text-[#10B981]" },
                    { card: "YELLOW" as KabaddiCardType, label: "Yellow (2m +1)", cls: "bg-[#EAB308]/20 border-[#EAB308] text-[#FDE047]" },
                    { card: "RED" as KabaddiCardType, label: "Red (+1)", cls: "bg-[#DC2626]/25 border-[#DC2626] text-[#FCA5A5]" },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.card}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onSendEvent("CARD", {
                        side: cardSide,
                        card: c.card,
                        ...(cardPlayerId > 0 ? { playerId: cardPlayerId } : {}),
                      })
                    }
                    className={`px-2 py-1 rounded border font-bold text-[11px] ${c.cls}`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              {/* Substitutions (Dead-ball gated) */}
              <div className="pt-2 border-t border-white/10 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase tracking-wider text-[#8B8680] font-bold">
                    Substitutions ({subUsed}/5){!deadBallAllowed ? " — Blocked Mid-Raid" : ""}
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
                    <option value={0}>Mat Out</option>
                    {subOnMat.map((id) => (
                      <option key={id} value={id}>
                        {playerMap.get(id)?.displayName ?? `#${id}`}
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
                    disabled={busy || !deadBallAllowed || subUsed >= 5 || !subOutId || !subInId}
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
