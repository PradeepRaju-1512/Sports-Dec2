import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeftRight,
  Clock,
  Code2,
  Lock,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Sun,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useApp } from "../context/AppContext.tsx";
import { ApiError, apiFetch } from "../lib/api.ts";
import { Modal } from "../components/Modal.tsx";
import {
  computeElapsedClockMs,
  formatClockMs,
  type DerivedMatchState,
  type SportId,
} from "../../../shared/scoring/types.ts";
import {
  formatMatchTimeline,
  type FormattedTimelineItem,
} from "../../../shared/scoring/formatEvent.ts";
import { VolleyballScorerPanel } from "../components/VolleyballScorerPanel.tsx";
import type { VolleyballDetail } from "../scoring/volleyball.ts";
import { KhoKhoScorerPanel } from "../components/KhoKhoScorerPanel.tsx";
import type { KhoKhoDetail } from "../scoring/khoKho.ts";
import { KabaddiScorerPanel } from "../components/KabaddiScorerPanel.tsx";
import type { KabaddiDetail } from "../scoring/kabaddi.ts";
import { BadmintonScorerPanel } from "../components/BadmintonScorerPanel.tsx";
import type { BadmintonDetail } from "../scoring/badminton.ts";
import { TableTennisScorerPanel } from "../components/TableTennisScorerPanel.tsx";
import type { TTDetail } from "../scoring/tableTennis.ts";
import { ChessScorerPanel } from "../components/ChessScorerPanel.tsx";
import type { ChessFixtureDetail } from "../scoring/chess.ts";

interface MatchSummary {
  id: number;
  status: string;
  roundLabel: string;
  scoreSummary: string | null;
  sport: { name: string; slug: SportId } | null;
  teamA: { id: number; name: string; shortCode: string } | null;
  teamB: { id: number; name: string; shortCode: string } | null;
}

interface HydratedScorerMatch {
  match: {
    id: number;
    status: "UPCOMING" | "LIVE" | "COMPLETED";
    roundLabel: string;
    venue: string;
    version: number;
    lineupAJson: number[];
    lineupBJson: number[];
  };
  sport: { name: string; slug: SportId };
  teamA: {
    id: number;
    name: string;
    shortCode: string;
    roster: Array<{ playerProfileId: number; displayName: string; playingRole: string | null }>;
  };
  teamB: {
    id: number;
    name: string;
    shortCode: string;
    roster: Array<{ playerProfileId: number; displayName: string; playingRole: string | null }>;
  };
  scorerUser: { id: number; name: string } | null;
  playerNames?: Record<number, string>;
  events: Array<{
    seq: number;
    occurredAt: string;
    matchClockMs?: number | null;
    eventType: string;
    payloadJson: Record<string, unknown>;
    voided: boolean;
  }>;
  derived: DerivedMatchState;
  serverNowMs?: number;
  clock?: {
    clockRunning: boolean;
    clockAnchorMs: number | null;
    clockAccumulatedMs: number;
  };
  permissions: { canScore: boolean; canVerify: boolean };
}

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getScopedRoster(
  roster: Array<{ playerProfileId: number; displayName: string; playingRole: string | null }>,
  lineupIds?: number[]
) {
  if (!Array.isArray(lineupIds) || lineupIds.length === 0) return roster;
  const idSet = new Set(lineupIds);
  const inLineup = roster.filter((p) => idSet.has(p.playerProfileId));
  return inLineup.length > 0 ? inLineup : roster;
}

