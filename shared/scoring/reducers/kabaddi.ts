import type {
  DerivedMatchState,
  MatchEventRecord,
  MatchReducerConfig,
  Side,
} from "../types.ts";

export type KabaddiPhase = "1H" | "HT" | "2H" | "TB" | "GR" | "FT";
export type KabaddiCardType = "GREEN" | "YELLOW" | "RED";
export type KabaddiRaidOutcome = "EMPTY" | "RAID_SUCCESS" | "TACKLED" | "TECHNICAL";

export interface KabaddiTeamStats {
  total: number;
  raid: number;
  tackle: number;
  bonus: number;
  allOut: number;
  technical: number;
  superRaid: number;
  superTackle: number;
}

export interface KabaddiRaidLogItem {
  seq: number;
  raidingSide: Side;
  raiderId?: number | null;
  tacklerId?: number | null;
  outcome: KabaddiRaidOutcome;
  raidingPoints: number;
  defendingPoints: number;
  allOut: boolean;
  superTackle: boolean;
}

export interface KabaddiDetail {
  phase: KabaddiPhase;
  tossWinnerSide: Side | null;
  firstRaidingSide: Side;
  raidingSide: Side;
  sidesSwapped: boolean;
  stats: { A: KabaddiTeamStats; B: KabaddiTeamStats };
  onMatA: number[];
  onMatB: number[];
  benchQueueA: number[];
  benchQueueB: number[];
  doOrDieA: number;
  doOrDieB: number;
  bonusActive: boolean;
  superTackleActive: boolean;
  timeouts1HA: number;
  timeouts1HB: number;
  timeouts2HA: number;
  timeouts2HB: number;
  subsUsedA: number;
  subsUsedB: number;
  suspendedCountA: number;
  suspendedCountB: number;
  expelledIds: number[];
  raidTimer: { active: boolean; anchorEpochMs: number | null; durationMs: number };
  playerRaidPoints: Record<number, number>;
  playerTacklePoints: Record<number, number>;
  raidLog: KabaddiRaidLogItem[];
}

const PHASE_LABELS: Record<KabaddiPhase, string> = {
  "1H": "1st Half (20m)",
  HT: "Half-Time (5m)",
  "2H": "2nd Half (20m)",
  TB: "Tie-Breaker (5 Raids)",
  GR: "Golden Raid",
  FT: "Full-Time",
};

function initSeven(lineup: number[] | undefined, offset: number): number[] {
  const base = Array.isArray(lineup) ? lineup.filter((n) => n > 0).slice(0, 7) : [];
  if (base.length >= 7) return base;
  const padded = [...base];
  for (let i = base.length; i < 7; i++) {
    padded.push(offset + i + 1);
  }
  return padded;
}

export function computeKabaddiRaidRemainingMs(
  raidTimer: { active: boolean; anchorEpochMs: number | null; durationMs: number },
  nowMs: number = Date.now()
): number {
  if (!raidTimer.active || raidTimer.anchorEpochMs === null) return raidTimer.durationMs;
  return Math.max(0, raidTimer.durationMs - Math.max(0, nowMs - raidTimer.anchorEpochMs));
}

