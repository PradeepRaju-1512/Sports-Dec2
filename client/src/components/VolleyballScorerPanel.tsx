import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ShieldAlert,
  Timer,
  Users,
} from "lucide-react";
import type {
  MatchEventRecord,
  Side,
} from "../../../shared/scoring/types.ts";
import type {
  VolleyballDetail,
  VolleyballPointTag,
  VolleyballSanctionCard,
} from "../scoring/volleyball.ts";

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

interface VolleyballScorerPanelProps {
  teamA: TeamInfo;
  teamB: TeamInfo;
  lineupAJson: number[];
  lineupBJson: number[];
  detail: VolleyballDetail;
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

const POINT_TAGS: Array<{ key: VolleyballPointTag; label: string }> = [
  { key: "KILL", label: "Kill" },
  { key: "ACE", label: "Ace" },
  { key: "BLOCK", label: "Block" },
  { key: "OPP_ERROR", label: "Opp Error" },
];

function shortPlayerName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 12);
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export function VolleyballScorerPanel({
  teamA,
  teamB,
  lineupAJson,
  lineupBJson,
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
}: VolleyballScorerPanelProps) {
  const interactive = canActuallyScore && isLive && !isMatchDecided;

  // Local UI state (non-blocking)
  const [timeoutSecLeft, setTimeoutSecLeft] = useState<number>(0);
  const [timeoutTeamLabel, setTimeoutTeamLabel] = useState<string | null>(null);
  const [courtExpanded, setCourtExpanded] = useState<boolean>(false);
  const [lineupModalSide, setLineupModalSide] = useState<Side | null>(null);
  const [draftZones, setDraftZones] = useState<number[]>([]);
  const [draftLibero, setDraftLibero] = useState<number>(0);

  // Sub & Libero controls
  const [subSide, setSubSide] = useState<Side>("A");
  const [subOutId, setSubOutId] = useState<number>(0);
  const [subInId, setSubInId] = useState<number>(0);
  const [libSide, setLibSide] = useState<Side>("A");
  const [libOutId, setLibOutId] = useState<number>(0);
  const [libInId, setLibInId] = useState<number>(0);

  // More / Sanctions menu
  const [showMoreMenu, setShowMoreMenu] = useState<boolean>(false);
  const [sanctionSide, setSanctionSide] = useState<Side>("A");
  const [sanctionPlayerId, setSanctionPlayerId] = useState<number>(0);
  const [letReason, setLetReason] = useState<string>("");

  // Shootout player selection (optional, defaults to 0 = fast anonymous)
  const [penPlayerA, setPenPlayerA] = useState<number>(0);
  const [penPlayerB, setPenPlayerB] = useState<number>(0);

  // Optional 30s timeout countdown
  useEffect(() => {
    if (timeoutSecLeft <= 0) return;
    const timer = window.setInterval(() => {
      setTimeoutSecLeft((prev) => {
        if (prev <= 1) {
          setTimeoutTeamLabel(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [timeoutSecLeft]);

  const playerMap = useMemo(() => {
    const map = new Map<number, RosterPlayer>();
    for (const p of teamA.roster) map.set(p.playerProfileId, p);
    for (const p of teamB.roster) map.set(p.playerProfileId, p);
    return map;
  }, [teamA.roster, teamB.roster]);

  const defaultCourtA = useMemo(() => {
    if (detail.courtA.length === 6) return detail.courtA;
    const base = lineupAJson.length >= 6 ? lineupAJson : teamA.roster.map((p) => p.playerProfileId);
    return base.slice(0, 6);
  }, [detail.courtA, lineupAJson, teamA.roster]);

  const defaultCourtB = useMemo(() => {
    if (detail.courtB.length === 6) return detail.courtB;
    const base = lineupBJson.length >= 6 ? lineupBJson : teamB.roster.map((p) => p.playerProfileId);
    return base.slice(0, 6);
  }, [detail.courtB, lineupBJson, teamB.roster]);

  const latestPointEvent = useMemo(() => {
    const active = events.filter((e) => !e.voided && e.eventType === "POINT");
    return active.length > 0 ? active[active.length - 1] : null;
  }, [events]);

  const latestPointSide: Side | null =
    latestPointEvent?.payloadJson?.side === "A"
      ? "A"
      : latestPointEvent?.payloadJson?.side === "B"
      ? "B"
      : null;

  const latestPointTag =
    typeof latestPointEvent?.payloadJson?.tag === "string"
      ? (latestPointEvent.payloadJson.tag as VolleyballPointTag)
      : null;

  const latestPointPlayerId =
    typeof latestPointEvent?.payloadJson?.playerId === "number"
      ? latestPointEvent.payloadJson.playerId
      : Number(latestPointEvent?.payloadJson?.playerId ?? 0) || null;

  const activeCourtForLatest =
    latestPointSide === "B" ? defaultCourtB : defaultCourtA;

  const leftSide: Side = detail.sidesSwapped ? "B" : "A";
  const rightSide: Side = detail.sidesSwapped ? "A" : "B";

  const sideMeta = (side: Side) => {
    const isA = side === "A";
    const team = isA ? teamA : teamB;
    const score = isA ? detail.currentSet.a : detail.currentSet.b;
    const setsWon = isA ? detail.setsWonA : detail.setsWonB;
    const timeouts = isA ? detail.timeoutsA : detail.timeoutsB;
    const subsUsed = isA ? detail.subsUsedA : detail.subsUsedB;
    const court = isA ? defaultCourtA : defaultCourtB;
    const liberoId = isA ? detail.liberoA : detail.liberoB;
    const bench = team.roster.filter(
      (p) => !court.includes(p.playerProfileId) && !detail.disqualifiedIds.includes(p.playerProfileId)
    );
    return { team, score, setsWon, timeouts, subsUsed, court, liberoId, bench };
  };

  const left = sideMeta(leftSide);
  const right = sideMeta(rightSide);

  const openLineupEditor = (side: Side) => {
    const meta = sideMeta(side);
    setDraftZones(meta.court.length === 6 ? [...meta.court] : meta.team.roster.slice(0, 6).map((p) => p.playerProfileId));
    setDraftLibero(meta.liberoId ?? 0);
    setLineupModalSide(side);
  };

  const handleTagLatestPoint = async (patch: Record<string, unknown>) => {
    if (!interactive || !latestPointEvent || busy) return;
    await onPatchEvent(latestPointEvent.seq, {
      ...(latestPointEvent.payloadJson ?? {}),
      ...patch,
    });
  };

  const handleCallTimeout = async (side: Side) => {
    if (!interactive || busy) return;
    const meta = sideMeta(side);
    if (meta.timeouts >= 2) return;
    await onSendEvent("TIMEOUT", { side });
    setTimeoutTeamLabel(meta.team.shortCode);
    setTimeoutSecLeft(30);
  };

  const handleConfirmEndSet = async () => {
    if (!interactive || busy || !detail.pendingEndSetConfirm) return;
    await onSendEvent("END_SET", {
      setNumber: detail.currentSetNumber,
      winner: detail.currentSet.winner,
      scoreA: detail.currentSet.a,
      scoreB: detail.currentSet.b,
    });
  };

  const handleSanction = async (card: VolleyballSanctionCard) => {
    if (!interactive || busy) return;
    await onSendEvent("SANCTION", {
      side: sanctionSide,
      card,
      ...(sanctionPlayerId > 0 ? { playerId: sanctionPlayerId } : {}),
    });
  };

  const cardSurface = highContrast
    ? "bg-black border-white/40 text-white"
    : "bg-[#0D0D0F] border-white/10 text-[#F5F2EB]";

  const subSurface = highContrast
    ? "bg-neutral-950 border-white/30"
    : "bg-[#111113] border-white/10";

  const shootoutRounds = Math.max(
    5,
    detail.shootoutA.length,
    detail.shootoutB.length,
    detail.shootoutA.length === detail.shootoutB.length &&
      detail.shootoutA.length >= 5 &&
      detail.penA === detail.penB
      ? detail.shootoutA.length + 1
      : 5
  );

  const subMeta = sideMeta(subSide);
  const libMeta = sideMeta(libSide);

  return (
    <div className="space-y-4 text-xs">
      {/* ZONE 1: Set & Match State Header (No Volleyball Match Clock) */}
      <div className={`p-4 rounded-lg border space-y-3 ${cardSurface}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {Array.from({ length: detail.bestOfGames }, (_, idx) => {
              const setNum = idx + 1;
              const s = detail.sets.find((item) => item.setNumber === setNum);
              const isCurrent = setNum === detail.currentSetNumber;
              return (
                <span
                  key={setNum}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] tabular-nums border ${
                    isCurrent
                      ? "bg-[#D97706] text-[#08080A] border-[#D97706] font-bold"
                      : s?.winner === "A"
                      ? "bg-[#B91C1C]/25 text-[#FCA5A5] border-[#B91C1C]/50"
                      : s?.winner === "B"
                      ? "bg-[#D97706]/20 text-[#FCD34D] border-[#D97706]/50"
                      : "bg-[#161618] text-[#8B8680] border-white/10"
                  }`}
                >
                  S{setNum}
                  {s && (s.a > 0 || s.b > 0 || s.winner !== null)
                    ? ` ${detail.sidesSwapped ? `${s.b}-${s.a}` : `${s.a}-${s.b}`}`
                    : ""}
                </span>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {interactive && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("SET_CONFIG", {
                      bestOfGames: detail.bestOfGames === 3 ? 5 : 3,
                    })
                  }
                  className="px-2 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] text-[10px] font-mono uppercase"
                  title="Toggle Best-of-3 / Best-of-5"
                >
                  Bo{detail.bestOfGames}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSendEvent("SWAP_SIDES", {})}
                  className="px-2.5 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] text-[11px] flex items-center gap-1 font-semibold"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-[#D97706]" />
                  Swap Sides
                </button>
              </>
            )}
          </div>
        </div>

        {/* Deciding set 8-point auto-prompt */}
        {interactive && detail.deciderSwitchPrompt && (
          <div className="p-2.5 rounded bg-[#1B1314] border border-[#D97706] flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#F59E0B]">
              Deciding Set reached 8 points — Court Side Switch?
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onSendEvent("SWAP_SIDES", {})}
                className="px-2.5 py-1 rounded bg-[#D97706] text-[#08080A] font-bold uppercase text-[11px]"
              >
                Flip Sides Now
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSendEvent("DISMISS_DECIDER_SWITCH", {})}
                className="px-2 py-1 rounded bg-white/10 text-[#D6CFC2] text-[11px]"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Set Point / Match Point / Confirm End Set */}
        {(detail.matchPointSide || detail.setPointSide) && (
          <div className="flex justify-center">
            <span
              className={`px-3 py-1 rounded-full font-mono text-[11px] font-bold uppercase tracking-wider ${
                detail.matchPointSide
                  ? "bg-[#DC2626] text-white animate-pulse"
                  : "bg-[#D97706] text-[#08080A]"
              }`}
            >
              {detail.matchPointSide
                ? `MATCH POINT — ${(detail.matchPointSide === "A" ? teamA : teamB).shortCode}`
                : `SET POINT — ${(detail.setPointSide === "A" ? teamA : teamB).shortCode}`}
            </span>
          </div>
        )}

        {interactive && detail.pendingEndSetConfirm && (
          <div className="p-3 rounded bg-[#09221A] border border-[#10B981] flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-[#10B981]">
              Set {detail.currentSetNumber} won by{" "}
              {detail.currentSet.winner === "A" ? teamA.name : teamB.name} (
              {detail.currentSet.a}–{detail.currentSet.b})
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirmEndSet}
              className="px-3 py-1.5 rounded bg-[#10B981] text-[#08080A] font-bold uppercase text-[11px]"
            >
              Confirm End Set
            </button>
          </div>
        )}

        {/* Main Scoreboard Grid (respects sidesSwapped) */}
        <div className="grid grid-cols-3 items-center text-center gap-2 pt-1">
          <div className="space-y-1">
            <div className="flex items-center justify-center gap-1.5">
              <span className="font-editorial text-2xl sm:text-3xl">{left.team.shortCode}</span>
              <button
                type="button"
                disabled={!interactive || busy}
                onClick={() => interactive && onSendEvent("SET_SERVER", { side: leftSide })}
                title={interactive ? `Set serve to ${left.team.shortCode}` : undefined}
                className={`text-base transition-opacity ${
                  detail.serverSide === leftSide
                    ? "opacity-100 scale-110"
                    : interactive
                    ? "opacity-25 hover:opacity-70"
                    : "opacity-0"
                }`}
              >
                🏐
              </button>
            </div>
            <div className="font-mono tabular-nums text-4xl sm:text-5xl font-bold text-[#F59E0B]">
              {left.score}
            </div>
            <div className="text-[10px] font-mono text-[#8B8680] tabular-nums">
              T/O {left.timeouts}/2 · SUB {left.subsUsed}/6
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[10px] uppercase tracking-widest text-[#8B8680]">Sets Won</div>
            <div className="font-mono tabular-nums text-2xl sm:text-3xl font-bold">
              {left.setsWon} <span className="text-[#8B8680]">-</span> {right.setsWon}
            </div>
            <div className="text-[11px] font-mono text-[#D97706]">
              {detail.phase === "PENALTIES" ? "PENALTIES" : `Set ${detail.currentSetNumber} of ${detail.bestOfGames}`}
            </div>
            {timeoutSecLeft > 0 && timeoutTeamLabel && (
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#D97706]/20 border border-[#D97706] text-[#F59E0B] font-mono tabular-nums text-[11px]">
                <Timer className="w-3 h-3" /> {timeoutTeamLabel} {timeoutSecLeft}s
              </div>
            )}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-center gap-1.5">
              <span className="font-editorial text-2xl sm:text-3xl">{right.team.shortCode}</span>
              <button
                type="button"
                disabled={!interactive || busy}
                onClick={() => interactive && onSendEvent("SET_SERVER", { side: rightSide })}
                title={interactive ? `Set serve to ${right.team.shortCode}` : undefined}
                className={`text-base transition-opacity ${
                  detail.serverSide === rightSide
                    ? "opacity-100 scale-110"
                    : interactive
                    ? "opacity-25 hover:opacity-70"
                    : "opacity-0"
                }`}
              >
                🏐
              </button>
            </div>
            <div className="font-mono tabular-nums text-4xl sm:text-5xl font-bold text-[#F59E0B]">
              {right.score}
            </div>
            <div className="text-[10px] font-mono text-[#8B8680] tabular-nums">
              T/O {right.timeouts}/2 · SUB {right.subsUsed}/6
            </div>
          </div>
        </div>
      </div>

      {/* ZONE 2: Non-Blocking 1-Tap Point Entry + Quick Tags + Undo */}
      {interactive && (
        <div className={`p-3 rounded-lg border space-y-3 ${subSurface}`}>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => onSendEvent("POINT", { side: leftSide })}
              className={`py-5 rounded-lg font-editorial text-2xl sm:text-3xl font-bold active:scale-[0.98] transition-transform ${
                leftSide === "A"
                  ? "bg-[#B91C1C] hover:bg-[#DC2626] text-white"
                  : "bg-[#D97706] hover:bg-[#F59E0B] text-[#08080A]"
              }`}
            >
              +1 {left.team.shortCode}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSendEvent("POINT", { side: rightSide })}
              className={`py-5 rounded-lg font-editorial text-2xl sm:text-3xl font-bold active:scale-[0.98] transition-transform ${
                rightSide === "A"
                  ? "bg-[#B91C1C] hover:bg-[#DC2626] text-white"
                  : "bg-[#D97706] hover:bg-[#F59E0B] text-[#08080A]"
              }`}
            >
              +1 {right.team.shortCode}
            </button>
          </div>

          {/* Non-blocking Quick-Tag Bar + Undo (-1) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-[#8B8680] mr-1">
                Tag Last Pt:
              </span>
              {POINT_TAGS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  disabled={busy || !latestPointEvent}
                  onClick={() => handleTagLatestPoint({ tag: t.key })}
                  className={`px-2 py-1 rounded border text-[11px] font-semibold disabled:opacity-40 ${
                    latestPointTag === t.key
                      ? "bg-[#D97706] text-[#08080A] border-[#D97706]"
                      : "bg-[#161618] border-white/15 hover:border-[#D97706]/60"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={busy || events.filter((e) => !e.voided).length === 0}
              onClick={onUndo}
              className="px-3 py-1 rounded bg-[#B91C1C]/20 border border-[#B91C1C]/60 hover:bg-[#B91C1C]/35 text-[#FCA5A5] font-bold text-[11px] flex items-center gap-1 disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Undo (-1)
            </button>
          </div>

          {/* Active 6 On-Court Player Quick-Tag Chips */}
          {latestPointEvent && activeCourtForLatest.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] text-[#8B8680] mr-1">
                Scorer ({latestPointSide === "B" ? teamB.shortCode : teamA.shortCode}):
              </span>
              {activeCourtForLatest.map((pid) => {
                const p = playerMap.get(pid);
                if (!p) return null;
                return (
                  <button
                    key={pid}
                    type="button"
                    disabled={busy}
                    onClick={() => handleTagLatestPoint({ playerId: pid })}
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono ${
                      latestPointPlayerId === pid
                        ? "bg-[#10B981] text-[#08080A] border-[#10B981] font-bold"
                        : "bg-[#161618] border-white/10 text-[#D6CFC2] hover:border-white/30"
                    }`}
                  >
                    {shortPlayerName(p.displayName)}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ZONE 3: Timeouts (0/2), Substitutions (0/6) & Libero Swap */}
      {interactive && (
        <div className={`p-3 rounded-lg border space-y-3 ${subSurface}`}>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy || left.timeouts >= 2}
              onClick={() => handleCallTimeout(leftSide)}
              className="py-2 px-3 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] disabled:opacity-40 flex items-center justify-between"
            >
              <span>Timeout {left.team.shortCode}</span>
              <span className="font-mono tabular-nums text-[#D97706] font-bold">
                {left.timeouts}/2
              </span>
            </button>
            <button
              type="button"
              disabled={busy || right.timeouts >= 2}
              onClick={() => handleCallTimeout(rightSide)}
              className="py-2 px-3 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] disabled:opacity-40 flex items-center justify-between"
            >
              <span>Timeout {right.team.shortCode}</span>
              <span className="font-mono tabular-nums text-[#D97706] font-bold">
                {right.timeouts}/2
              </span>
            </button>
          </div>

          {/* Substitution (0/6) + Libero Swap (no sub cost) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-white/10">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-[#8B8680] font-bold">
                  Substitution ({subMeta.subsUsed}/6)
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
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={subOutId}
                  onChange={(e) => setSubOutId(Number(e.target.value))}
                  className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                >
                  <option value={0}>Player Out</option>
                  {subMeta.court.map((id) => (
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
                  <option value={0}>Player In</option>
                  {subMeta.bench.map((p) => (
                    <option key={p.playerProfileId} value={p.playerProfileId}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={busy || subMeta.subsUsed >= 6 || !subOutId || !subInId}
                onClick={async () => {
                  await onSendEvent("SUBSTITUTION", {
                    side: subSide,
                    outPlayerId: subOutId,
                    inPlayerId: subInId,
                  });
                  setSubOutId(0);
                  setSubInId(0);
                }}
                className="w-full py-1.5 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] disabled:opacity-40 font-semibold"
              >
                Log Sub ({subMeta.subsUsed}/6)
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-[#10B981] font-bold">
                  Libero Swap (Free)
                </span>
                <div className="flex gap-1">
                  {(["A", "B"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setLibSide(s);
                        setLibOutId(0);
                        setLibInId(0);
                      }}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        libSide === s ? "bg-[#10B981] text-[#08080A]" : "bg-[#161618] text-[#8B8680]"
                      }`}
                    >
                      {s === "A" ? teamA.shortCode : teamB.shortCode}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={libOutId}
                  onChange={(e) => setLibOutId(Number(e.target.value))}
                  className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                >
                  <option value={0}>Court Out</option>
                  {libMeta.court.map((id) => (
                    <option key={id} value={id}>
                      {playerMap.get(id)?.displayName ?? `#${id}`}
                    </option>
                  ))}
                </select>
                <select
                  value={libInId}
                  onChange={(e) => setLibInId(Number(e.target.value))}
                  className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                >
                  <option value={0}>Libero / Back In</option>
                  {libMeta.bench.map((p) => (
                    <option key={p.playerProfileId} value={p.playerProfileId}>
                      {p.displayName}
                      {libMeta.liberoId === p.playerProfileId ? " (L)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={busy || !libOutId || !libInId}
                onClick={async () => {
                  await onSendEvent("LIBERO_SWAP", {
                    side: libSide,
                    outPlayerId: libOutId,
                    inPlayerId: libInId,
                  });
                  setLibOutId(0);
                  setLibInId(0);
                }}
                className="w-full py-1.5 rounded bg-[#10B981]/15 border border-[#10B981]/40 hover:bg-[#10B981]/25 text-[#10B981] disabled:opacity-40 font-semibold"
              >
                Libero Swap
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ZONE 4: Collapsible 6-Position Court Grid (Zones 1-6) */}
      <div className={`rounded-lg border ${subSurface}`}>
        <button
          type="button"
          onClick={() => setCourtExpanded((v) => !v)}
          className="w-full px-3 py-2.5 flex items-center justify-between text-left font-semibold"
        >
          <span className="flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#D97706]" />
            6-Position Court Grid (Zones 1–6)
          </span>
          {courtExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {courtExpanded && (
          <div className="px-3 pb-3 pt-1 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[left, right].map((meta, idx) => {
              const side = idx === 0 ? leftSide : rightSide;
              const z = meta.court;
              // Court visual order: Front row [Z4, Z3, Z2], Back row [Z5, Z6, Z1 (Serve)]
              const gridOrder = [
                { zone: 4, pid: z[3] },
                { zone: 3, pid: z[2] },
                { zone: 2, pid: z[1] },
                { zone: 5, pid: z[4] },
                { zone: 6, pid: z[5] },
                { zone: 1, pid: z[0] },
              ];
              return (
                <div key={side} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#F5F2EB]">
                      {meta.team.shortCode} Rotation
                    </span>
                    {interactive && (
                      <button
                        type="button"
                        onClick={() => openLineupEditor(side)}
                        className="text-[10px] px-2 py-0.5 rounded bg-[#161618] border border-white/15 hover:border-[#D97706]"
                      >
                        Set Starting 6 + Libero
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {gridOrder.map(({ zone, pid }) => {
                      const p = pid ? playerMap.get(pid) : null;
                      const isLib = pid && meta.liberoId === pid;
                      return (
                        <div
                          key={zone}
                          className={`p-1.5 rounded border text-center ${
                            zone === 1 && detail.serverSide === side
                              ? "bg-[#D97706]/20 border-[#D97706]"
                              : "bg-[#161618] border-white/10"
                          }`}
                        >
                          <div className="text-[9px] font-mono text-[#8B8680]">
                            Z{zone}
                            {zone === 1 ? " (SRV)" : ""}
                          </div>
                          <div className="text-[11px] font-semibold truncate">
                            {p ? shortPlayerName(p.displayName) : "—"}
                            {isLib ? " (L)" : ""}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Lineup + Libero Modal */}
      {lineupModalSide && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rdr-panel rounded-lg p-4 space-y-3 border border-white/15">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="font-editorial text-lg text-[#D97706]">
                Starting 6 + Libero ({lineupModalSide === "A" ? teamA.shortCode : teamB.shortCode})
              </h3>
              <button
                type="button"
                onClick={() => setLineupModalSide(null)}
                className="text-xs text-[#8B8680] hover:text-white"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[0, 1, 2, 3, 4, 5].map((idx) => {
                const roster = lineupModalSide === "A" ? teamA.roster : teamB.roster;
                return (
                  <label key={idx} className="space-y-1">
                    <span className="text-[10px] font-mono text-[#8B8680]">
                      Zone {idx + 1}{idx === 0 ? " (Server)" : ""}
                    </span>
                    <select
                      value={draftZones[idx] ?? 0}
                      onChange={(e) => {
                        const next = [...draftZones];
                        next[idx] = Number(e.target.value);
                        setDraftZones(next);
                      }}
                      className="w-full bg-[#161618] border border-white/15 rounded px-2 py-1 text-xs"
                    >
                      <option value={0}>Select player</option>
                      {roster.map((p) => (
                        <option key={p.playerProfileId} value={p.playerProfileId}>
                          {p.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
            <label className="block space-y-1">
              <span className="text-[10px] font-mono text-[#10B981]">Designated Libero</span>
              <select
                value={draftLibero}
                onChange={(e) => setDraftLibero(Number(e.target.value))}
                className="w-full bg-[#161618] border border-white/15 rounded px-2 py-1 text-xs"
              >
                <option value={0}>None</option>
                {(lineupModalSide === "A" ? teamA.roster : teamB.roster).map((p) => (
                  <option key={p.playerProfileId} value={p.playerProfileId}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLineupModalSide(null)}
                className="px-3 py-1.5 rounded bg-white/10 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || draftZones.filter((n) => n > 0).length < 6}
                onClick={async () => {
                  await onSendEvent("SET_LINEUP", {
                    side: lineupModalSide,
                    zones: draftZones,
                    liberoId: draftLibero > 0 ? draftLibero : null,
                  });
                  setLineupModalSide(null);
                }}
                className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold text-xs disabled:opacity-40"
              >
                Save Lineup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ZONE 5A: Conditional Penalty Shootout (only when phase === "PENALTIES") */}
      {detail.phase === "PENALTIES" && (
        <div className={`p-3 rounded-lg border space-y-3 ${subSurface}`}>
          <div className="flex items-center justify-between">
            <span className="font-bold text-[#F59E0B] uppercase tracking-wider text-[11px]">
              Penalty Shootout ({detail.penA} – {detail.penB})
            </span>
            {shootoutRounds > 5 && (
              <span className="px-2 py-0.5 rounded bg-[#DC2626] text-white text-[10px] font-bold uppercase">
                Sudden Death
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { side: "A" as const, team: teamA, shots: detail.shootoutA, kicker: penPlayerA, setKicker: setPenPlayerA },
              { side: "B" as const, team: teamB, shots: detail.shootoutB, kicker: penPlayerB, setKicker: setPenPlayerB },
            ].map(({ side, team, shots, kicker, setKicker }) => (
              <div key={side} className="p-2.5 rounded bg-[#161618] border border-white/10 space-y-2">
                <div className="flex items-center justify-between font-bold">
                  <span>{team.shortCode}</span>
                  <span className="font-mono tabular-nums text-[#F59E0B]">
                    {shots.filter((s) => s.scored).length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {Array.from({ length: shootoutRounds }, (_, i) => {
                    const shot = shots[i];
                    return (
                      <span
                        key={i}
                        className={`w-6 h-6 rounded flex items-center justify-center font-mono text-xs border ${
                          !shot
                            ? "border-white/15 text-[#8B8680]"
                            : shot.scored
                            ? "bg-[#10B981]/25 border-[#10B981] text-[#10B981] font-bold"
                            : "bg-[#DC2626]/25 border-[#DC2626] text-[#FCA5A5] font-bold"
                        }`}
                      >
                        {!shot ? i + 1 : shot.scored ? "✓" : "✕"}
                      </span>
                    );
                  })}
                </div>
                {interactive && (
                  <div className="space-y-1.5">
                    <select
                      value={kicker}
                      onChange={(e) => setKicker(Number(e.target.value))}
                      className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2 py-1 text-[11px]"
                    >
                      <option value={0}>Anonymous / Fast Toggle</option>
                      {team.roster.map((p) => (
                        <option key={p.playerProfileId} value={p.playerProfileId}>
                          {p.displayName}
                        </option>
                      ))}
                    </select>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onSendEvent("PENALTY_SHOOTOUT", {
                            side,
                            scored: true,
                            ...(kicker > 0 ? { playerId: kicker } : {}),
                          })
                        }
                        className="py-1.5 rounded bg-[#10B981] text-[#08080A] font-bold"
                      >
                        ✓ Scored
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onSendEvent("PENALTY_SHOOTOUT", {
                            side,
                            scored: false,
                            ...(kicker > 0 ? { playerId: kicker } : {}),
                          })
                        }
                        className="py-1.5 rounded bg-[#B91C1C] text-white font-bold"
                      >
                        ✕ Missed
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ZONE 5B: Secondary More / Sanctions Menu */}
      {interactive && (
        <div className={`rounded-lg border ${subSurface}`}>
          <button
            type="button"
            onClick={() => setShowMoreMenu((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between text-left font-semibold text-[#D6CFC2]"
          >
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" />
              More / Sanctions &amp; Phase
            </span>
            {showMoreMenu ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showMoreMenu && (
            <div className="p-3 border-t border-white/10 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {(["A", "B"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setSanctionSide(s);
                        setSanctionPlayerId(0);
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                        sanctionSide === s ? "bg-[#D97706] text-[#08080A]" : "bg-[#161618] text-[#8B8680]"
                      }`}
                    >
                      {s === "A" ? teamA.shortCode : teamB.shortCode}
                    </button>
                  ))}
                  <select
                    value={sanctionPlayerId}
                    onChange={(e) => setSanctionPlayerId(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                  >
                    <option value={0}>Team / Coach</option>
                    {(sanctionSide === "A" ? teamA.roster : teamB.roster).map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSendEvent("PHASE", {
                      phase: detail.phase === "PENALTIES" ? "SET_PLAY" : "PENALTIES",
                    })
                  }
                  className="px-2.5 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] text-[11px]"
                >
                  {detail.phase === "PENALTIES" ? "Return to Set Play" : "Open Penalties Phase"}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSanction("YELLOW")}
                  className="py-1.5 rounded bg-[#EAB308]/20 border border-[#EAB308]/60 text-[#FDE047] font-bold"
                >
                  Yellow Card
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSanction("RED")}
                  className="py-1.5 rounded bg-[#DC2626]/25 border border-[#DC2626] text-[#FCA5A5] font-bold"
                >
                  Red (+1 &amp; Serve)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSanction("EXPULSION")}
                  className="py-1.5 rounded bg-[#B91C1C]/20 border border-[#B91C1C] text-[#FCA5A5] font-semibold"
                >
                  Expulsion
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSanction("DISQUALIFICATION")}
                  className="py-1.5 rounded bg-[#141418] border border-white/15 text-[#D6CFC2] hover:border-[#D97706] font-semibold"
                >
                  Disqualify
                </button>
              </div>

              <div className="flex items-center gap-2 pt-1 border-t border-white/10">
                <input
                  type="text"
                  value={letReason}
                  onChange={(e) => setLetReason(e.target.value)}
                  placeholder="Optional replay / let note..."
                  className="flex-1 bg-[#161618] border border-white/15 rounded px-2.5 py-1 text-[11px]"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    await onSendEvent("REPLAY_LET", { reason: letReason.trim() || undefined });
                    setLetReason("");
                  }}
                  className="px-3 py-1 rounded bg-[#161618] border border-white/20 hover:border-[#D97706] font-semibold"
                >
                  Replay / Let
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