export function ScorerPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, hasGlobalSportsAuthority, subscribeSse, notifyToast } = useApp();

  const [allMatches, setAllMatches] = useState<MatchSummary[]>([]);
  const [activeMatch, setActiveMatch] = useState<HydratedScorerMatch | null>(null);
  const [clockDisplay, setClockDisplay] = useState("00:00");
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [mobileDrawer, setMobileDrawer] = useState<"NONE" | "ROSTERS" | "TIMELINE">("NONE");
  const [busy, setBusy] = useState(false);
  const [offlineCount, setOfflineCount] = useState(0);
  const [inspectItem, setInspectItem] = useState<FormattedTimelineItem | null>(null);
  const [highContrast, setHighContrast] = useState(false);

  // Football 4-zone scorer state
  const [fbCustomAddedMins, setFbCustomAddedMins] = useState(4);
  const [fbGoalScorerA, setFbGoalScorerA] = useState<number>(0);
  const [fbGoalAssistA, setFbGoalAssistA] = useState<number>(0);
  const [fbGoalTypeA, setFbGoalTypeA] = useState<"OPEN_PLAY" | "PENALTY" | "FREE_KICK" | "OWN_GOAL">("OPEN_PLAY");
  const [fbGoalScorerB, setFbGoalScorerB] = useState<number>(0);
  const [fbGoalAssistB, setFbGoalAssistB] = useState<number>(0);
  const [fbGoalTypeB, setFbGoalTypeB] = useState<"OPEN_PLAY" | "PENALTY" | "FREE_KICK" | "OWN_GOAL">("OPEN_PLAY");
  const [fbCardPlayerA, setFbCardPlayerA] = useState<number>(0);
  const [fbCardReasonA, setFbCardReasonA] = useState<"FOUL" | "DISSENT" | "TIME_WASTING">("FOUL");
  const [fbCardPlayerB, setFbCardPlayerB] = useState<number>(0);
  const [fbCardReasonB, setFbCardReasonB] = useState<"FOUL" | "DISSENT" | "TIME_WASTING">("FOUL");
  const [fbSubSide, setFbSubSide] = useState<"A" | "B">("A");
  const [fbSubOutId, setFbSubOutId] = useState<number>(0);
  const [fbSubInId, setFbSubInId] = useState<number>(0);
  const [fbPenKickerA, setFbPenKickerA] = useState<number>(0);
  const [fbPenKickerB, setFbPenKickerB] = useState<number>(0);
  const [motmOverrideId, setMotmOverrideId] = useState<number>(0);

  // Cricket player, dismissal & modal state
  const [batterId, setBatterId] = useState<number>(0);
  const [nonStrikerId, setNonStrikerId] = useState<number>(0);
  const [bowlerId, setBowlerId] = useState<number>(0);
  const [wicketType, setWicketType] = useState<"BOWLED" | "CAUGHT" | "LBW" | "RUN_OUT" | "STUMPED" | "HIT_WICKET" | "RETIRED_HURT">("BOWLED");
  const [fielderId, setFielderId] = useState<number>(0);
  const [activeSide, setActiveSide] = useState<"A" | "B">("A");
  const [extraPanel, setExtraPanel] = useState<"NONE" | "WD" | "NB" | "B" | "LB">("NONE");
  const [showWicketModal, setShowWicketModal] = useState(false);
  const [dismissedSide, setDismissedSide] = useState<"STRIKER" | "NON_STRIKER">("STRIKER");
  const [nextBatterId, setNextBatterId] = useState<number>(0);
  const [showInningsModal, setShowInningsModal] = useState(false);
  const [inn2Batter1, setInn2Batter1] = useState<number>(0);
  const [inn2Batter2, setInn2Batter2] = useState<number>(0);
  const [inn2Bowler, setInn2Bowler] = useState<number>(0);
  const [showSuperOverModal, setShowSuperOverModal] = useState<"NONE" | "START" | "SWITCH">("NONE");
  const [soBattingSide, setSoBattingSide] = useState<"A" | "B">("A");
  const [soBatter1, setSoBatter1] = useState<number>(0);
  const [soBatter2, setSoBatter2] = useState<number>(0);
  const [soBowler, setSoBowler] = useState<number>(0);
  const [chessSan, setChessSan] = useState("e4");
  const [carromWinnerSide, setCarromWinnerSide] = useState<"A" | "B">("A");
  const [carromCoinsLeft, setCarromCoinsLeft] = useState<number>(1);
  const [carromQueenCovered, setCarromQueenCovered] = useState<boolean>(false);
  const [carromShowPlayers, setCarromShowPlayers] = useState<boolean>(false);
  const [carromSideAIds, setCarromSideAIds] = useState<number[]>([]);
  const [carromSideBIds, setCarromSideBIds] = useState<number[]>([]);
  const [showWalkoverModal, setShowWalkoverModal] = useState(false);
  const [walkoverWinnerSide, setWalkoverWinnerSide] = useState<"A" | "B">("A");
  const [walkoverReason, setWalkoverReason] = useState("");
  const [showRevisedTargetModal, setShowRevisedTargetModal] = useState(false);
  const [revisedOversInput, setRevisedOversInput] = useState<number>(8);
  const [revisedTargetInput, setRevisedTargetInput] = useState<number>(60);
  const [revisedTargetReason, setRevisedTargetReason] = useState("Reduced overs due to bad light / rain");
  const oversStripRef = useRef<HTMLDivElement | null>(null);

  const requestedId = Number(searchParams.get("matchId") ?? 0);

  const loadList = useCallback(async () => {
    try {
      const res = await apiFetch<{
        liveMatches: MatchSummary[];
        upcomingMatches: MatchSummary[];
        completedMatches: MatchSummary[];
      }>("/api/matches");
      const combined = [...res.liveMatches, ...res.upcomingMatches, ...res.completedMatches];
      setAllMatches(combined);
      if (!requestedId && combined.length > 0) {
        setSearchParams({ matchId: String(combined[0].id) }, { replace: true });
      }
    } catch {
      // handled
    }
  }, [requestedId, setSearchParams]);

  const loadMatch = useCallback(async () => {
    if (!requestedId) return;
    try {
      const res = await apiFetch<HydratedScorerMatch>(`/api/matches/${requestedId}`);
      setActiveMatch(res);
      if (typeof res.serverNowMs === "number") {
        setClockOffsetMs(res.serverNowMs - Date.now());
      }
    } catch (err) {
      notifyToast("error", (err as Error).message);
    }
  }, [requestedId, notifyToast]);

  // Cricket derived state helpers
  const isCricket = activeMatch?.sport.slug === "cricket";
  const isMatchDecided = Boolean(
    activeMatch?.match.status === "LIVE" && activeMatch?.derived.isMatchDecided
  );
  const cricDetail = isCricket
    ? (activeMatch.derived.detail as {
        currentInningsIdx?: number;
        oversLimit?: number;
        crr?: number;
        rrr?: number | null;
        target?: number | null;
        runsNeeded?: number | null;
        ballsRemaining?: number;
        freeHit?: boolean;
        battingSide?: "A" | "B";
        bowlingSide?: "A" | "B";
        strikerId?: number | null;
        nonStrikerId?: number | null;
        bowlerId?: number | null;
        lastCompletedOverBowlerId?: number | null;
        overJustCompleted?: boolean;
        innings1Complete?: boolean;
        innings2Complete?: boolean;
        matchTied?: boolean;
        extras?: { wd: number; nb: number; b: number; lb: number };
        activeBatters?: Array<{ playerId: number; runs: number; balls: number; fours: number; sixes: number; out: boolean; dismissal: string }>;
        activeBowlers?: Array<{ playerId: number; balls: number; maidens: number; runs: number; wickets: number }>;
        oversGroups?: Array<{ overNumber: number; balls: string[]; isSuperOver?: boolean; superOverIndex?: number }>;
        isSuperOver?: boolean;
        superOverIndex?: number;
        superOverHalf?: number;
        superOverTarget?: number | null;
        superOverHalf1Complete?: boolean;
        superOverComplete?: boolean;
      })
    : null;

  const cricBattingSide: "A" | "B" = cricDetail?.battingSide ?? activeSide;
  const cricBowlingSide: "A" | "B" = cricBattingSide === "A" ? "B" : "A";
  const isClockSport = Boolean(
    activeMatch && ["football", "chess"].includes(activeMatch.sport.slug)
  );

  const cricBatRoster = useMemo(() => {
    if (!activeMatch || !isCricket) return [];
    const team = cricBattingSide === "A" ? activeMatch.teamA : activeMatch.teamB;
    const lineup = cricBattingSide === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson;
    return getScopedRoster(team.roster, lineup);
  }, [activeMatch, isCricket, cricBattingSide]);

  const cricBowlRoster = useMemo(() => {
    if (!activeMatch || !isCricket) return [];
    const team = cricBowlingSide === "A" ? activeMatch.teamA : activeMatch.teamB;
    const lineup = cricBowlingSide === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson;
    return getScopedRoster(team.roster, lineup);
  }, [activeMatch, isCricket, cricBowlingSide]);

  const cricBatterMap = useMemo(() => {
    const map: Record<number, { runs: number; balls: number; fours: number; sixes: number; out: boolean; dismissal: string }> = {};
    for (const b of cricDetail?.activeBatters ?? []) {
      map[b.playerId] = b;
    }
    return map;
  }, [cricDetail?.activeBatters]);

  const cricBowlerMap = useMemo(() => {
    const map: Record<number, { balls: number; maidens: number; runs: number; wickets: number }> = {};
    for (const bw of cricDetail?.activeBowlers ?? []) {
      map[bw.playerId] = bw;
    }
    return map;
  }, [cricDetail?.activeBowlers]);

  const availableBatters = useMemo(
    () => cricBatRoster.filter((p) => !cricBatterMap[p.playerProfileId]?.out),
    [cricBatRoster, cricBatterMap]
  );

  // Sync striker, non-striker, and bowler cleanly from reducer + team-scoped rosters
  useEffect(() => {
    if (!activeMatch || !isCricket) return;
    if (cricDetail?.battingSide && cricDetail.battingSide !== activeSide) {
      setActiveSide(cricDetail.battingSide);
    }

    const validBatIds = new Set(availableBatters.map((p) => p.playerProfileId));
    const desiredStriker =
      cricDetail?.strikerId && validBatIds.has(cricDetail.strikerId)
        ? cricDetail.strikerId
        : availableBatters[0]?.playerProfileId ?? 0;

    let desiredNonStriker =
      cricDetail?.nonStrikerId &&
      validBatIds.has(cricDetail.nonStrikerId) &&
      cricDetail.nonStrikerId !== desiredStriker
        ? cricDetail.nonStrikerId
        : availableBatters.find((p) => p.playerProfileId !== desiredStriker)?.playerProfileId ?? 0;

    setBatterId(desiredStriker);
    setNonStrikerId(desiredNonStriker);

    const validBowlIds = new Set(cricBowlRoster.map((p) => p.playerProfileId));
    const desiredBowler =
      cricDetail?.bowlerId && validBowlIds.has(cricDetail.bowlerId)
        ? cricDetail.bowlerId
        : cricBowlRoster[0]?.playerProfileId ?? 0;
    setBowlerId(desiredBowler);
    setFielderId((prev) => (validBowlIds.has(prev) ? prev : 0));
  }, [
    activeMatch?.match.id,
    isCricket,
    cricDetail?.battingSide,
    cricDetail?.strikerId,
    cricDetail?.nonStrikerId,
    cricDetail?.bowlerId,
    availableBatters,
    cricBowlRoster,
    activeSide,
  ]);

  // Auto-scroll chronological over strip to the active over
  useEffect(() => {
    if (oversStripRef.current) {
      oversStripRef.current.scrollLeft = oversStripRef.current.scrollWidth;
    }
  }, [cricDetail?.oversGroups?.length, activeMatch?.events.length]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    loadMatch();
  }, [loadMatch, user?.id]);

  const activeMatchIdRef = useRef<number | null>(null);
  activeMatchIdRef.current = activeMatch?.match.id ?? null;

  // Filtered SSE listener: only react to events for the match list or the active match
  useEffect(() => {
    let listTimer: ReturnType<typeof setTimeout> | null = null;
    let matchTimer: ReturnType<typeof setTimeout> | null = null;

    const unsubscribe = subscribeSse((type, d) => {
      if (type === "MATCH_STATUS") {
        if (listTimer) clearTimeout(listTimer);
        listTimer = setTimeout(() => {
          loadList();
        }, 150);
      }

      const currentId = activeMatchIdRef.current;
      if (!currentId || Number(d.matchId) !== currentId) return;

      if (type === "MATCH_CLOCK") {
        setActiveMatch((prev) =>
          prev
            ? {
                ...prev,
                match: {
                  ...prev.match,
                  version: typeof d.version === "number" ? d.version : prev.match.version,
                },
                derived: {
                  ...prev.derived,
                  clock: {
                    running: Boolean(d.clockRunning),
                    anchorEpochMs: d.clockAnchorMs ? Number(d.clockAnchorMs) : null,
                    accumulatedMs: Number(d.clockAccumulatedMs ?? 0),
                  },
                },
              }
            : prev
        );
        return;
      }

      if (type === "MATCH_EVENT" || type === "MATCH_STATUS" || type === "MATCH_LINEUP") {
        if (matchTimer) clearTimeout(matchTimer);
        matchTimer = setTimeout(() => {
          loadMatch();
        }, 100);
      }
    });

    return () => {
      if (listTimer) clearTimeout(listTimer);
      if (matchTimer) clearTimeout(matchTimer);
      unsubscribe();
    };
  }, [subscribeSse, loadList, loadMatch]);

  // Timestamp-anchored clock ticker with server clock skew compensation
  useEffect(() => {
    if (!activeMatch) return;
    const updateClock = () => {
      const ms = computeElapsedClockMs(activeMatch.derived.clock, Date.now() + clockOffsetMs);
      setClockDisplay(formatClockMs(ms));
    };
    updateClock();
    const timer = setInterval(updateClock, 250);
    return () => clearInterval(timer);
  }, [activeMatch, clockOffsetMs]);

  const timelineItems = useMemo(() => {
    if (!activeMatch) return [];
    const playerNames: Record<number, string> = { ...(activeMatch.playerNames ?? {}) };
    for (const p of [...activeMatch.teamA.roster, ...activeMatch.teamB.roster]) {
      playerNames[p.playerProfileId] = p.displayName;
    }
    return formatMatchTimeline(activeMatch.events, {
      sportId: activeMatch.sport.slug,
      teamAShort: activeMatch.teamA.shortCode,
      teamBShort: activeMatch.teamB.shortCode,
      playerNames,
    });
  }, [activeMatch]);

  const canActuallyScore = Boolean(
    user &&
      activeMatch &&
      activeMatch.permissions.canScore &&
      (hasGlobalSportsAuthority || activeMatch.scorerUser?.id === user.id)
  );

  // Desktop keyboard shortcuts for live Cricket scoring (single stable listener via ref)
  const cricketKeyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  cricketKeyHandlerRef.current = (e: KeyboardEvent) => {
    if (!isCricket || !canActuallyScore || activeMatch?.match.status !== "LIVE" || busy) return;
    if (showWicketModal || showInningsModal || showSuperOverModal !== "NONE" || cricDetail?.overJustCompleted) {
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      handleUndo();
      return;
    }
    if (isMatchDecided) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (["0", "1", "2", "3", "4", "6"].includes(k)) {
      e.preventDefault();
      sendEvent("BALL", {
        side: cricBattingSide,
        runs: Number(k),
        extraType: null,
        wicket: false,
        batterId,
        nonStrikerId,
        bowlerId,
      });
    } else if (k === "w") {
      e.preventDefault();
      setExtraPanel((p) => (p === "WD" ? "NONE" : "WD"));
    } else if (k === "n") {
      e.preventDefault();
      setExtraPanel((p) => (p === "NB" ? "NONE" : "NB"));
    } else if (k === "x") {
      e.preventDefault();
      setDismissedSide("STRIKER");
      if (cricDetail?.freeHit) setWicketType("RUN_OUT");
      setShowWicketModal(true);
    } else if (k === "s") {
      e.preventDefault();
      sendEvent("SWAP_STRIKE", {});
    }
  };

  useEffect(() => {
    const listener = (e: KeyboardEvent) => cricketKeyHandlerRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const sendClockAction = async (action: "START" | "PAUSE" | "RESET" | "ADJUST", deltaMs?: number) => {
    if (!activeMatch || !canActuallyScore) return;
    setBusy(true);
    try {
      const res = await apiFetch<{
        clockRunning: boolean;
        clockAnchorMs: number | null;
        clockAccumulatedMs: number;
        version: number;
      }>(`/api/matches/${activeMatch.match.id}/clock`, {
        method: "POST",
        body: JSON.stringify({
          action,
          ...(deltaMs !== undefined ? { deltaMs } : {}),
          expectedVersion: activeMatch.match.version,
        }),
      });
      setActiveMatch((prev) =>
        prev
          ? {
              ...prev,
              match: { ...prev.match, version: res.version },
              derived: {
                ...prev.derived,
                clock: {
                  running: res.clockRunning,
                  anchorEpochMs: res.clockAnchorMs,
                  accumulatedMs: res.clockAccumulatedMs,
                },
              },
            }
          : prev
      );
    } catch (err) {
      notifyToast("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const offlineQueueKey = useMemo(
    () =>
      activeMatch && user
        ? `iiitt_scorer_offline_queue_v2_${activeMatch.match.id}_${user.id}`
        : "iiitt_scorer_offline_queue_v2_default",
    [activeMatch?.match.id, user?.id]
  );

  useEffect(() => {
    try {
      const raw = localStorage.getItem(offlineQueueKey);
      const q = raw ? (JSON.parse(raw) as unknown[]) : [];
      setOfflineCount(Array.isArray(q) ? q.length : 0);
    } catch {
      setOfflineCount(0);
    }
  }, [offlineQueueKey]);

  const sendEvent = async (eventType: string, payloadJson: Record<string, unknown>) => {
    if (!activeMatch || !canActuallyScore) return;
    setBusy(true);
    const idempotencyKey = createIdempotencyKey();
    const elapsed = computeElapsedClockMs(activeMatch.derived.clock, Date.now() + clockOffsetMs);
    const expectedVersion = activeMatch.match.version;
    try {
      const res = await apiFetch<{
        derived: DerivedMatchState;
        version: number;
        clock?: { clockRunning: boolean; clockAnchorMs: number | null; clockAccumulatedMs: number } | null;
      }>(`/api/matches/${activeMatch.match.id}/events`, {
        method: "POST",
        headers: { "X-Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          eventType,
          payloadJson,
          matchClockMs: elapsed,
          expectedVersion,
          idempotencyKey,
        }),
      });
      if (res.clock) {
        setActiveMatch((prev) =>
          prev
            ? {
                ...prev,
                match: { ...prev.match, version: res.version },
                derived: res.derived,
              }
            : prev
        );
      }
      await loadMatch();
    } catch (err) {
      const isRetryableNetworkOrTimeout =
        err instanceof TypeError || (err instanceof ApiError && err.status === 408);
      if (isRetryableNetworkOrTimeout) {
        const preservedKey =
          err instanceof ApiError && err.idempotencyKey ? err.idempotencyKey : idempotencyKey;
        let q: Array<Record<string, unknown>> = [];
        try {
          const raw = localStorage.getItem(offlineQueueKey);
          const parsedQueue = raw ? JSON.parse(raw) : [];
          q = Array.isArray(parsedQueue) ? parsedQueue : [];
        } catch {
          localStorage.removeItem(offlineQueueKey);
          q = [];
        }
        q.push({
          matchId: activeMatch.match.id,
          eventType,
          payloadJson,
          matchClockMs: elapsed,
          idempotencyKey: preservedKey,
        });
        localStorage.setItem(offlineQueueKey, JSON.stringify(q));
        setOfflineCount(q.length);
        notifyToast(
          "info",
          err instanceof ApiError && err.status === 408
            ? "Request timed out — event queued locally with preserved idempotency key."
            : "Network offline — event queued locally with idempotency key."
        );
      } else {
        notifyToast("error", (err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async () => {
    if (!activeMatch || !canActuallyScore) return;
    const activeEvs = activeMatch.events.filter((e) => !e.voided);
    const lastEv = activeEvs[activeEvs.length - 1];
    if (!lastEv) return;
    setBusy(true);
    try {
      await apiFetch(`/api/matches/${activeMatch.match.id}/events/${lastEv.seq}/void`, {
        method: "POST",
        body: JSON.stringify({ expectedVersion: activeMatch.match.version }),
      });
      await loadMatch();
      notifyToast("info", `Undid event #${lastEv.seq}.`);
    } catch (err) {
      notifyToast("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const patchEvent = async (seq: number, payloadJson: Record<string, unknown>) => {
    if (!activeMatch || !canActuallyScore) return;
    setBusy(true);
    try {
      await apiFetch(`/api/matches/${activeMatch.match.id}/events/${seq}`, {
        method: "PATCH",
        body: JSON.stringify({
          payloadJson,
          expectedVersion: activeMatch.match.version,
        }),
      });
      await loadMatch();
    } catch (err) {
      notifyToast("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleTransition = async (nextStatus: "LIVE" | "COMPLETED") => {
    if (!activeMatch || !canActuallyScore) return;
    setBusy(true);
    try {
      await apiFetch(`/api/matches/${activeMatch.match.id}/transition`, {
        method: "POST",
        body: JSON.stringify({
          nextStatus,
          expectedVersion: activeMatch.match.version,
          ...(nextStatus === "COMPLETED" && motmOverrideId
            ? { motmPlayerProfileId: motmOverrideId }
            : {}),
        }),
      });
      await loadMatch();
      notifyToast("success", `Match transitioned to ${nextStatus}.`);
    } catch (err) {
      notifyToast("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const flushOfflineQueue = useCallback(async () => {
    if (!canActuallyScore) return;
    const raw = localStorage.getItem(offlineQueueKey);
    if (!raw) return;
    let q: Array<{
      matchId: number;
      eventType: string;
      payloadJson: Record<string, unknown>;
      matchClockMs?: number;
      expectedVersion?: number;
      idempotencyKey?: string;
    }>;
    try {
      q = JSON.parse(raw);
    } catch {
      localStorage.removeItem(offlineQueueKey);
      setOfflineCount(0);
      return;
    }
    if (!Array.isArray(q) || q.length === 0) return;

    const remaining: typeof q = [];
    let syncedCount = 0;
    let droppedConflicts = 0;
    let lastDropReason = "";

    for (const item of q) {
      const key = item.idempotencyKey ?? createIdempotencyKey();
      try {
        await apiFetch(`/api/matches/${item.matchId}/events`, {
          method: "POST",
          headers: { "X-Idempotency-Key": key },
          body: JSON.stringify({
            eventType: item.eventType,
            payloadJson: item.payloadJson,
            ...(item.matchClockMs !== undefined ? { matchClockMs: item.matchClockMs } : {}),
            idempotencyKey: key,
          }),
        });
        syncedCount += 1;
      } catch (err) {
        // Keep 408 (timeout), 429 (rate limit), 5xx, and network errors queued with preserved key.
        // Drop terminal 4xx errors (e.g., 400 invalid/closed, 403 forbidden, 409 conflict) and surface reason.
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
          droppedConflicts += 1;
          lastDropReason = err.message;
        } else {
          remaining.push({ ...item, idempotencyKey: key });
        }
      }
    }

    localStorage.setItem(offlineQueueKey, JSON.stringify(remaining));
    setOfflineCount(remaining.length);
    await loadMatch();

    if (droppedConflicts > 0) {
      notifyToast(
        "error",
        `${droppedConflicts} queued event(s) rejected (${lastDropReason || "match state conflict"}) and discarded. Scoreboard resynced.`
      );
    } else if (remaining.length === 0) {
      notifyToast("success", `Synced ${syncedCount} queued offline event(s).`);
    } else if (syncedCount > 0) {
      notifyToast("info", `Synced ${syncedCount} event(s); ${remaining.length} still pending.`);
    } else {
      notifyToast("error", `Failed to sync ${remaining.length} queued offline event(s).`);
    }
  }, [canActuallyScore, offlineQueueKey, loadMatch, notifyToast]);

  useEffect(() => {
    const onOnline = () => {
      if (canActuallyScore && offlineCount > 0) {
        flushOfflineQueue();
      }
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [canActuallyScore, offlineCount, flushOfflineQueue]);

  const handleVoidSeq = async (seq: number) => {
    if (!activeMatch || !canActuallyScore || busy) return;
    setBusy(true);
    try {
      await apiFetch(`/api/matches/${activeMatch.match.id}/events/${seq}/void`, {
        method: "POST",
        body: JSON.stringify({ expectedVersion: activeMatch.match.version }),
      });
      await loadMatch();
      notifyToast("info", `Voided event #${seq}.`);
    } catch (err) {
      notifyToast("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const badgeClass = (tone: FormattedTimelineItem["badgeTone"]) => {
    switch (tone) {
      case "crimson":
        return "bg-[#DC2626] text-white border-[#DC2626]";
      case "ochre":
        return "bg-[#D97706]/25 text-[#F59E0B] border-[#D97706]";
      case "emerald":
        return "bg-[#10B981]/20 text-[#10B981] border-[#10B981]/60";
      default:
        return "bg-[#141418] text-[#D6CFC2] border-white/15";
    }
  };

  const renderTimelineRows = () => (
    <div className="max-h-[440px] overflow-y-auto space-y-2 pr-1">
      {timelineItems.length === 0 ? (
        <p className="text-xs text-[#8B8680] py-4 text-center">No scoring events logged yet.</p>
      ) : (
        timelineItems.map((item) => (
          <div
            key={item.seq}
            className={`p-2.5 rounded border flex items-center justify-between gap-2.5 min-w-0 ${
              item.voided
                ? "bg-[#0D0D0F]/50 border-white/5 opacity-45 line-through"
                : "bg-[#0D0D0F] border-white/10"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="flex flex-col items-center shrink-0 w-11">
                <span className="font-mono text-[10px] text-[#8B8680]">#{item.seq}</span>
                <span className="font-mono text-[10px] text-[#D97706] truncate max-w-full">
                  {item.contextLabel}
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded border font-mono text-[11px] font-bold shrink-0 ${badgeClass(
                  item.badgeTone
                )}`}
              >
                {item.badge}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#F5F2EB] truncate">
                  {item.headline}
                </div>
                <div className="text-[11px] text-[#8B8680] truncate">{item.subline}</div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {canActuallyScore && activeMatch?.match.status === "LIVE" && !item.voided && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleVoidSeq(item.seq)}
                  title="Delete / Void Event"
                  className="p-1.5 rounded bg-[#161618] border border-white/10 hover:border-[#DC2626]/60 text-[#8B8680] hover:text-[#FCA5A5]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              {hasGlobalSportsAuthority && (
                <button
                  type="button"
                  onClick={() => setInspectItem(item)}
                  title="Inspect Raw Event"
                  className="p-1.5 rounded bg-[#161618] border border-white/10 hover:border-[#D97706]/60 text-[#8B8680] hover:text-[#F5F2EB]"
                >
                  <Code2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        ))
      )}
    </div>
  );

  const renderSportPad = () => {
    if (!activeMatch || !canActuallyScore || activeMatch.match.status !== "LIVE") {
      return null;
    }

    const sport = activeMatch.sport.slug;

    if (sport === "cricket") {
      const strikerStat = cricBatterMap[batterId] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 };
      const nonStrikerStat = cricBatterMap[nonStrikerId] ?? { runs: 0, balls: 0, fours: 0, sixes: 0 };
      const bowlerStat = cricBowlerMap[bowlerId] ?? { balls: 0, maidens: 0, runs: 0, wickets: 0 };
      const strikerSr = strikerStat.balls > 0 ? ((strikerStat.runs / strikerStat.balls) * 100).toFixed(1) : "0.0";
      const nonStrikerSr = nonStrikerStat.balls > 0 ? ((nonStrikerStat.runs / nonStrikerStat.balls) * 100).toFixed(1) : "0.0";
      const bowlerOvers = `${Math.floor(bowlerStat.balls / 6)}.${bowlerStat.balls % 6}`;
      const bowlerEcon = bowlerStat.balls > 0 ? ((bowlerStat.runs * 6) / bowlerStat.balls).toFixed(2) : "0.00";
      const strikerName = cricBatRoster.find((p) => p.playerProfileId === batterId)?.displayName ?? "Striker";
      const nonStrikerName = cricBatRoster.find((p) => p.playerProfileId === nonStrikerId)?.displayName ?? "Non-Striker";
      const bowlerName = cricBowlRoster.find((p) => p.playerProfileId === bowlerId)?.displayName ?? "Bowler";
      const inningsBlocked = Boolean(
        isMatchDecided ||
          cricDetail?.innings1Complete ||
          cricDetail?.innings2Complete ||
          cricDetail?.superOverHalf1Complete ||
          cricDetail?.superOverComplete
      );

      return (
        <div className="space-y-3.5">
          {/* Live Crease Mini-Scorecard */}
          <div className="p-3 rounded bg-[#0D0D0F] border border-white/10 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#F59E0B] truncate">* {strikerName}</span>
                  <span className="font-mono text-[#F5F2EB] shrink-0">
                    {strikerStat.runs} ({strikerStat.balls}) · {strikerStat.fours}×4 · {strikerStat.sixes}×6 · SR {strikerSr}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[#D6CFC2]">
                  <span className="truncate">{nonStrikerName}</span>
                  <span className="font-mono text-[#8B8680] shrink-0">
                    {nonStrikerStat.runs} ({nonStrikerStat.balls}) · {nonStrikerStat.fours}×4 · {nonStrikerStat.sixes}×6 · SR {nonStrikerSr}
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={busy || isMatchDecided || !batterId || !nonStrikerId}
                onClick={() => sendEvent("SWAP_STRIKE", {})}
                title="Swap Strike (S)"
                className="px-2.5 py-1.5 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] text-[11px] font-semibold flex items-center gap-1 shrink-0"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-[#D97706]" /> Swap Strike
              </button>
            </div>
            <div className="pt-1.5 border-t border-white/10 flex items-center justify-between text-[11px]">
              <span className="text-[#8B8680]">
                Bowler: <span className="text-[#F5F2EB] font-semibold">{bowlerName}</span>
              </span>
              <span className="font-mono text-[#10B981]">
                {bowlerOvers}-{bowlerStat.maidens}-{bowlerStat.runs}-{bowlerStat.wickets} · ECON {bowlerEcon}
              </span>
            </div>
          </div>

          {/* Strict Team-Scoped Player Selectors */}
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>
              <label className="text-[10px] text-[#8B8680] uppercase block mb-1">Striker</label>
              <select
                value={batterId}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  setBatterId(nextId);
                  sendEvent("SET_PLAYERS", { strikerId: nextId, nonStrikerId, bowlerId });
                }}
                className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2 py-1.5"
              >
                {availableBatters
                  .filter((p) => p.playerProfileId !== nonStrikerId)
                  .map((p) => (
                    <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                  ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] text-[#8B8680] uppercase block mb-1">Non-Striker</label>
              <select
                value={nonStrikerId}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  setNonStrikerId(nextId);
                  sendEvent("SET_PLAYERS", { strikerId: batterId, nonStrikerId: nextId, bowlerId });
                }}
                className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2 py-1.5"
              >
                {availableBatters
                  .filter((p) => p.playerProfileId !== batterId)
                  .map((p) => (
                    <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                  ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] text-[#8B8680] uppercase block mb-1">Bowler</label>
              <select
                value={bowlerId}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  setBowlerId(nextId);
                  sendEvent("SET_PLAYERS", { strikerId: batterId, nonStrikerId, bowlerId: nextId });
                }}
                className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2 py-1.5"
              >
                {cricBowlRoster.map((p) => (
                  <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Primary Runs + Extras Triggers */}
          <div className="grid grid-cols-4 gap-2">
            {[0, 1, 2, 3, 4, 6].map((runs) => (
              <button
                key={runs}
                disabled={busy || inningsBlocked}
                onClick={() =>
                  sendEvent("BALL", {
                    side: cricBattingSide,
                    runs,
                    extraType: null,
                    wicket: false,
                    batterId,
                    nonStrikerId,
                    bowlerId,
                  })
                }
                className={`py-3 rounded font-editorial text-2xl border transition ${
                  runs === 4 || runs === 6
                    ? "bg-[#D97706]/25 border-[#D97706] text-[#F59E0B]"
                    : "bg-[#161618] border-white/15 hover:border-[#F5F2EB]"
                }`}
              >
                {runs}
              </button>
            ))}
            <button
              type="button"
              disabled={busy || inningsBlocked}
              onClick={() => setExtraPanel((p) => (p === "WD" ? "NONE" : "WD"))}
              className={`py-3 rounded font-bold text-xs border ${
                extraPanel === "WD"
                  ? "bg-[#D97706] text-[#08080A] border-[#D97706]"
                  : "bg-[#161618] border-white/15 hover:border-[#D97706]"
              }`}
            >
              WIDE
            </button>
            <button
              type="button"
              disabled={busy || inningsBlocked}
              onClick={() => setExtraPanel((p) => (p === "NB" ? "NONE" : "NB"))}
              className={`py-3 rounded font-bold text-xs border ${
                extraPanel === "NB"
                  ? "bg-[#D97706] text-[#08080A] border-[#D97706]"
                  : "bg-[#161618] border-white/15 hover:border-[#D97706]"
              }`}
            >
              NO BALL
            </button>
          </div>

          {/* Variable Extras Sub-Chips */}
          {extraPanel === "WD" && (
            <div className="p-2.5 rounded bg-[#0D0D0F] border border-[#D97706]/50 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[10px] uppercase font-bold text-[#D97706]">Wide (+1 + extra):</span>
              {[0, 1, 2, 4].map((ex) => (
                <button
                  key={ex}
                  disabled={busy}
                  onClick={() => {
                    setExtraPanel("NONE");
                    sendEvent("BALL", {
                      side: cricBattingSide,
                      runs: ex,
                      extraType: "WD",
                      wicket: false,
                      batterId,
                      nonStrikerId,
                      bowlerId,
                    });
                  }}
                  className="px-3 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] font-mono font-bold"
                >
                  WD +{ex}
                </button>
              ))}
            </div>
          )}

          {extraPanel === "NB" && (
            <div className="p-2.5 rounded bg-[#0D0D0F] border border-[#D97706]/50 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[10px] uppercase font-bold text-[#D97706]">No Ball (+1 + runs):</span>
              {[0, 1, 2, 4, 6].map((ex) => (
                <button
                  key={ex}
                  disabled={busy}
                  onClick={() => {
                    setExtraPanel("NONE");
                    sendEvent("BALL", {
                      side: cricBattingSide,
                      runs: ex,
                      extraType: "NB",
                      wicket: false,
                      batterId,
                      nonStrikerId,
                      bowlerId,
                    });
                  }}
                  className="px-3 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] font-mono font-bold"
                >
                  NB +{ex}
                </button>
              ))}
            </div>
          )}

          {extraPanel === "B" && (
            <div className="p-2.5 rounded bg-[#0D0D0F] border border-white/20 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[10px] uppercase font-bold text-[#D6CFC2]">Byes:</span>
              {[1, 2, 3, 4].map((ex) => (
                <button
                  key={ex}
                  disabled={busy}
                  onClick={() => {
                    setExtraPanel("NONE");
                    sendEvent("BALL", {
                      side: cricBattingSide,
                      runs: ex,
                      extraType: "B",
                      wicket: false,
                      batterId,
                      nonStrikerId,
                      bowlerId,
                    });
                  }}
                  className="px-3 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] font-mono font-bold"
                >
                  B {ex}
                </button>
              ))}
            </div>
          )}

          {extraPanel === "LB" && (
            <div className="p-2.5 rounded bg-[#0D0D0F] border border-white/20 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[10px] uppercase font-bold text-[#D6CFC2]">Leg Byes:</span>
              {[1, 2, 3, 4].map((ex) => (
                <button
                  key={ex}
                  disabled={busy}
                  onClick={() => {
                    setExtraPanel("NONE");
                    sendEvent("BALL", {
                      side: cricBattingSide,
                      runs: ex,
                      extraType: "LB",
                      wicket: false,
                      batterId,
                      nonStrikerId,
                      bowlerId,
                    });
                  }}
                  className="px-3 py-1 rounded bg-[#161618] border border-white/15 hover:border-[#D97706] font-mono font-bold"
                >
                  LB {ex}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-4 gap-2">
            <button
              type="button"
              disabled={busy || inningsBlocked}
              onClick={() => {
                setDismissedSide("STRIKER");
                setNextBatterId(
                  availableBatters.find(
                    (p) => p.playerProfileId !== batterId && p.playerProfileId !== nonStrikerId
                  )?.playerProfileId ?? 0
                );
                if (cricDetail?.freeHit) setWicketType("RUN_OUT");
                setShowWicketModal(true);
              }}
              className="py-2.5 rounded bg-[#B91C1C] hover:bg-[#DC2626] font-bold text-xs uppercase"
            >
              Wicket
            </button>
            <button
              type="button"
              disabled={busy || inningsBlocked}
              onClick={() => setExtraPanel((p) => (p === "B" ? "NONE" : "B"))}
              className={`py-2.5 rounded border text-xs font-semibold ${
                extraPanel === "B"
                  ? "bg-white/20 border-white/40"
                  : "bg-[#161618] border-white/15"
              }`}
            >
              Bye
            </button>
            <button
              type="button"
              disabled={busy || inningsBlocked}
              onClick={() => setExtraPanel((p) => (p === "LB" ? "NONE" : "LB"))}
              className={`py-2.5 rounded border text-xs font-semibold ${
                extraPanel === "LB"
                  ? "bg-white/20 border-white/40"
                  : "bg-[#161618] border-white/15"
              }`}
            >
              Leg Bye
            </button>
            {cricDetail?.currentInningsIdx === 0 && !cricDetail?.isSuperOver && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const nextSide = cricBattingSide === "A" ? "B" : "A";
                  const nextBatList = getScopedRoster(
                    nextSide === "A" ? activeMatch.teamA.roster : activeMatch.teamB.roster,
                    nextSide === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson
                  );
                  const nextBowlList = getScopedRoster(
                    nextSide === "A" ? activeMatch.teamB.roster : activeMatch.teamA.roster,
                    nextSide === "A" ? activeMatch.match.lineupBJson : activeMatch.match.lineupAJson
                  );
                  setInn2Batter1(nextBatList[0]?.playerProfileId ?? 0);
                  setInn2Batter2(nextBatList[1]?.playerProfileId ?? 0);
                  setInn2Bowler(nextBowlList[0]?.playerProfileId ?? 0);
                  setShowInningsModal(true);
                }}
                className="py-2.5 rounded bg-[#161618] border border-[#D97706]/50 text-[#D97706] text-xs font-bold uppercase"
              >
                2nd Inn
              </button>
            )}
          </div>
          <div className="text-[10px] text-[#8B8680] hidden lg:block">
            Shortcuts: <span className="font-mono">0-6</span> runs · <span className="font-mono">W</span> wide · <span className="font-mono">N</span> no ball · <span className="font-mono">X</span> wicket · <span className="font-mono">S</span> swap strike · <span className="font-mono">Ctrl+Z</span> undo
          </div>
        </div>
      );
    }

    if (sport === "volleyball" || sport === "badminton" || sport === "table_tennis") {
      return null;
    }

    if (sport === "throwball") {
      return (
        <fieldset disabled={busy || isMatchDecided} className="space-y-3 disabled:opacity-60">
          <div className="grid grid-cols-2 gap-3">
            <button
              disabled={busy || isMatchDecided}
              onClick={() => sendEvent("POINT", { side: "A" })}
              className="py-5 rounded bg-[#B91C1C] hover:bg-[#DC2626] font-editorial text-2xl"
            >
              +1 {activeMatch.teamA.shortCode}
            </button>
            <button
              disabled={busy || isMatchDecided}
              onClick={() => sendEvent("POINT", { side: "B" })}
              className="py-5 rounded bg-[#D97706] hover:bg-[#F59E0B] text-[#08080A] font-editorial text-2xl"
            >
              +1 {activeMatch.teamB.shortCode}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button
              disabled={busy || isMatchDecided}
              onClick={() => sendEvent("TIMEOUT", { side: "A" })}
              className="py-2 rounded bg-[#161618] border border-white/15 text-xs"
            >
              Timeout {activeMatch.teamA.shortCode}
            </button>
            <button
              disabled={busy || isMatchDecided}
              onClick={() => sendEvent("TIMEOUT", { side: "B" })}
              className="py-2 rounded bg-[#161618] border border-white/15 text-xs"
            >
              Timeout {activeMatch.teamB.shortCode}
            </button>
          </div>
        </fieldset>
      );
    }

    if (sport === "football") {
      const fbDetail = (activeMatch.derived.detail ?? {}) as {
        period?: string;
        addedTimeMinutes?: number;
        onFieldA?: number[];
        onFieldB?: number[];
        redCardedIds?: number[];
        subsUsedA?: number;
        subsUsedB?: number;
        penA?: number;
        penB?: number;
        shootoutA?: Array<{ round: number; scored: boolean; kickerId?: number }>;
        shootoutB?: Array<{ round: number; scored: boolean; kickerId?: number }>;
      };
      const fbPeriod = fbDetail.period ?? "1H";
      const elapsedMs = computeElapsedClockMs(activeMatch.derived.clock, Date.now() + clockOffsetMs);
      const currentMinute = Math.max(1, Math.floor(elapsedMs / 60000) + 1);

      const lineupA = getScopedRoster(activeMatch.teamA.roster, activeMatch.match.lineupAJson);
      const lineupB = getScopedRoster(activeMatch.teamB.roster, activeMatch.match.lineupBJson);
      const redSet = new Set(fbDetail.redCardedIds ?? []);

      const activeSetA = new Set(
        fbDetail.onFieldA && fbDetail.onFieldA.length > 0
          ? fbDetail.onFieldA
          : lineupA.map((p) => p.playerProfileId)
      );
      const activeSetB = new Set(
        fbDetail.onFieldB && fbDetail.onFieldB.length > 0
          ? fbDetail.onFieldB
          : lineupB.map((p) => p.playerProfileId)
      );

      const onFieldA = activeMatch.teamA.roster.filter(
        (p) => activeSetA.has(p.playerProfileId) && !redSet.has(p.playerProfileId)
      );
      const benchA = activeMatch.teamA.roster.filter(
        (p) => !activeSetA.has(p.playerProfileId) && !redSet.has(p.playerProfileId)
      );
      const onFieldB = activeMatch.teamB.roster.filter(
        (p) => activeSetB.has(p.playerProfileId) && !redSet.has(p.playerProfileId)
      );
      const benchB = activeMatch.teamB.roster.filter(
        (p) => !activeSetB.has(p.playerProfileId) && !redSet.has(p.playerProfileId)
      );

      const subOnFieldList = fbSubSide === "A" ? onFieldA : onFieldB;
      const subBenchList = fbSubSide === "A" ? benchA : benchB;
      const subsUsedA = fbDetail.subsUsedA ?? 0;
      const subsUsedB = fbDetail.subsUsedB ?? 0;

      const shootoutA = fbDetail.shootoutA ?? [];
      const shootoutB = fbDetail.shootoutB ?? [];
      const maxRounds = Math.max(
        5,
        shootoutA.length,
        shootoutB.length,
        shootoutA.length === shootoutB.length &&
          shootoutA.length >= 5 &&
          (fbDetail.penA ?? 0) === (fbDetail.penB ?? 0)
          ? shootoutA.length + 1
          : 5
      );

      const periodButtons: Array<{ code: string; label: string }> = [
        { code: "1H", label: "1st Half" },
        { code: "HT", label: "Half-Time" },
        { code: "2H", label: "2nd Half" },
        { code: "ET1", label: "ET 1st" },
        { code: "ET2", label: "ET 2nd" },
        { code: "PEN", label: "Penalties" },
        { code: "FT", label: "Full-Time" },
      ];

      return (
        <fieldset disabled={busy || isMatchDecided} className="space-y-4 text-xs disabled:opacity-60">
          {/* ZONE 1: Match Clock & Phase Controls */}
          <div className="p-3 rounded bg-[#0D0D0F] border border-white/10 space-y-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#D97706] font-bold">
              Zone 1 · Phase, Clock &amp; Added Time
            </div>
            <div className="flex flex-wrap gap-1">
              {periodButtons.map((pb) => (
                <button
                  key={pb.code}
                  type="button"
                  disabled={busy}
                  onClick={() => sendEvent("PERIOD", { period: pb.code })}
                  className={`px-2 py-1 rounded text-[11px] font-semibold border ${
                    fbPeriod === pb.code
                      ? "bg-[#B91C1C] border-[#B91C1C] text-[#F5F2EB]"
                      : "bg-[#161618] border-white/15 text-[#D6CFC2]"
                  }`}
                >
                  {pb.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendClockAction("ADJUST", -60000)}
                  className="px-2 py-1 rounded bg-[#161618] border border-white/15 font-mono hover:border-[#D97706]"
                >
                  -1 Min
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendClockAction("ADJUST", 60000)}
                  className="px-2 py-1 rounded bg-[#161618] border border-white/15 font-mono hover:border-[#D97706]"
                >
                  +1 Min
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] text-[#8B8680] mr-1">Added:</span>
                {[1, 2, 3, 5].map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={busy}
                    onClick={() => sendEvent("ADDED_TIME", { minutes: m })}
                    className="px-2 py-1 rounded bg-[#161618] border border-[#D97706]/40 text-[#F59E0B] font-mono hover:bg-[#D97706]/20"
                  >
                    +{m}
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={fbCustomAddedMins}
                  onChange={(e) => setFbCustomAddedMins(Number(e.target.value))}
                  className="w-12 bg-[#161618] border border-white/15 rounded px-1.5 py-1 font-mono text-center"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => sendEvent("ADDED_TIME", { minutes: Math.max(1, fbCustomAddedMins) })}
                  className="px-2 py-1 rounded bg-[#D97706] text-[#08080A] font-bold"
                >
                  Set
                </button>
              </div>
            </div>
          </div>

          {/* ZONE 2: Team A & Team B Scoring & Discipline Actions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Team A Panel */}
            <div className="p-3 rounded bg-[#0D0D0F] border border-[#B91C1C]/40 space-y-2.5">
              <div className="font-editorial text-lg text-[#F5F2EB]">
                {activeMatch.teamA.shortCode} Actions
              </div>
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={fbGoalScorerA}
                    onChange={(e) => setFbGoalScorerA(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value={0}>Goal Scorer</option>
                    {onFieldA.map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={fbGoalAssistA}
                    onChange={(e) => setFbGoalAssistA(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value={0}>Assist</option>
                    {onFieldA.map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-1.5">
                  <select
                    value={fbGoalTypeA}
                    onChange={(e) => setFbGoalTypeA(e.target.value as typeof fbGoalTypeA)}
                    className="flex-1 bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value="OPEN_PLAY">Open Play</option>
                    <option value="PENALTY">Penalty</option>
                    <option value="FREE_KICK">Free Kick</option>
                    <option value="OWN_GOAL">Own Goal (+1 {activeMatch.teamB.shortCode})</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendEvent("GOAL", {
                        side: "A",
                        goalType: fbGoalTypeA,
                        minute: currentMinute,
                        ...(fbGoalScorerA ? { scorerId: fbGoalScorerA } : {}),
                        ...(fbGoalAssistA ? { assistId: fbGoalAssistA } : {}),
                      })
                    }
                    className="px-3 py-1.5 rounded bg-[#B91C1C] hover:bg-[#DC2626] font-bold uppercase text-[#F5F2EB]"
                  >
                    + Goal
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-white/10 space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={fbCardPlayerA}
                    onChange={(e) => setFbCardPlayerA(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value={0}>Carded Player</option>
                    {onFieldA.map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={fbCardReasonA}
                    onChange={(e) => setFbCardReasonA(e.target.value as typeof fbCardReasonA)}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value="FOUL">Foul</option>
                    <option value="DISSENT">Dissent</option>
                    <option value="TIME_WASTING">Time Wasting</option>
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendEvent("CARD", {
                        side: "A",
                        card: "YELLOW",
                        reason: fbCardReasonA,
                        minute: currentMinute,
                        ...(fbCardPlayerA ? { playerId: fbCardPlayerA } : {}),
                      })
                    }
                    className="py-1.5 rounded bg-[#D97706]/25 border border-[#D97706] text-[#F59E0B] font-bold"
                  >
                    Yellow
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendEvent("CARD", {
                        side: "A",
                        card: "RED",
                        reason: "DIRECT_RED",
                        minute: currentMinute,
                        ...(fbCardPlayerA ? { playerId: fbCardPlayerA } : {}),
                      })
                    }
                    className="py-1.5 rounded bg-[#DC2626]/25 border border-[#DC2626] text-[#FCA5A5] font-bold"
                  >
                    Direct Red
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendEvent("CARD", {
                        side: "A",
                        card: "RED",
                        reason: "SECOND_YELLOW",
                        secondYellow: true,
                        minute: currentMinute,
                        ...(fbCardPlayerA ? { playerId: fbCardPlayerA } : {}),
                      })
                    }
                    className="py-1.5 rounded bg-[#DC2626]/25 border border-[#DC2626] text-[#FCA5A5] font-bold"
                  >
                    2nd Yellow
                  </button>
                </div>
              </div>
            </div>

            {/* Team B Panel */}
            <div className="p-3 rounded bg-[#0D0D0F] border border-[#D97706]/40 space-y-2.5">
              <div className="font-editorial text-lg text-[#F5F2EB]">
                {activeMatch.teamB.shortCode} Actions
              </div>
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={fbGoalScorerB}
                    onChange={(e) => setFbGoalScorerB(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value={0}>Goal Scorer</option>
                    {onFieldB.map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={fbGoalAssistB}
                    onChange={(e) => setFbGoalAssistB(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value={0}>Assist</option>
                    {onFieldB.map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-1.5">
                  <select
                    value={fbGoalTypeB}
                    onChange={(e) => setFbGoalTypeB(e.target.value as typeof fbGoalTypeB)}
                    className="flex-1 bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value="OPEN_PLAY">Open Play</option>
                    <option value="PENALTY">Penalty</option>
                    <option value="FREE_KICK">Free Kick</option>
                    <option value="OWN_GOAL">Own Goal (+1 {activeMatch.teamA.shortCode})</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendEvent("GOAL", {
                        side: "B",
                        goalType: fbGoalTypeB,
                        minute: currentMinute,
                        ...(fbGoalScorerB ? { scorerId: fbGoalScorerB } : {}),
                        ...(fbGoalAssistB ? { assistId: fbGoalAssistB } : {}),
                      })
                    }
                    className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold uppercase"
                  >
                    + Goal
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-white/10 space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={fbCardPlayerB}
                    onChange={(e) => setFbCardPlayerB(Number(e.target.value))}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value={0}>Carded Player</option>
                    {onFieldB.map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={fbCardReasonB}
                    onChange={(e) => setFbCardReasonB(e.target.value as typeof fbCardReasonB)}
                    className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
                  >
                    <option value="FOUL">Foul</option>
                    <option value="DISSENT">Dissent</option>
                    <option value="TIME_WASTING">Time Wasting</option>
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendEvent("CARD", {
                        side: "B",
                        card: "YELLOW",
                        reason: fbCardReasonB,
                        minute: currentMinute,
                        ...(fbCardPlayerB ? { playerId: fbCardPlayerB } : {}),
                      })
                    }
                    className="py-1.5 rounded bg-[#D97706]/25 border border-[#D97706] text-[#F59E0B] font-bold"
                  >
                    Yellow
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendEvent("CARD", {
                        side: "B",
                        card: "RED",
                        reason: "DIRECT_RED",
                        minute: currentMinute,
                        ...(fbCardPlayerB ? { playerId: fbCardPlayerB } : {}),
                      })
                    }
                    className="py-1.5 rounded bg-[#DC2626]/25 border border-[#DC2626] text-[#FCA5A5] font-bold"
                  >
                    Direct Red
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      sendEvent("CARD", {
                        side: "B",
                        card: "RED",
                        reason: "SECOND_YELLOW",
                        secondYellow: true,
                        minute: currentMinute,
                        ...(fbCardPlayerB ? { playerId: fbCardPlayerB } : {}),
                      })
                    }
                    className="py-1.5 rounded bg-[#DC2626]/25 border border-[#DC2626] text-[#FCA5A5] font-bold"
                  >
                    2nd Yellow
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* ZONE 3: Squad Substitutions & Remaining Slots */}
          <div className="p-3 rounded bg-[#0D0D0F] border border-white/10 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-wider text-[#D97706] font-bold">
                Zone 3 · Substitutions
              </span>
              <span className="font-mono text-[10px] text-[#8B8680] tabular-nums">
                {activeMatch.teamA.shortCode}: {Math.max(0, 5 - subsUsedA)}/5 left ·{" "}
                {activeMatch.teamB.shortCode}: {Math.max(0, 5 - subsUsedB)}/5 left
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select
                value={fbSubSide}
                onChange={(e) => {
                  setFbSubSide(e.target.value as "A" | "B");
                  setFbSubOutId(0);
                  setFbSubInId(0);
                }}
                className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
              >
                <option value="A">{activeMatch.teamA.shortCode}</option>
                <option value="B">{activeMatch.teamB.shortCode}</option>
              </select>
              <select
                value={fbSubOutId}
                onChange={(e) => setFbSubOutId(Number(e.target.value))}
                className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
              >
                <option value={0}>Player Out</option>
                {subOnFieldList.map((p) => (
                  <option key={p.playerProfileId} value={p.playerProfileId}>
                    {p.displayName}
                  </option>
                ))}
              </select>
              <select
                value={fbSubInId}
                onChange={(e) => setFbSubInId(Number(e.target.value))}
                className="bg-[#161618] border border-white/15 rounded px-2 py-1.5"
              >
                <option value={0}>Player In</option>
                {subBenchList.map((p) => (
                  <option key={p.playerProfileId} value={p.playerProfileId}>
                    {p.displayName}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || !fbSubOutId || !fbSubInId}
                onClick={() => {
                  sendEvent("SUB", {
                    side: fbSubSide,
                    outId: fbSubOutId,
                    inId: fbSubInId,
                    minute: currentMinute,
                  });
                  setFbSubOutId(0);
                  setFbSubInId(0);
                }}
                className="py-1.5 px-3 rounded bg-[#10B981] text-[#08080A] font-bold uppercase disabled:opacity-40"
              >
                Log Sub
              </button>
            </div>
          </div>

          {/* ZONE 4: Conditional Penalty Shootout Mode (Only when phase is PEN) */}
          {fbPeriod === "PEN" && (
            <div className="p-3 rounded bg-[#1A1212] border border-[#DC2626]/60 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-[#F59E0B] font-bold">
                  Zone 4 · Penalty Shootout ({fbDetail.penA ?? 0} - {fbDetail.penB ?? 0})
                  {maxRounds > 5 ? " · Sudden Death" : ""}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  {
                    side: "A" as const,
                    team: activeMatch.teamA,
                    kicks: shootoutA,
                    kickerId: fbPenKickerA,
                    setKickerId: setFbPenKickerA,
                  },
                  {
                    side: "B" as const,
                    team: activeMatch.teamB,
                    kicks: shootoutB,
                    kickerId: fbPenKickerB,
                    setKickerId: setFbPenKickerB,
                  },
                ].map(({ side, team, kicks, kickerId, setKickerId }) => (
                  <div key={side} className="p-2.5 rounded bg-[#0D0D0F] border border-white/10 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#F5F2EB]">{team.shortCode}</span>
                      <div className="flex gap-1">
                        {Array.from({ length: maxRounds }, (_, idx) => {
                          const k = kicks[idx];
                          return (
                            <span
                              key={idx}
                              className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold border ${
                                k
                                  ? k.scored
                                    ? "bg-[#10B981]/20 border-[#10B981] text-[#10B981]"
                                    : "bg-[#DC2626]/20 border-[#DC2626] text-[#FCA5A5]"
                                  : "border-white/15 text-[#8B8680]"
                              }`}
                            >
                              {k ? (k.scored ? "✓" : "✕") : idx + 1}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <select
                        value={kickerId}
                        onChange={(e) => setKickerId(Number(e.target.value))}
                        className="flex-1 bg-[#161618] border border-white/15 rounded px-2 py-1"
                      >
                        <option value={0}>Quick / Anonymous Kicker</option>
                        {team.roster.map((p) => (
                          <option key={p.playerProfileId} value={p.playerProfileId}>
                            {p.displayName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          sendEvent("PENALTY_SHOOTOUT", {
                            side,
                            scored: true,
                            round: kicks.length + 1,
                            ...(kickerId ? { kickerId } : {}),
                          })
                        }
                        className="px-2.5 py-1 rounded bg-[#10B981] text-[#08080A] font-bold"
                      >
                        ✓
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          sendEvent("PENALTY_SHOOTOUT", {
                            side,
                            scored: false,
                            round: kicks.length + 1,
                            ...(kickerId ? { kickerId } : {}),
                          })
                        }
                        className="px-2.5 py-1 rounded bg-[#DC2626] text-white font-bold"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </fieldset>
      );
    }

    if (sport === "kabaddi") {
      return null;
    }

    if (sport === "kho_kho") {
      return null;
    }

    if (sport === "carrom") {
      const carromDetail = (activeMatch.derived.detail ?? {}) as {
        pointsA?: number;
        pointsB?: number;
        boards?: Array<{ boardNumber: number; winner: "A" | "B"; points: number }>;
        sideAIds?: number[];
        sideBIds?: number[];
      };
      const winnerPts =
        carromWinnerSide === "A"
          ? carromDetail.pointsA ?? activeMatch.derived.teamANumeric
          : carromDetail.pointsB ?? activeMatch.derived.teamBNumeric;
      const queenBlockedAt22 = winnerPts >= 22;
      const effectiveQueenPts = !queenBlockedAt22 && carromQueenCovered ? 3 : 0;
      const boardTotalPts = carromCoinsLeft + effectiveQueenPts;
      const winnerShort =
        carromWinnerSide === "A" ? activeMatch.teamA.shortCode : activeMatch.teamB.shortCode;
      const activeAIds = carromSideAIds.length > 0 ? carromSideAIds : carromDetail.sideAIds ?? [];
      const activeBIds = carromSideBIds.length > 0 ? carromSideBIds : carromDetail.sideBIds ?? [];

      const togglePlayerId = (side: "A" | "B", pid: number) => {
        if (side === "A") {
          setCarromSideAIds((prev) =>
            prev.includes(pid) ? prev.filter((x) => x !== pid) : prev.length < 2 ? [...prev, pid] : [prev[1], pid]
          );
        } else {
          setCarromSideBIds((prev) =>
            prev.includes(pid) ? prev.filter((x) => x !== pid) : prev.length < 2 ? [...prev, pid] : [prev[1], pid]
          );
        }
      };

      return (
        <fieldset disabled={busy || isMatchDecided} className="space-y-3 text-xs disabled:opacity-60">
          {/* Optional Active Players (1v1 / 2v2) */}
          <div className="p-2.5 rounded bg-[#0D0D0F] border border-white/10 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#D6CFC2]">
                Active Players (1v1 / 2v2)
                {(activeAIds.length > 0 || activeBIds.length > 0) && (
                  <span className="ml-2 text-[#D97706] font-mono">
                    {activeAIds.length}v{activeBIds.length} set
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => setCarromShowPlayers((v) => !v)}
                className="px-2 py-1 rounded bg-[#161618] border border-white/15 text-[10px] font-semibold"
              >
                {carromShowPlayers ? "Hide Players" : "Select Players"}
              </button>
            </div>
            {carromShowPlayers && (
              <div className="space-y-2 pt-1 border-t border-white/10">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#8B8680] mb-1">
                      {activeMatch.teamA.shortCode} (max 2)
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {activeMatch.teamA.roster.map((p) => {
                        const sel = activeAIds.includes(p.playerProfileId);
                        return (
                          <button
                            key={p.playerProfileId}
                            type="button"
                            onClick={() => togglePlayerId("A", p.playerProfileId)}
                            className={`px-2 py-1 rounded border text-[11px] ${
                              sel
                                ? "bg-[#B91C1C]/25 border-[#B91C1C] text-[#F5F2EB] font-semibold"
                                : "bg-[#161618] border-white/10 text-[#8B8680]"
                            }`}
                          >
                            {p.displayName}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#8B8680] mb-1">
                      {activeMatch.teamB.shortCode} (max 2)
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {activeMatch.teamB.roster.map((p) => {
                        const sel = activeBIds.includes(p.playerProfileId);
                        return (
                          <button
                            key={p.playerProfileId}
                            type="button"
                            onClick={() => togglePlayerId("B", p.playerProfileId)}
                            className={`px-2 py-1 rounded border text-[11px] ${
                              sel
                                ? "bg-[#D97706]/25 border-[#D97706] text-[#F5F2EB] font-semibold"
                                : "bg-[#161618] border-white/10 text-[#8B8680]"
                            }`}
                          >
                            {p.displayName}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    sendEvent("SET_PLAYERS", { sideAIds: activeAIds, sideBIds: activeBIds })
                  }
                  className="px-3 py-1.5 rounded bg-[#161618] border border-[#D97706]/50 text-[#F59E0B] font-semibold text-[11px]"
                >
                  Save Active Players
                </button>
              </div>
            )}
          </div>

          {/* 3-Step Board Result Calculator */}
          <div className="p-3 rounded bg-[#0D0D0F] border border-white/10 space-y-3">
            {/* Step 1: Board Winner */}
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#8B8680] mb-1.5">
                Step 1 · Board Winner
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCarromWinnerSide("A")}
                  className={`py-2.5 rounded border font-bold transition ${
                    carromWinnerSide === "A"
                      ? "bg-[#B91C1C] border-[#DC2626] text-[#F5F2EB]"
                      : "bg-[#161618] border-white/15 text-[#D6CFC2]"
                  }`}
                >
                  {activeMatch.teamA.shortCode} Won Board
                </button>
                <button
                  type="button"
                  onClick={() => setCarromWinnerSide("B")}
                  className={`py-2.5 rounded border font-bold transition ${
                    carromWinnerSide === "B"
                      ? "bg-[#D97706] border-[#F59E0B] text-[#08080A]"
                      : "bg-[#161618] border-white/15 text-[#D6CFC2]"
                  }`}
                >
                  {activeMatch.teamB.shortCode} Won Board
                </button>
              </div>
            </div>

            {/* Step 2: Opponent Coins Left (1-9) */}
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#8B8680] mb-1.5">
                Step 2 · Opponent Coins Left (1–9)
              </div>
              <div className="grid grid-cols-9 gap-1">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setCarromCoinsLeft(n)}
                    className={`py-2 rounded border font-mono font-bold transition ${
                      carromCoinsLeft === n
                        ? "bg-[#F5F2EB] text-[#08080A] border-[#F5F2EB]"
                        : "bg-[#161618] border-white/15 text-[#D6CFC2] hover:border-white/40"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {/* Step 3: Queen Covered (+3) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label
                className={`flex items-center gap-2 px-3 py-2 rounded border ${
                  queenBlockedAt22
                    ? "bg-[#161618]/50 border-white/10 opacity-60 cursor-not-allowed"
                    : carromQueenCovered
                    ? "bg-[#D97706]/20 border-[#D97706] text-[#F59E0B] cursor-pointer"
                    : "bg-[#161618] border-white/15 text-[#D6CFC2] cursor-pointer"
                }`}
              >
                <input
                  type="checkbox"
                  disabled={queenBlockedAt22}
                  checked={!queenBlockedAt22 && carromQueenCovered}
                  onChange={(e) => setCarromQueenCovered(e.target.checked)}
                  className="w-4 h-4 accent-[#D97706]"
                />
                <span className="font-semibold">+3 Queen Covered</span>
              </label>
              {queenBlockedAt22 && (
                <span className="text-[11px] text-[#F59E0B] font-semibold">
                  Queen +3 inactive at 22+ pts
                </span>
              )}
            </div>

            {/* Confirm Board Award */}
            <button
              type="button"
              onClick={async () => {
                await sendEvent("BOARD_RESULT", {
                  side: carromWinnerSide,
                  points: carromCoinsLeft,
                  queenCovered: !queenBlockedAt22 && carromQueenCovered,
                });
                setCarromQueenCovered(false);
              }}
              className="w-full py-3 rounded bg-[#10B981] hover:bg-[#059669] text-[#08080A] font-bold uppercase tracking-wider"
            >
              Award Board to {winnerShort} (+{boardTotalPts} pts)
            </button>
          </div>

          {/* Due / Foul Coin */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => sendEvent("FOUL", { side: "A", foulType: "DUE_COIN", deductPoint: false })}
              className="py-2 rounded bg-[#161618] border border-white/15 hover:border-[#DC2626]/60"
            >
              Due / Foul Coin ({activeMatch.teamA.shortCode})
            </button>
            <button
              type="button"
              onClick={() => sendEvent("FOUL", { side: "B", foulType: "DUE_COIN", deductPoint: false })}
              className="py-2 rounded bg-[#161618] border border-white/15 hover:border-[#DC2626]/60"
            >
              Due / Foul Coin ({activeMatch.teamB.shortCode})
            </button>
          </div>
        </fieldset>
      );
    }

    // Chess is rendered via ChessScorerPanel
    return null;
  };

  return (
    <div
      className={`max-w-[1440px] mx-auto px-3 sm:px-5 py-6 space-y-4 ${
        highContrast ? "bg-black text-white contrast-125" : ""
      }`}
    >
      {/* Match Selector Top Bar */}
      <div className="rdr-panel rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1 w-full sm:w-auto">
          <Radio className="w-4 h-4 text-[#DC2626] shrink-0" />
          <select
            value={requestedId || ""}
            onChange={(e) => setSearchParams({ matchId: e.target.value })}
            className="w-full min-w-0 max-w-full bg-[#0D0D0F] border border-white/15 rounded px-3 py-1.5 text-xs font-semibold"
          >
            {allMatches.map((m) => (
              <option key={m.id} value={m.id}>
                [{m.status}] {m.sport?.name}: {m.teamA?.shortCode} vs {m.teamB?.shortCode} ({m.roundLabel})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setHighContrast((v) => !v)}
            className={`px-2.5 py-1 rounded border font-semibold flex items-center gap-1 ${
              highContrast
                ? "bg-white text-black border-white"
                : "bg-[#161618] border-white/15 text-[#D6CFC2] hover:border-[#D97706]"
            }`}
          >
            <Sun className="w-3.5 h-3.5" /> High-Contrast
          </button>
          {canActuallyScore && offlineCount > 0 && (
            <button onClick={flushOfflineQueue} className="px-2.5 py-1 rounded bg-[#D97706] text-[#08080A] font-bold">
              Sync {offlineCount} Offline Events
            </button>
          )}
          {activeMatch && !canActuallyScore && (
            <span className="px-3 py-1 rounded bg-[#161618] border border-[#D97706]/40 text-[#D97706] font-semibold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              {!user
                ? "Read-Only: Sign in as the assigned Match Scorer or Sports Secretary to score."
                : `Read-Only: Assigned to ${activeMatch.scorerUser?.name ?? "Sports Secretary"} only.`}
            </span>
          )}
        </div>
      </div>

      {!activeMatch ? (
        <div className="rdr-panel rounded-lg p-8 text-center space-y-3">
          <p className="text-sm text-[#8B8680]">
            {!user
              ? "Sign in as an assigned Match Scorer or Sports Secretary to score live matches."
              : "Select a match to open the multi-sport scoring console."}
          </p>
          <Link
            to="/matches"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#B91C1C] hover:bg-[#DC2626] text-xs font-bold uppercase text-[#F5F2EB]"
          >
            Open Match Center &rarr;
          </Link>
        </div>
      ) : !canActuallyScore ? (
        <div className="rdr-panel rdr-border-crimson rounded-lg p-8 text-center space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded bg-[#161618] border border-[#D97706]/40 text-[#D97706] text-xs font-bold uppercase">
            <Lock className="w-3.5 h-3.5" /> Read-Only Access
          </div>
          <h2 className="font-editorial text-2xl text-[#F5F2EB]">
            {activeMatch.teamA.name} vs {activeMatch.teamB.name}
          </h2>
          <p className="text-xs text-[#8B8680] max-w-md mx-auto">
            {!user
              ? "Sign in as the assigned Match Scorer or Sports Secretary to access live scoring controls."
              : `Live scoring controls are restricted to ${activeMatch.scorerUser?.name ?? "the assigned Match Scorer or Sports Secretary"}.`}
          </p>
          <Link
            to={`/matches/${activeMatch.match.id}`}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#B91C1C] hover:bg-[#DC2626] text-xs font-bold uppercase text-[#F5F2EB]"
          >
            Open Match Center &rarr;
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* LEFT COLUMN (Desktop): Rosters & Match Context */}
          <aside className="hidden lg:block lg:col-span-3 rdr-panel rounded-lg p-4 space-y-4">
            <h2 className="font-editorial text-xl text-[#D97706] border-b border-white/10 pb-2">
              Lineups &amp; Context
            </h2>
            <div className="text-xs text-[#8B8680]">
              Scorer: <span className="text-[#F5F2EB]">{activeMatch.scorerUser?.name ?? "Unassigned"}</span>
            </div>
            {[
              { team: activeMatch.teamA, side: "A" as const },
              { team: activeMatch.teamB, side: "B" as const },
            ].map(({ team: t, side }) => (
              <div key={t.id} className="space-y-1.5">
                <div className="font-editorial text-sm text-[#F5F2EB] flex items-center justify-between">
                  <span>{t.name}</span>
                  {isCricket && (
                    <span className="text-[10px] font-mono uppercase text-[#D97706]">
                      {cricBattingSide === side ? "Batting" : "Bowling"}
                    </span>
                  )}
                </div>
                {t.roster.map((p) => {
                  const batSt = isCricket && cricBattingSide === side ? cricBatterMap[p.playerProfileId] : null;
                  const bowlSt = isCricket && cricBowlingSide === side ? cricBowlerMap[p.playerProfileId] : null;
                  return (
                    <Link
                      key={p.playerProfileId}
                      to={`/players/${p.playerProfileId}`}
                      className="flex items-center justify-between gap-2 text-xs text-[#D6CFC2] hover:text-[#D97706] py-0.5"
                    >
                      <span className="truncate">&bull; {p.displayName}</span>
                      {isCricket && cricBattingSide === side && (
                        <span className="text-[10px] font-mono shrink-0">
                          {p.playerProfileId === batterId ? (
                            <span className="px-1.5 py-0.5 rounded bg-[#D97706]/25 text-[#F59E0B]">Batting*</span>
                          ) : p.playerProfileId === nonStrikerId ? (
                            <span className="px-1.5 py-0.5 rounded bg-white/10 text-[#F5F2EB]">Not Out</span>
                          ) : batSt?.out ? (
                            <span className="text-[#FCA5A5]">Out · {batSt.runs}({batSt.balls})</span>
                          ) : (
                            <span className="text-[#8B8680]">Yet to Bat</span>
                          )}
                        </span>
                      )}
                      {isCricket && cricBowlingSide === side && bowlSt && (
                        <span className="text-[10px] font-mono shrink-0 text-[#10B981]">
                          {p.playerProfileId === bowlerId ? "Bowling · " : ""}
                          {Math.floor(bowlSt.balls / 6)}.{bowlSt.balls % 6}-{bowlSt.maidens}-{bowlSt.runs}-{bowlSt.wickets}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            ))}
            {isCricket && cricDetail?.extras && (
              <div className="pt-2 border-t border-white/10 text-[11px] font-mono text-[#8B8680] flex flex-wrap gap-2">
                <span className="text-[#D97706] font-bold">EXTRAS:</span>
                <span>WD {cricDetail.extras.wd}</span>
                <span>NB {cricDetail.extras.nb}</span>
                <span>B {cricDetail.extras.b}</span>
                <span>LB {cricDetail.extras.lb}</span>
              </div>
            )}
          </aside>

          {/* CENTER COLUMN: Live Scoreboard + Persistent Clocks + Sport Scoring Pad */}
          <section className="lg:col-span-5 rdr-panel rdr-border-crimson rounded-lg p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-editorial text-base text-[#D97706]">
                {activeMatch.sport.name} &bull; {activeMatch.match.roundLabel}
              </span>
              {isCricket ? (
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                  {cricDetail?.isSuperOver && (
                    <span className="px-2 py-0.5 rounded bg-[#B91C1C] text-[#F5F2EB] font-bold uppercase">
                      SUPER OVER {cricDetail.superOverIndex}
                    </span>
                  )}
                  {cricDetail?.freeHit && (
                    <span className="px-2 py-0.5 rounded bg-[#10B981] text-[#08080A] font-bold uppercase animate-pulse">
                      FREE HIT
                    </span>
                  )}
                  {cricDetail?.target ? (
                    <span className="text-[#F59E0B] font-bold">
                      Target {cricDetail.target} · Need {cricDetail.runsNeeded ?? 0} in {cricDetail.ballsRemaining ?? 0}b · RRR {cricDetail.rrr ?? "0.00"}
                    </span>
                  ) : (
                    <span className="text-[#D6CFC2]">
                      CRR: <strong className="text-[#F5F2EB]">{cricDetail?.crr ?? "0.00"}</strong>
                    </span>
                  )}
                </div>
              ) : isClockSport ? (
                <span className="font-mono tabular-score flex items-center gap-1.5 text-sm font-bold text-[#F5F2EB]">
                  <Clock className={`w-3.5 h-3.5 ${activeMatch.derived.clock.running ? "text-[#10B981]" : "text-[#D97706]"}`} />
                  {clockDisplay}
                </span>
              ) : (
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#8B8680]">
                  {activeMatch.derived.periodLabel}
                </span>
              )}
            </div>

            {activeMatch.sport.slug === "volleyball" ? (
              <VolleyballScorerPanel
                teamA={activeMatch.teamA}
                teamB={activeMatch.teamB}
                lineupAJson={activeMatch.match.lineupAJson}
                lineupBJson={activeMatch.match.lineupBJson}
                detail={activeMatch.derived.detail as unknown as VolleyballDetail}
                events={activeMatch.events}
                canActuallyScore={canActuallyScore}
                isLive={activeMatch.match.status === "LIVE"}
                isMatchDecided={isMatchDecided}
                busy={busy}
                highContrast={highContrast}
                onSendEvent={sendEvent}
                onPatchEvent={patchEvent}
                onUndo={handleUndo}
              />
            ) : activeMatch.sport.slug === "badminton" ? (
              <BadmintonScorerPanel
                teamA={activeMatch.teamA}
                teamB={activeMatch.teamB}
                detail={activeMatch.derived.detail as unknown as BadmintonDetail}
                events={activeMatch.events}
                canActuallyScore={canActuallyScore}
                isLive={activeMatch.match.status === "LIVE"}
                isMatchDecided={isMatchDecided}
                busy={busy}
                highContrast={highContrast}
                onSendEvent={sendEvent}
                onUndo={handleUndo}
              />
            ) : activeMatch.sport.slug === "table_tennis" ? (
              <TableTennisScorerPanel
                teamA={activeMatch.teamA}
                teamB={activeMatch.teamB}
                detail={activeMatch.derived.detail as unknown as TTDetail}
                events={activeMatch.events}
                canActuallyScore={canActuallyScore}
                isLive={activeMatch.match.status === "LIVE"}
                isMatchDecided={isMatchDecided}
                busy={busy}
                highContrast={highContrast}
                onSendEvent={sendEvent}
                onPatchEvent={patchEvent}
                onUndo={handleUndo}
              />
            ) : activeMatch.sport.slug === "chess" ? (
              <ChessScorerPanel
                teamA={activeMatch.teamA}
                teamB={activeMatch.teamB}
                roundLabel={activeMatch.match.roundLabel}
                detail={activeMatch.derived.detail as unknown as ChessFixtureDetail}
                canActuallyScore={canActuallyScore}
                isLive={activeMatch.match.status === "LIVE"}
                isMatchDecided={isMatchDecided}
                busy={busy}
                highContrast={highContrast}
                onSendEvent={sendEvent}
              />
            ) : activeMatch.sport.slug === "kabaddi" ? (
              <KabaddiScorerPanel
                teamA={activeMatch.teamA}
                teamB={activeMatch.teamB}
                scoreA={activeMatch.derived.teamANumeric}
                scoreB={activeMatch.derived.teamBNumeric}
                clock={activeMatch.derived.clock}
                detail={activeMatch.derived.detail as unknown as KabaddiDetail}
                events={activeMatch.events}
                clockOffsetMs={clockOffsetMs}
                canActuallyScore={canActuallyScore}
                isLive={activeMatch.match.status === "LIVE"}
                isMatchDecided={isMatchDecided}
                busy={busy}
                highContrast={highContrast}
                onSendEvent={sendEvent}
                onUndo={handleUndo}
              />
            ) : activeMatch.sport.slug === "kho_kho" ? (
              <KhoKhoScorerPanel
                teamA={activeMatch.teamA}
                teamB={activeMatch.teamB}
                scoreA={activeMatch.derived.teamANumeric}
                scoreB={activeMatch.derived.teamBNumeric}
                detail={activeMatch.derived.detail as unknown as KhoKhoDetail}
                events={activeMatch.events}
                clockOffsetMs={clockOffsetMs}
                canActuallyScore={canActuallyScore}
                isLive={activeMatch.match.status === "LIVE"}
                isMatchDecided={isMatchDecided}
                busy={busy}
                highContrast={highContrast}
                onSendEvent={sendEvent}
                onUndo={handleUndo}
              />
            ) : (
              <div className="grid grid-cols-3 items-center text-center bg-[#0D0D0F] p-4 rounded border border-white/10">
                <div>
                  <div className="font-editorial text-3xl text-[#F5F2EB] flex items-center justify-center gap-1.5">
                    <span>{activeMatch.teamA.shortCode}</span>
                    {activeMatch.sport.slug === "carrom" && (() => {
                      const cDet = (activeMatch.derived.detail ?? {}) as { currentWhiteSide?: "A" | "B" };
                      const isWhite = (cDet.currentWhiteSide ?? "A") === "A";
                      return (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                            isWhite
                              ? "bg-[#F5F2EB] text-[#08080A] border-[#F5F2EB]"
                              : "bg-[#161618] text-[#D6CFC2] border-white/30"
                          }`}
                        >
                          {isWhite ? "W" : "B"}
                        </span>
                      );
                    })()}
                  </div>
                  <div className="font-mono tabular-score text-xl text-[#F59E0B] mt-1">
                    {activeMatch.derived.teamAScoreLabel}
                  </div>
                </div>
                <div className="text-xs text-[#8B8680] space-y-1">
                  <div className="font-bold text-[#F5F2EB] uppercase">{activeMatch.match.status}</div>
                  <div>{activeMatch.derived.periodLabel}</div>
                  {activeMatch.sport.slug === "carrom" &&
                    canActuallyScore &&
                    activeMatch.match.status === "LIVE" &&
                    (((activeMatch.derived.detail ?? {}) as { boards?: unknown[] }).boards?.length ?? 0) === 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const cDet = (activeMatch.derived.detail ?? {}) as { firstWhiteSide?: "A" | "B" };
                          const nextWhite = (cDet.firstWhiteSide ?? "A") === "A" ? "B" : "A";
                          sendEvent("SET_TOSS", { whiteSide: nextWhite });
                        }}
                        className="mt-1 px-2 py-0.5 rounded bg-[#161618] border border-white/20 text-[10px] font-semibold text-[#D6CFC2] hover:text-[#F5F2EB]"
                      >
                        Swap W/B
                      </button>
                    )}
                </div>
                <div>
                  <div className="font-editorial text-3xl text-[#F5F2EB] flex items-center justify-center gap-1.5">
                    <span>{activeMatch.teamB.shortCode}</span>
                    {activeMatch.sport.slug === "carrom" && (() => {
                      const cDet = (activeMatch.derived.detail ?? {}) as { currentWhiteSide?: "A" | "B" };
                      const isWhite = (cDet.currentWhiteSide ?? "A") === "B";
                      return (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                            isWhite
                              ? "bg-[#F5F2EB] text-[#08080A] border-[#F5F2EB]"
                              : "bg-[#161618] text-[#D6CFC2] border-white/30"
                          }`}
                        >
                          {isWhite ? "W" : "B"}
                        </span>
                      );
                    })()}
                  </div>
                  <div className="font-mono tabular-score text-xl text-[#F59E0B] mt-1">
                    {activeMatch.derived.teamBScoreLabel}
                  </div>
                </div>
              </div>
            )}

            {/* Single-Row Chronological Horizontally Scrollable Cricket Strip Grouped by Over */}
            {activeMatch.sport.slug === "cricket" &&
              Array.isArray(cricDetail?.oversGroups) &&
              cricDetail.oversGroups.length > 0 && (
                <div
                  ref={oversStripRef}
                  className="flex items-center gap-2 overflow-x-auto whitespace-nowrap pb-1"
                >
                  {cricDetail.oversGroups.map((ov, ovIdx, arr) => (
                    <div
                      key={`${ov.isSuperOver ? `so${ov.superOverIndex}` : "reg"}-${ov.overNumber}`}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded border shrink-0 ${
                        ovIdx === arr.length - 1
                          ? "bg-[#161618] border-[#D97706]/50"
                          : "bg-[#0D0D0F] border-white/10 opacity-75"
                      }`}
                    >
                      <span className="font-mono text-[10px] font-bold text-[#D97706] mr-0.5">
                        {ov.isSuperOver ? `SO${ov.superOverIndex} · ` : ""}OV {ov.overNumber}
                      </span>
                      {ov.balls.map((b, i) => (
                        <span
                          key={i}
                          className={`px-1.5 py-0.5 rounded font-mono tabular-score text-[11px] border ${
                            b === "W"
                              ? "bg-[#DC2626] border-[#DC2626] text-white font-bold"
                              : b === "4" || b === "6"
                              ? "bg-[#D97706]/30 border-[#D97706] text-[#F59E0B] font-bold"
                              : "bg-[#111113] border-white/15"
                          }`}
                        >
                          {b}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              )}

            {/* Cricket Innings / Tie / Super Over / Result Prompts */}
            {isCricket && canActuallyScore && activeMatch.match.status === "LIVE" && (
              <>
                {cricDetail?.innings1Complete && !cricDetail?.isSuperOver && (
                  <div className="p-3 rounded bg-[#1B1314] border border-[#D97706] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#F59E0B]">
                      1st Innings Complete! Ready for 2nd Innings.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextSide = cricBattingSide === "A" ? "B" : "A";
                        const nextBatList = getScopedRoster(
                          nextSide === "A" ? activeMatch.teamA.roster : activeMatch.teamB.roster,
                          nextSide === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson
                        );
                        const nextBowlList = getScopedRoster(
                          nextSide === "A" ? activeMatch.teamB.roster : activeMatch.teamA.roster,
                          nextSide === "A" ? activeMatch.match.lineupBJson : activeMatch.match.lineupAJson
                        );
                        setInn2Batter1(nextBatList[0]?.playerProfileId ?? 0);
                        setInn2Batter2(nextBatList[1]?.playerProfileId ?? 0);
                        setInn2Bowler(nextBowlList[0]?.playerProfileId ?? 0);
                        setShowInningsModal(true);
                      }}
                      className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold uppercase"
                    >
                      Start 2nd Innings
                    </button>
                  </div>
                )}

                {cricDetail?.superOverHalf1Complete && (
                  <div className="p-3 rounded bg-[#1B1314] border border-[#D97706] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#F59E0B]">
                      Super Over {cricDetail.superOverIndex} — 1st Half Complete!
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextSide = cricBattingSide === "A" ? "B" : "A";
                        const nextBatList = getScopedRoster(
                          nextSide === "A" ? activeMatch.teamA.roster : activeMatch.teamB.roster,
                          nextSide === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson
                        );
                        const nextBowlList = getScopedRoster(
                          nextSide === "A" ? activeMatch.teamB.roster : activeMatch.teamA.roster,
                          nextSide === "A" ? activeMatch.match.lineupBJson : activeMatch.match.lineupAJson
                        );
                        setSoBattingSide(nextSide);
                        setSoBatter1(nextBatList[0]?.playerProfileId ?? 0);
                        setSoBatter2(nextBatList[1]?.playerProfileId ?? 0);
                        setSoBowler(nextBowlList[0]?.playerProfileId ?? 0);
                        setShowSuperOverModal("SWITCH");
                      }}
                      className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold uppercase"
                    >
                      Start Super Over Chase
                    </button>
                  </div>
                )}

                {cricDetail?.matchTied && (
                  <div className="p-3 rounded bg-[#2A0B0B] border border-[#DC2626] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#F5F2EB]">
                      Match Tied! Start Super Over{(cricDetail.superOverIndex ?? 0) > 0 ? ` #${(cricDetail.superOverIndex ?? 0) + 1}` : ""} or confirm Tie.
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const firstSide = cricBattingSide;
                          const batList = getScopedRoster(
                            firstSide === "A" ? activeMatch.teamA.roster : activeMatch.teamB.roster,
                            firstSide === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson
                          );
                          const bowlList = getScopedRoster(
                            firstSide === "A" ? activeMatch.teamB.roster : activeMatch.teamA.roster,
                            firstSide === "A" ? activeMatch.match.lineupBJson : activeMatch.match.lineupAJson
                          );
                          setSoBattingSide(firstSide);
                          setSoBatter1(batList[0]?.playerProfileId ?? 0);
                          setSoBatter2(batList[1]?.playerProfileId ?? 0);
                          setSoBowler(bowlList[0]?.playerProfileId ?? 0);
                          setShowSuperOverModal("START");
                        }}
                        className="px-3 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold uppercase"
                      >
                        Start Super Over{(cricDetail.superOverIndex ?? 0) > 0 ? ` #${(cricDetail.superOverIndex ?? 0) + 1}` : ""}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTransition("COMPLETED")}
                        className="px-3 py-1.5 rounded bg-white/15 text-[#F5F2EB] font-bold uppercase"
                      >
                        Confirm Tie
                      </button>
                    </div>
                  </div>
                )}

                {activeMatch.derived.suggestedWinnerSide &&
                  activeMatch.derived.suggestedWinnerSide !== "DRAW" && (
                    <div className="p-3 rounded bg-[#09221A] border border-[#10B981] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[#10B981]">
                        {activeMatch.derived.suggestedWinnerSide === "A"
                          ? activeMatch.teamA.name
                          : activeMatch.teamB.name}{" "}
                        has won the match!
                      </span>
                      <button
                        type="button"
                        onClick={() => handleTransition("COMPLETED")}
                        className="px-3 py-1.5 rounded bg-[#10B981] text-[#08080A] font-bold uppercase"
                      >
                        Confirm Match Result
                      </button>
                    </div>
                  )}
              </>
            )}

            {/* Authorized Scorer Controls ONLY */}
            {canActuallyScore ? (
              <div className="space-y-4">
                {isMatchDecided && (
                  <div
                    role="status"
                    className="p-3.5 rounded-lg bg-[#09221A] border-2 border-[#10B981] flex flex-wrap items-center justify-between gap-3 text-xs shadow-lg"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-bold uppercase tracking-wider text-[#10B981]">
                        Match Result Decided — Ready to Finalize
                      </div>
                      <div className="text-[#F5F2EB]">
                        {activeMatch.derived.summaryText} — Click <span className="font-bold">END MATCH</span> to lock the final result and update standings, or click <span className="font-bold">Undo Last</span> to revert the deciding action.
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                  <div className="flex flex-wrap gap-2">
                    {activeMatch.match.status === "UPCOMING" && (
                      <button
                        disabled={busy}
                        onClick={() => handleTransition("LIVE")}
                        className="px-3 py-1.5 rounded bg-[#10B981] text-[#08080A] text-xs font-bold uppercase"
                      >
                        Go Live
                      </button>
                    )}
                    {activeMatch.match.status === "LIVE" && (
                      <>
                        {isClockSport && (
                          <>
                            <button
                              disabled={busy}
                              onClick={() =>
                                sendClockAction(activeMatch.derived.clock.running ? "PAUSE" : "START")
                              }
                              className="px-2.5 py-1.5 rounded bg-[#161618] border border-white/15 hover:border-[#10B981]/60 text-xs flex items-center gap-1"
                            >
                              {activeMatch.derived.clock.running ? (
                                <>
                                  <Pause className="w-3.5 h-3.5 text-[#D97706]" /> Pause Clock
                                </>
                              ) : (
                                <>
                                  <Play className="w-3.5 h-3.5 text-[#10B981]" /> Start Clock
                                </>
                              )}
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => sendClockAction("RESET")}
                              title="Reset Clock"
                              className="px-2.5 py-1.5 rounded bg-[#161618] border border-white/15 text-xs flex items-center gap-1 text-[#8B8680] hover:text-[#F5F2EB]"
                            >
                              <RotateCw className="w-3 h-3" /> Reset
                            </button>
                          </>
                        )}
                        {activeMatch.sport.slug === "football" && (
                          <select
                            value={motmOverrideId}
                            onChange={(e) => setMotmOverrideId(Number(e.target.value))}
                            className="bg-[#161618] border border-white/15 rounded px-2 py-1 text-[11px]"
                            title="Confirm Man of the Match on End Match"
                          >
                            <option value={0}>MOTM (Optional)</option>
                            {[...activeMatch.teamA.roster, ...activeMatch.teamB.roster].map((p) => (
                              <option key={p.playerProfileId} value={p.playerProfileId}>
                                MOTM: {p.displayName}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          disabled={busy}
                          onClick={() => handleTransition("COMPLETED")}
                          className={`px-3 py-1.5 min-h-[40px] rounded text-xs font-bold uppercase transition ${
                            isMatchDecided
                              ? "bg-[#10B981] text-[#08080A] ring-2 ring-[#10B981] ring-offset-2 ring-offset-[#0D0D0F] animate-pulse"
                              : "bg-[#D97706] text-[#08080A]"
                          }`}
                        >
                          End Match
                        </button>
                        {isCricket && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRevisedOversInput(Number(cricDetail?.oversLimit ?? 10));
                              setRevisedTargetInput(Number(cricDetail?.target ?? 60));
                              setShowRevisedTargetModal(true);
                            }}
                            className="px-3 py-1.5 min-h-[40px] rounded bg-[#161618] border border-[#D97706]/60 text-[#F59E0B] text-xs font-semibold uppercase"
                          >
                            Adjust Overs / Revised Target
                          </button>
                        )}
                      </>
                    )}
                    {activeMatch.match.status !== "COMPLETED" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setShowWalkoverModal(true)}
                        className="px-3 py-1.5 min-h-[40px] rounded bg-[#161618] border border-[#DC2626]/50 text-[#FCA5A5] text-xs font-semibold uppercase"
                      >
                        Declare Walkover / Forfeit
                      </button>
                    )}
                  </div>
                  {activeMatch.match.status === "LIVE" && (
                    <button
                      disabled={busy}
                      onClick={handleUndo}
                      className="px-2.5 py-1.5 rounded bg-[#161618] border border-[#DC2626]/50 text-[#DC2626] text-xs font-semibold flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Undo Last
                    </button>
                  )}
                </div>

                {renderSportPad()}
              </div>
            ) : null}

            {/* Mobile Drawer Toggles (<= 900px) */}
            <div className="lg:hidden grid grid-cols-2 gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setMobileDrawer((d) => (d === "ROSTERS" ? "NONE" : "ROSTERS"))}
                className="py-2 rounded bg-[#161618] border border-white/15 text-xs font-semibold flex items-center justify-center gap-1"
              >
                <Users className="w-3.5 h-3.5" /> Rosters
              </button>
              <button
                type="button"
                onClick={() => setMobileDrawer((d) => (d === "TIMELINE" ? "NONE" : "TIMELINE"))}
                className="py-2 rounded bg-[#161618] border border-white/15 text-xs font-semibold"
              >
                Timeline ({timelineItems.filter((e) => !e.voided).length})
              </button>
            </div>
          </section>

          {/* RIGHT COLUMN (Desktop) or Mobile Drawer: Readable Timeline */}
          <aside
            className={`${
              mobileDrawer === "TIMELINE" ? "block" : "hidden lg:block"
            } lg:col-span-4 rdr-panel rounded-lg p-4 space-y-3 min-w-0`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h2 className="font-editorial text-xl text-[#F5F2EB]">
                Live Event Timeline
              </h2>
              <span className="font-mono text-[10px] text-[#8B8680]">
                {timelineItems.filter((i) => !i.voided).length} EVENTS
              </span>
            </div>
            {renderTimelineRows()}
          </aside>

          {/* Mobile Rosters Drawer */}
          {mobileDrawer === "ROSTERS" && (
            <div className="lg:hidden rdr-panel rounded-lg p-4 space-y-3">
              <h3 className="font-editorial text-xl text-[#D97706]">Team Rosters</h3>
              {[activeMatch.teamA, activeMatch.teamB].map((t) => (
                <div key={t.id} className="space-y-1">
                  <div className="text-xs font-bold">{t.name}</div>
                  {t.roster.map((p) => (
                    <div key={p.playerProfileId} className="text-xs text-[#D6CFC2]">
                      &bull; {p.displayName}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Over Complete — Select Next Bowler Modal */}
      {isCricket && canActuallyScore && activeMatch?.match.status === "LIVE" && cricDetail?.overJustCompleted && (
        <div className="fixed inset-0 z-[85] bg-black/80 flex items-center justify-center p-4">
          <div className="rdr-panel rdr-border-crimson rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="font-editorial text-2xl text-[#D97706]">
              Over Complete — Select Next Bowler
            </h3>
            <p className="text-xs text-[#D6CFC2]">
              A bowler cannot bowl consecutive overs. Pick the next bowler from{" "}
              {cricBowlingSide === "A" ? activeMatch.teamA.name : activeMatch.teamB.name}.
            </p>
            <div className="space-y-1.5 max-h-72 overflow-y-auto">
              {cricBowlRoster.map((p) => {
                const bw = cricBowlerMap[p.playerProfileId] ?? { balls: 0, maidens: 0, runs: 0, wickets: 0 };
                const isLastBowler = p.playerProfileId === cricDetail.lastCompletedOverBowlerId;
                return (
                  <button
                    key={p.playerProfileId}
                    type="button"
                    disabled={busy || isLastBowler}
                    onClick={() => {
                      setBowlerId(p.playerProfileId);
                      sendEvent("SET_PLAYERS", {
                        strikerId: batterId,
                        nonStrikerId,
                        bowlerId: p.playerProfileId,
                      });
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded border text-xs ${
                      isLastBowler
                        ? "bg-[#0D0D0F] border-white/5 text-[#8B8680] opacity-40 cursor-not-allowed"
                        : "bg-[#161618] border-white/15 hover:border-[#D97706] text-[#F5F2EB]"
                    }`}
                  >
                    <span className="font-semibold">
                      {p.displayName} {isLastBowler ? "(Bowled last over)" : ""}
                    </span>
                    <span className="font-mono text-[#10B981]">
                      {Math.floor(bw.balls / 6)}.{bw.balls % 6}-{bw.maidens}-{bw.runs}-{bw.wickets}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Wicket & New Batter Modal */}
      {showWicketModal && isCricket && activeMatch && (
        <div className="fixed inset-0 z-[85] bg-black/80 flex items-center justify-center p-4">
          <div className="rdr-panel rdr-border-crimson rounded-lg max-w-md w-full max-h-[90vh] overflow-y-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="font-editorial text-2xl text-[#DC2626]">Record Wicket</h3>
              <button type="button" onClick={() => setShowWicketModal(false)} className="text-[#8B8680] hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            {cricDetail?.freeHit && (
              <div className="px-3 py-1.5 rounded bg-[#10B981]/15 border border-[#10B981]/50 text-[11px] text-[#10B981] font-semibold">
                FREE HIT active — only Run Out or Retired Hurt is permitted.
              </div>
            )}
            <div className="space-y-3 text-xs">
              <div>
                <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Dismissal Type</label>
                <select
                  value={wicketType}
                  onChange={(e) => setWicketType(e.target.value as typeof wicketType)}
                  className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                >
                  <option value="BOWLED" disabled={Boolean(cricDetail?.freeHit)}>Bowled</option>
                  <option value="CAUGHT" disabled={Boolean(cricDetail?.freeHit)}>Caught</option>
                  <option value="LBW" disabled={Boolean(cricDetail?.freeHit)}>LBW</option>
                  <option value="RUN_OUT">Run Out</option>
                  <option value="STUMPED" disabled={Boolean(cricDetail?.freeHit)}>Stumped</option>
                  <option value="HIT_WICKET" disabled={Boolean(cricDetail?.freeHit)}>Hit Wicket</option>
                  <option value="RETIRED_HURT">Retired Hurt</option>
                </select>
              </div>
              {wicketType === "RUN_OUT" && (
                <div>
                  <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Dismissed Batter</label>
                  <select
                    value={dismissedSide}
                    onChange={(e) => setDismissedSide(e.target.value as "STRIKER" | "NON_STRIKER")}
                    className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                  >
                    <option value="STRIKER">
                      Striker ({cricBatRoster.find((p) => p.playerProfileId === batterId)?.displayName ?? "Striker"})
                    </option>
                    <option value="NON_STRIKER">
                      Non-Striker ({cricBatRoster.find((p) => p.playerProfileId === nonStrikerId)?.displayName ?? "Non-Striker"})
                    </option>
                  </select>
                </div>
              )}
              {(wicketType === "CAUGHT" || wicketType === "RUN_OUT" || wicketType === "STUMPED") && (
                <div>
                  <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Fielder</label>
                  <select
                    value={fielderId}
                    onChange={(e) => setFielderId(Number(e.target.value))}
                    className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                  >
                    <option value={0}>Select fielder (optional)</option>
                    {cricBowlRoster.map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Incoming Batter (Yet to Bat)</label>
                <select
                  value={nextBatterId}
                  onChange={(e) => setNextBatterId(Number(e.target.value))}
                  className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                >
                  <option value={0}>All Out / None remaining</option>
                  {availableBatters
                    .filter((p) => p.playerProfileId !== batterId && p.playerProfileId !== nonStrikerId)
                    .map((p) => (
                      <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                    ))}
                </select>
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowWicketModal(false)}
                  className="px-3 py-2 rounded bg-white/10 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const outId = dismissedSide === "NON_STRIKER" && wicketType === "RUN_OUT" ? nonStrikerId : batterId;
                    setShowWicketModal(false);
                    sendEvent("BALL", {
                      side: cricBattingSide,
                      runs: 0,
                      extraType: null,
                      wicket: true,
                      wicketType,
                      dismissedBatterId: outId,
                      ...(nextBatterId > 0 ? { nextBatterId } : {}),
                      ...(fielderId > 0 ? { fielderId } : {}),
                      batterId,
                      nonStrikerId,
                      bowlerId,
                    });
                  }}
                  className="px-4 py-2 min-w-0 rounded bg-[#B91C1C] hover:bg-[#DC2626] text-[#F5F2EB] text-xs font-bold uppercase"
                >
                  Confirm Wicket
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Innings Break / Start 2nd Innings Modal */}
      {showInningsModal && isCricket && activeMatch && (
        <div className="fixed inset-0 z-[85] bg-black/80 flex items-center justify-center p-4">
          <div className="rdr-panel rdr-border-crimson rounded-lg max-w-md w-full max-h-[90vh] overflow-y-auto p-4 sm:p-5 space-y-4">
            <h3 className="font-editorial text-2xl text-[#D97706]">Start 2nd Innings</h3>
            {(() => {
              const nextSide = cricBattingSide === "A" ? "B" : "A";
              const nextBatList = getScopedRoster(
                nextSide === "A" ? activeMatch.teamA.roster : activeMatch.teamB.roster,
                nextSide === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson
              );
              const nextBowlList = getScopedRoster(
                nextSide === "A" ? activeMatch.teamB.roster : activeMatch.teamA.roster,
                nextSide === "A" ? activeMatch.match.lineupBJson : activeMatch.match.lineupAJson
              );
              return (
                <div className="space-y-3 text-xs">
                  <div>
                    <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Opening Striker</label>
                    <select
                      value={inn2Batter1}
                      onChange={(e) => setInn2Batter1(Number(e.target.value))}
                      className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                    >
                      {nextBatList.map((p) => (
                        <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Opening Non-Striker</label>
                    <select
                      value={inn2Batter2}
                      onChange={(e) => setInn2Batter2(Number(e.target.value))}
                      className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                    >
                      {nextBatList
                        .filter((p) => p.playerProfileId !== inn2Batter1)
                        .map((p) => (
                          <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Opening Bowler</label>
                    <select
                      value={inn2Bowler}
                      onChange={(e) => setInn2Bowler(Number(e.target.value))}
                      className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                    >
                      {nextBowlList.map((p) => (
                        <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button type="button" onClick={() => setShowInningsModal(false)} className="px-3 py-1.5 rounded bg-white/10">
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setShowInningsModal(false);
                        setActiveSide(nextSide);
                        sendEvent("INNINGS_SWITCH", {
                          battingSide: nextSide,
                          strikerId: inn2Batter1,
                          nonStrikerId: inn2Batter2,
                          bowlerId: inn2Bowler,
                        });
                      }}
                      className="px-4 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold uppercase"
                    >
                      Begin 2nd Innings
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Super Over Setup Modal */}
      {showSuperOverModal !== "NONE" && isCricket && activeMatch && (
        <div className="fixed inset-0 z-[85] bg-black/80 flex items-center justify-center p-4">
          <div className="rdr-panel rdr-border-crimson rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="font-editorial text-2xl text-[#D97706]">
              {showSuperOverModal === "START"
                ? `Super Over ${(cricDetail?.superOverIndex ?? 0) + 1} Setup`
                : `Super Over ${cricDetail?.superOverIndex ?? 1} — 2nd Half`}
            </h3>
            {(() => {
              const batList = getScopedRoster(
                soBattingSide === "A" ? activeMatch.teamA.roster : activeMatch.teamB.roster,
                soBattingSide === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson
              );
              const bowlList = getScopedRoster(
                soBattingSide === "A" ? activeMatch.teamB.roster : activeMatch.teamA.roster,
                soBattingSide === "A" ? activeMatch.match.lineupBJson : activeMatch.match.lineupAJson
              );
              return (
                <div className="space-y-3 text-xs">
                  {showSuperOverModal === "START" && (
                    <div>
                      <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Batting First</label>
                      <select
                        value={soBattingSide}
                        onChange={(e) => {
                          const s = e.target.value as "A" | "B";
                          setSoBattingSide(s);
                          const bl = getScopedRoster(
                            s === "A" ? activeMatch.teamA.roster : activeMatch.teamB.roster,
                            s === "A" ? activeMatch.match.lineupAJson : activeMatch.match.lineupBJson
                          );
                          const bwl = getScopedRoster(
                            s === "A" ? activeMatch.teamB.roster : activeMatch.teamA.roster,
                            s === "A" ? activeMatch.match.lineupBJson : activeMatch.match.lineupAJson
                          );
                          setSoBatter1(bl[0]?.playerProfileId ?? 0);
                          setSoBatter2(bl[1]?.playerProfileId ?? 0);
                          setSoBowler(bwl[0]?.playerProfileId ?? 0);
                        }}
                        className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                      >
                        <option value="A">{activeMatch.teamA.name}</option>
                        <option value="B">{activeMatch.teamB.name}</option>
                      </select>
                    </div>
                  )}
                  <div>
                    <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Opening Striker</label>
                    <select
                      value={soBatter1}
                      onChange={(e) => setSoBatter1(Number(e.target.value))}
                      className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                    >
                      {batList.map((p) => (
                        <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Opening Non-Striker</label>
                    <select
                      value={soBatter2}
                      onChange={(e) => setSoBatter2(Number(e.target.value))}
                      className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                    >
                      {batList
                        .filter((p) => p.playerProfileId !== soBatter1)
                        .map((p) => (
                          <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] uppercase text-[#8B8680] block mb-1">Bowler</label>
                    <select
                      value={soBowler}
                      onChange={(e) => setSoBowler(Number(e.target.value))}
                      className="w-full bg-[#0D0D0F] border border-white/15 rounded px-2.5 py-2"
                    >
                      {bowlList.map((p) => (
                        <option key={p.playerProfileId} value={p.playerProfileId}>{p.displayName}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button type="button" onClick={() => setShowSuperOverModal("NONE")} className="px-3 py-1.5 rounded bg-white/10">
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const mode = showSuperOverModal;
                        setShowSuperOverModal("NONE");
                        setActiveSide(soBattingSide);
                        sendEvent(mode === "START" ? "SUPER_OVER_START" : "SUPER_OVER_SWITCH", {
                          battingSide: soBattingSide,
                          strikerId: soBatter1,
                          nonStrikerId: soBatter2,
                          bowlerId: soBowler,
                          ...(mode === "START" ? { superOverIndex: (cricDetail?.superOverIndex ?? 0) + 1 } : {}),
                        });
                      }}
                      className="px-4 py-1.5 rounded bg-[#B91C1C] hover:bg-[#DC2626] text-[#F5F2EB] font-bold uppercase"
                    >
                      Start Super Over
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Optional Raw Event Inspect Modal */}
      {inspectItem && (
        <div className="fixed inset-0 z-[85] bg-black/80 flex items-center justify-center p-4">
          <div className="rdr-panel rdr-border-crimson rounded-lg max-w-md w-full p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="font-editorial text-xl text-[#F5F2EB]">
                Inspect Event #{inspectItem.seq}
              </h3>
              <button
                type="button"
                onClick={() => setInspectItem(null)}
                className="text-[#8B8680] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-[#D6CFC2]">{inspectItem.headline}</div>
            <pre className="bg-[#0D0D0F] border border-white/10 rounded p-3 text-[11px] font-mono text-[#F59E0B] overflow-x-auto">
              {JSON.stringify(inspectItem.rawEvent, null, 2)}
            </pre>
          </div>
        </div>
      )}

      <Modal
        open={showWalkoverModal}
        onClose={() => setShowWalkoverModal(false)}
        title="Declare Walkover / Forfeit"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!activeMatch) return;
            setBusy(true);
            try {
              await apiFetch(`/api/matches/${activeMatch.match.id}/walkover`, {
                method: "POST",
                body: JSON.stringify({
                  winnerSide: walkoverWinnerSide,
                  reason: walkoverReason.trim() || undefined,
                }),
              });
              setShowWalkoverModal(false);
              setWalkoverReason("");
              await loadMatch();
              notifyToast("success", "Walkover result recorded.");
            } catch (err) {
              notifyToast("error", (err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Award Walkover Win To</label>
            <select
              value={walkoverWinnerSide}
              onChange={(e) => setWalkoverWinnerSide(e.target.value as "A" | "B")}
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            >
              <option value="A">{activeMatch?.teamA.name ?? "Team A"}</option>
              <option value="B">{activeMatch?.teamB.name ?? "Team B"}</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Reason / Note (Optional)</label>
            <input
              type="text"
              value={walkoverReason}
              onChange={(e) => setWalkoverReason(e.target.value)}
              placeholder="e.g., Opponent forfeited due to insufficient players"
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            />
          </div>
          <p className="text-[11px] text-[#8B8680]">
            Awards standard match win/loss points without distorting Cricket NRR or Goal Difference.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowWalkoverModal(false)}
              className="px-3 py-1.5 rounded border border-white/15 text-[#D6CFC2]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 rounded bg-[#B91C1C] hover:bg-[#DC2626] text-[#F5F2EB] font-bold uppercase"
            >
              Confirm Walkover
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={showRevisedTargetModal}
        onClose={() => setShowRevisedTargetModal(false)}
        title="Adjust Overs / Revised Target"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setShowRevisedTargetModal(false);
            await sendEvent("TARGET_REVISION", {
              revisedOvers: Number(revisedOversInput),
              revisedTarget: Number(revisedTargetInput),
              reason: revisedTargetReason.trim() || "Reduced overs target revision",
            });
            notifyToast("success", "Revised overs & target applied.");
          }}
          className="space-y-3 text-xs"
        >
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] text-[#8B8680] block mb-1">Revised Overs</label>
              <input
                type="number"
                min={1}
                max={50}
                required
                value={revisedOversInput}
                onChange={(e) => setRevisedOversInput(Number(e.target.value))}
                className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8B8680] block mb-1">Revised Target (Runs)</label>
              <input
                type="number"
                min={1}
                max={999}
                required
                value={revisedTargetInput}
                onChange={(e) => setRevisedTargetInput(Number(e.target.value))}
                className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Reason</label>
            <input
              type="text"
              value={revisedTargetReason}
              onChange={(e) => setRevisedTargetReason(e.target.value)}
              placeholder="e.g., Bad light / rain interruption"
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowRevisedTargetModal(false)}
              className="px-3 py-1.5 rounded border border-white/15 text-[#D6CFC2]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 rounded bg-[#D97706] text-[#08080A] font-bold uppercase"
            >
              Apply Revision
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