export function reduceKabaddi(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);

  const stats: { A: KabaddiTeamStats; B: KabaddiTeamStats } = {
    A: { total: 0, raid: 0, tackle: 0, bonus: 0, allOut: 0, technical: 0, superRaid: 0, superTackle: 0 },
    B: { total: 0, raid: 0, tackle: 0, bonus: 0, allOut: 0, technical: 0, superRaid: 0, superTackle: 0 },
  };

  let phase: KabaddiPhase = "1H";
  let tossWinnerSide: Side | null = null;
  let firstRaidingSide: Side = "A";
  let raidingSide: Side = "A";
  let sidesSwapped = false;
  let halfTimeSwapped = false;

  const fullSevenA = initSeven(config.lineupA, 9000);
  const fullSevenB = initSeven(config.lineupB, 9100);
  let onMatA = [...fullSevenA];
  let onMatB = [...fullSevenB];
  let benchQueueA: number[] = [];
  let benchQueueB: number[] = [];

  let doOrDieA = 0;
  let doOrDieB = 0;
  let timeouts1HA = 0;
  let timeouts1HB = 0;
  let timeouts2HA = 0;
  let timeouts2HB = 0;
  let subsUsedA = 0;
  let subsUsedB = 0;
  let suspendedCountA = 0;
  let suspendedCountB = 0;
  const expelledIds = new Set<number>();

  let clockRunning = false;
  let clockAnchorMs: number | null = null;
  let clockAccumulatedMs = 0;
  let raidTimer = { active: false, anchorEpochMs: null as number | null, durationMs: 30_000 };

  const playerRaidPoints: Record<number, number> = {};
  const playerTacklePoints: Record<number, number> = {};
  const raidLog: KabaddiRaidLogItem[] = [];

  const revivePlayers = (side: Side, count: number) => {
    if (count <= 0) return;
    const mat = side === "A" ? onMatA : onMatB;
    const queue = side === "A" ? benchQueueA : benchQueueB;
    const cap = Math.max(0, 7 - (side === "A" ? suspendedCountA : suspendedCountB));
    for (let i = 0; i < count && queue.length > 0 && mat.length < cap; i++) {
      const revived = queue.shift()!;
      if (!mat.includes(revived)) mat.push(revived);
    }
  };

  const eliminatePlayer = (side: Side, playerId?: number | null) => {
    const mat = side === "A" ? onMatA : onMatB;
    const queue = side === "A" ? benchQueueA : benchQueueB;
    if (mat.length === 0) return;
    let targetId = playerId && mat.includes(playerId) ? playerId : mat[mat.length - 1];
    if (side === "A") onMatA = mat.filter((id) => id !== targetId);
    else onMatB = mat.filter((id) => id !== targetId);
    if (!queue.includes(targetId)) queue.push(targetId);
  };

  const resetAllOut = (clearedSide: Side) => {
    if (clearedSide === "A") {
      onMatA = fullSevenA.filter((id) => !expelledIds.has(id)).slice(0, Math.max(0, 7 - suspendedCountA));
      benchQueueA = [];
    } else {
      onMatB = fullSevenB.filter((id) => !expelledIds.has(id)).slice(0, Math.max(0, 7 - suspendedCountB));
      benchQueueB = [];
    }
  };

  for (const ev of active) {
    const p = ev.payloadJson ?? {};
    const t = typeof ev.occurredAt === "number" ? ev.occurredAt : new Date(ev.occurredAt).getTime();

    switch (ev.eventType) {
      case "CLOCK_START": {
        if (!clockRunning) {
          clockRunning = true;
          clockAnchorMs = Number(p.anchorEpochMs ?? t);
        }
        break;
      }
      case "CLOCK_PAUSE": {
        if (clockRunning && clockAnchorMs !== null) {
          clockAccumulatedMs += Math.max(0, t - clockAnchorMs);
        }
        clockRunning = false;
        clockAnchorMs = null;
        break;
      }
      case "CLOCK_NUDGE": {
        const deltaMs = Number(p.deltaMs ?? 0);
        if (clockRunning && clockAnchorMs !== null) {
          clockAccumulatedMs += Math.max(0, t - clockAnchorMs);
          clockAnchorMs = t;
        }
        clockAccumulatedMs = Math.max(0, clockAccumulatedMs + deltaMs);
        break;
      }
      case "CLOCK_RESET": {
        clockRunning = false;
        clockAnchorMs = null;
        clockAccumulatedMs = 0;
        break;
      }
      case "RAID_TIMER_START": {
        raidTimer = {
          active: true,
          anchorEpochMs: Number(p.anchorEpochMs ?? t),
          durationMs: 30_000,
        };
        break;
      }
      case "RAID_TIMER_RESET": {
        raidTimer = { active: false, anchorEpochMs: null, durationMs: 30_000 };
        break;
      }
      case "SET_TOSS": {
        const first: Side = p.firstRaidingSide === "B" ? "B" : "A";
        firstRaidingSide = first;
        raidingSide = first;
        tossWinnerSide = p.tossWinnerSide === "A" || p.tossWinnerSide === "B" ? p.tossWinnerSide : null;
        if (typeof p.initialSidesSwapped === "boolean") {
          sidesSwapped = p.initialSidesSwapped;
        }
        break;
      }
      case "PERIOD":
      case "PHASE": {
        const nextPhase = String(p.phase ?? p.period ?? phase) as KabaddiPhase;
        if (nextPhase in PHASE_LABELS) {
          phase = nextPhase;
        } else {
          // Legacy period strings
          if (String(p.period).toLowerCase().includes("half-time")) phase = "HT";
          else if (String(p.period).toLowerCase().includes("2nd")) phase = "2H";
          else if (String(p.period).toLowerCase().includes("full")) phase = "FT";
        }
        if (phase === "HT" && !halfTimeSwapped) {
          sidesSwapped = !sidesSwapped;
          halfTimeSwapped = true;
        }
        if (phase === "HT" || phase === "FT") {
          if (clockRunning && clockAnchorMs !== null) {
            clockAccumulatedMs += Math.max(0, t - clockAnchorMs);
          }
          clockRunning = false;
          clockAnchorMs = null;
          raidTimer = { active: false, anchorEpochMs: null, durationMs: 30_000 };
        }
        break;
      }
      case "SWAP_SIDES": {
        sidesSwapped = !sidesSwapped;
        break;
      }
      case "RAID_COMPLETED": {
        const rSide: Side = p.raidingSide === "B" ? "B" : "A";
        const dSide: Side = rSide === "A" ? "B" : "A";
        const outcome = (p.outcome as KabaddiRaidOutcome) ?? "EMPTY";
        const raiderId = p.raiderId ? Number(p.raiderId) : null;
        const tacklerId = p.tacklerId ? Number(p.tacklerId) : null;

        let touchPoints = Math.max(0, Number(p.touchPoints ?? 0));
        const bonusPoint = Boolean(p.bonusPoint);
        let raiderOut = Boolean(p.raiderOut);
        const superTackle = Boolean(p.superTackle);
        let defendingPoints = Math.max(0, Number(p.defendingPoints ?? 0));
        const technicalPoints = Math.max(0, Number(p.technicalPoints ?? 0));
        const techSide: Side = p.technicalSide === "B" ? "B" : p.technicalSide === "A" ? "A" : rSide;

        // Do-or-Die check on empty raid
        const currentDoD = rSide === "A" ? doOrDieA : doOrDieB;
        if (outcome === "EMPTY" && touchPoints === 0 && !bonusPoint && !raiderOut) {
          if (currentDoD >= 2) {
            raiderOut = true;
            defendingPoints = Math.max(1, defendingPoints);
            if (rSide === "A") doOrDieA = 0;
            else doOrDieB = 0;
          } else {
            if (rSide === "A") doOrDieA += 1;
            else doOrDieB += 1;
          }
        } else {
          if (rSide === "A") doOrDieA = 0;
          else doOrDieB = 0;
        }

        // Apply raiding team touch & bonus points
        const bonusVal = bonusPoint ? 1 : 0;
        stats[rSide].raid += touchPoints;
        stats[rSide].bonus += bonusVal;
        stats[rSide].total += touchPoints + bonusVal;
        if (touchPoints + bonusVal >= 3) stats[rSide].superRaid += 1;
        if (raiderId && touchPoints + bonusVal > 0) {
          playerRaidPoints[raiderId] = (playerRaidPoints[raiderId] ?? 0) + touchPoints + bonusVal;
        }

        // Eliminate touched defenders & revive raiding team
        const elimIds = Array.isArray(p.eliminatedDefenderIds)
          ? p.eliminatedDefenderIds.map(Number).filter((n) => n > 0)
          : [];
        for (let i = 0; i < touchPoints; i++) {
          eliminatePlayer(dSide, elimIds[i] ?? null);
        }
        revivePlayers(rSide, touchPoints);

        // Raider out / tackle
        if (raiderOut) {
          const tacklePts = defendingPoints > 0 ? defendingPoints : superTackle ? 2 : 1;
          defendingPoints = tacklePts;
          stats[dSide].tackle += tacklePts;
          stats[dSide].total += tacklePts;
          if (superTackle) stats[dSide].superTackle += 1;
          if (tacklerId) {
            playerTacklePoints[tacklerId] = (playerTacklePoints[tacklerId] ?? 0) + tacklePts;
          }
          eliminatePlayer(rSide, raiderId);
          revivePlayers(dSide, 1);
        }

        // Technical points
        if (technicalPoints > 0) {
          stats[techSide].technical += technicalPoints;
          stats[techSide].total += technicalPoints;
        }

        // Auto All-Out (+2 Lona) if defending mat hits 0 (or raiding mat hits 0)
        let allOut = Boolean(p.allOut);
        const defMatLen = dSide === "A" ? onMatA.length : onMatB.length;
        const raidMatLen = rSide === "A" ? onMatA.length : onMatB.length;
        if (defMatLen === 0 || allOut) {
          allOut = true;
          stats[rSide].allOut += 2;
          stats[rSide].total += 2;
          resetAllOut(dSide);
        } else if (raidMatLen === 0) {
          allOut = true;
          stats[dSide].allOut += 2;
          stats[dSide].total += 2;
          resetAllOut(rSide);
        }

        raidLog.push({
          seq: ev.seq,
          raidingSide: rSide,
          raiderId,
          tacklerId,
          outcome,
          raidingPoints: touchPoints + bonusVal + (allOut && defMatLen === 0 ? 2 : 0),
          defendingPoints,
          allOut,
          superTackle,
        });

        raidTimer = { active: false, anchorEpochMs: null, durationMs: 30_000 };
        raidingSide = dSide;
        break;
      }
      case "TIMEOUT": {
        const side: Side = p.side === "B" ? "B" : "A";
        if (phase === "2H") {
          if (side === "A") timeouts2HA += 1;
          else timeouts2HB += 1;
        } else {
          if (side === "A") timeouts1HA += 1;
          else timeouts1HB += 1;
        }
        if (clockRunning && clockAnchorMs !== null) {
          clockAccumulatedMs += Math.max(0, t - clockAnchorMs);
        }
        clockRunning = false;
        clockAnchorMs = null;
        break;
      }
      case "SUBSTITUTION": {
        const side: Side = p.side === "B" ? "B" : "A";
        const outId = Number(p.outPlayerId ?? 0);
        const inId = Number(p.inPlayerId ?? 0);
        if (side === "A") {
          subsUsedA += 1;
          if (outId && inId) onMatA = onMatA.map((id) => (id === outId ? inId : id));
        } else {
          subsUsedB += 1;
          if (outId && inId) onMatB = onMatB.map((id) => (id === outId ? inId : id));
        }
        break;
      }
      case "CARD":
      case "SANCTION": {
        const side: Side = p.side === "B" ? "B" : "A";
        const opp: Side = side === "A" ? "B" : "A";
        const card = String(p.card ?? "GREEN") as KabaddiCardType;
        const playerId = p.playerId ? Number(p.playerId) : null;
        if (card === "YELLOW") {
          if (side === "A") suspendedCountA += 1;
          else suspendedCountB += 1;
          eliminatePlayer(side, playerId);
          stats[opp].technical += 1;
          stats[opp].total += 1;
        } else if (card === "RED") {
          if (playerId) expelledIds.add(playerId);
          eliminatePlayer(side, playerId);
          stats[opp].technical += 1;
          stats[opp].total += 1;
        }
        break;
      }
      // Legacy events compatibility
      case "RAID": {
        const side: Side = p.side === "B" ? "B" : "A";
        const pts = Number(p.points ?? 1);
        const bonus = Number(p.bonus ?? 0);
        stats[side].raid += pts;
        stats[side].bonus += bonus;
        stats[side].total += pts + bonus;
        if (pts + bonus >= 3) stats[side].superRaid += 1;
        if (side === "A") doOrDieA = 0;
        else doOrDieB = 0;
        break;
      }
      case "EMPTY_RAID": {
        const side: Side = p.side === "B" ? "B" : "A";
        if (side === "A") doOrDieA = Math.min(2, doOrDieA + 1);
        else doOrDieB = Math.min(2, doOrDieB + 1);
        break;
      }
      case "TACKLE": {
        const side: Side = p.side === "B" ? "B" : "A";
        const isSuper = Boolean(p.superTackle);
        const pts = isSuper ? 2 : Number(p.points ?? 1);
        stats[side].tackle += pts;
        stats[side].total += pts;
        if (isSuper) stats[side].superTackle += 1;
        break;
      }
      case "ALL_OUT": {
        const side: Side = p.side === "B" ? "B" : "A";
        stats[side].allOut += 2;
        stats[side].total += 2;
        break;
      }
      default:
        break;
    }
  }

  const defendingSide: Side = raidingSide === "A" ? "B" : "A";
  const defMatCount = defendingSide === "A" ? onMatA.length : onMatB.length;
  const bonusActive = defMatCount >= 6;
  const superTackleActive = defMatCount >= 1 && defMatCount <= 3;

  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";

  const detail: KabaddiDetail = {
    phase,
    tossWinnerSide,
    firstRaidingSide,
    raidingSide,
    sidesSwapped,
    stats,
    onMatA,
    onMatB,
    benchQueueA,
    benchQueueB,
    doOrDieA,
    doOrDieB,
    bonusActive,
    superTackleActive,
    timeouts1HA,
    timeouts1HB,
    timeouts2HA,
    timeouts2HB,
    subsUsedA,
    subsUsedB,
    suspendedCountA,
    suspendedCountB,
    expelledIds: Array.from(expelledIds),
    raidTimer,
    playerRaidPoints,
    playerTacklePoints,
    raidLog,
  };

  return {
    sportId: "kabaddi",
    summaryText: `${teamAShort} ${stats.A.total} - ${stats.B.total} ${teamBShort}`,
    teamAScoreLabel: String(stats.A.total),
    teamBScoreLabel: String(stats.B.total),
    teamANumeric: stats.A.total,
    teamBNumeric: stats.B.total,
    periodLabel: PHASE_LABELS[phase] ?? phase,
    clock: {
      running: clockRunning,
      anchorEpochMs: clockAnchorMs,
      accumulatedMs: clockAccumulatedMs,
    },
    suggestedWinnerSide:
      stats.A.total > stats.B.total ? "A" : stats.B.total > stats.A.total ? "B" : null,
    isMatchDecided: (phase === "FT" || phase === "GR") && stats.A.total !== stats.B.total,
    activeEventCount: active.length,
    detail: detail as unknown as Record<string, unknown>,
  };
}
