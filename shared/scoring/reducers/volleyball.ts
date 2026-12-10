import type {
  DerivedMatchState,
  MatchEventRecord,
  MatchReducerConfig,
  Side,
} from "../types.ts";

export type VolleyballPointTag = "KILL" | "ACE" | "BLOCK" | "OPP_ERROR";
export type VolleyballSanctionCard = "YELLOW" | "RED" | "EXPULSION" | "DISQUALIFICATION";
export type VolleyballPhase = "SET_PLAY" | "PENALTIES";

export interface VolleyballSetScore {
  setNumber: number;
  a: number;
  b: number;
  winner: Side | null;
  confirmed: boolean;
}

export interface VolleyballShootoutShot {
  round: number;
  scored: boolean;
  playerId?: number | null;
}

export interface VolleyballSanctionRecord {
  seq: number;
  side: Side;
  card: VolleyballSanctionCard;
  playerId?: number | null;
  setNumber: number;
}

export interface VolleyballDetail {
  bestOfGames: number;
  targetPoints: number;
  deciderPoints: number;
  setsNeeded: number;
  sets: VolleyballSetScore[];
  setsWonA: number;
  setsWonB: number;
  currentSetNumber: number;
  currentSet: VolleyballSetScore;
  serverSide: Side;
  sidesSwapped: boolean;
  deciderSwitchPrompt: boolean;
  deciderSwitchDone: boolean;
  setPointSide: Side | null;
  matchPointSide: Side | null;
  pendingEndSetConfirm: boolean;
  timeoutsA: number;
  timeoutsB: number;
  subsUsedA: number;
  subsUsedB: number;
  courtA: number[];
  courtB: number[];
  liberoA: number | null;
  liberoB: number | null;
  phase: VolleyballPhase;
  penA: number;
  penB: number;
  shootoutA: VolleyballShootoutShot[];
  shootoutB: VolleyballShootoutShot[];
  sanctions: VolleyballSanctionRecord[];
  expelledIds: number[];
  disqualifiedIds: number[];
}

function rotateClockwise(zones: number[]): number[] {
  if (zones.length < 2) return zones;
  // Zone 1..6: Z2->Z1, Z3->Z2, Z4->Z3, Z5->Z4, Z6->Z5, Z1->Z6
  return [...zones.slice(1), zones[0]];
}

function replaceInCourt(zones: number[], outId: number, inId: number): number[] {
  const idx = zones.indexOf(outId);
  if (idx === -1) return zones;
  const next = [...zones];
  next[idx] = inId;
  return next;
}

export function reduceVolleyball(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  let bestOfGames = config.bestOfGames ?? 3;
  const targetPoints = config.targetPoints ?? 25;
  const deciderPoints = config.deciderPoints ?? 15;

  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);

  const sets: VolleyballSetScore[] = [
    { setNumber: 1, a: 0, b: 0, winner: null, confirmed: false },
  ];

  let serverSide: Side = "A";
  let sidesSwapped = false;
  let deciderSwitchDone = false;
  let timeoutsA = 0;
  let timeoutsB = 0;
  let subsUsedA = 0;
  let subsUsedB = 0;
  let courtA: number[] = Array.isArray(config.lineupA) ? config.lineupA.slice(0, 6) : [];
  let courtB: number[] = Array.isArray(config.lineupB) ? config.lineupB.slice(0, 6) : [];
  let liberoA: number | null = null;
  let liberoB: number | null = null;
  let phase: VolleyballPhase = "SET_PLAY";
  const shootoutA: VolleyballShootoutShot[] = [];
  const shootoutB: VolleyballShootoutShot[] = [];
  const sanctions: VolleyballSanctionRecord[] = [];
  const expelledIds = new Set<number>();
  const disqualifiedIds = new Set<number>();

  const awardPoint = (side: Side) => {
    const setsNeeded = Math.ceil(bestOfGames / 2);
    let currentSet = sets[sets.length - 1];
    if (currentSet.winner !== null) {
      const setsWonA = sets.filter((s) => s.winner === "A").length;
      const setsWonB = sets.filter((s) => s.winner === "B").length;
      if (setsWonA >= setsNeeded || setsWonB >= setsNeeded || sets.length >= bestOfGames) {
        return;
      }
      currentSet.confirmed = true;
      currentSet = {
        setNumber: sets.length + 1,
        a: 0,
        b: 0,
        winner: null,
        confirmed: false,
      };
      sets.push(currentSet);
      timeoutsA = 0;
      timeoutsB = 0;
      subsUsedA = 0;
      subsUsedB = 0;
    }

    if (side === "A") currentSet.a += 1;
    else currentSet.b += 1;

    // Side-out: transfer serve and rotate receiving team clockwise
    if (side !== serverSide) {
      serverSide = side;
      if (side === "A" && courtA.length === 6) {
        courtA = rotateClockwise(courtA);
      } else if (side === "B" && courtB.length === 6) {
        courtB = rotateClockwise(courtB);
      }
    }

    const isDecider = currentSet.setNumber === bestOfGames;
    const goal = isDecider ? deciderPoints : targetPoints;
    const lead = Math.abs(currentSet.a - currentSet.b);
    const maxScore = Math.max(currentSet.a, currentSet.b);

    if (maxScore >= goal && lead >= 2) {
      currentSet.winner = currentSet.a > currentSet.b ? "A" : "B";
    }
  };

  for (const ev of active) {
    const p = ev.payloadJson ?? {};
    const side = (p.side === "B" ? "B" : "A") as Side;

    switch (ev.eventType) {
      case "SET_CONFIG": {
        const bo = Number(p.bestOfGames);
        if (bo === 3 || bo === 5) bestOfGames = bo;
        break;
      }
      case "POINT": {
        if (p.side === "A" || p.side === "B") {
          awardPoint(p.side);
        }
        break;
      }
      case "END_SET": {
        const setsNeeded = Math.ceil(bestOfGames / 2);
        const currentSet = sets[sets.length - 1];
        if (currentSet.winner !== null) {
          currentSet.confirmed = true;
          const setsWonA = sets.filter((s) => s.winner === "A").length;
          const setsWonB = sets.filter((s) => s.winner === "B").length;
          if (setsWonA < setsNeeded && setsWonB < setsNeeded && sets.length < bestOfGames) {
            sets.push({
              setNumber: sets.length + 1,
              a: 0,
              b: 0,
              winner: null,
              confirmed: false,
            });
            timeoutsA = 0;
            timeoutsB = 0;
            subsUsedA = 0;
            subsUsedB = 0;
          }
        }
        break;
      }
      case "TIMEOUT": {
        if (side === "A") timeoutsA += 1;
        else timeoutsB += 1;
        break;
      }
      case "SET_SERVER": {
        if (p.side === "A" || p.side === "B") {
          serverSide = p.side;
        }
        break;
      }
      case "SWAP_SIDES": {
        sidesSwapped = !sidesSwapped;
        if (sets[sets.length - 1]?.setNumber === bestOfGames) {
          deciderSwitchDone = true;
        }
        break;
      }
      case "DISMISS_DECIDER_SWITCH": {
        deciderSwitchDone = true;
        break;
      }
      case "SET_LINEUP": {
        const zones = Array.isArray(p.zones)
          ? p.zones.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
          : [];
        const lib = p.liberoId ? Number(p.liberoId) : null;
        if (side === "A") {
          if (zones.length > 0) courtA = zones.slice(0, 6);
          if (p.liberoId !== undefined) liberoA = lib;
        } else {
          if (zones.length > 0) courtB = zones.slice(0, 6);
          if (p.liberoId !== undefined) liberoB = lib;
        }
        break;
      }
      case "SUBSTITUTION": {
        const outId = Number(p.outPlayerId ?? 0);
        const inId = Number(p.inPlayerId ?? 0);
        if (side === "A") {
          subsUsedA += 1;
          if (outId && inId) courtA = replaceInCourt(courtA, outId, inId);
        } else {
          subsUsedB += 1;
          if (outId && inId) courtB = replaceInCourt(courtB, outId, inId);
        }
        break;
      }
      case "LIBERO_SWAP": {
        const outId = Number(p.outPlayerId ?? 0);
        const inId = Number(p.inPlayerId ?? 0);
        if (outId && inId) {
          if (side === "A") courtA = replaceInCourt(courtA, outId, inId);
          else courtB = replaceInCourt(courtB, outId, inId);
        }
        break;
      }
      case "SANCTION": {
        const card = String(p.card ?? "YELLOW") as VolleyballSanctionCard;
        const playerId = p.playerId ? Number(p.playerId) : null;
        sanctions.push({
          seq: ev.seq,
          side,
          card,
          playerId,
          setNumber: sets[sets.length - 1]?.setNumber ?? 1,
        });
        if (card === "RED") {
          awardPoint(side === "A" ? "B" : "A");
        } else if (card === "EXPULSION" && playerId) {
          expelledIds.add(playerId);
        } else if (card === "DISQUALIFICATION" && playerId) {
          disqualifiedIds.add(playerId);
        }
        break;
      }
      case "PHASE": {
        if (p.phase === "PENALTIES" || p.phase === "SET_PLAY") {
          phase = p.phase;
        }
        break;
      }
      case "PENALTY_SHOOTOUT": {
        const scored = Boolean(p.scored);
        const playerId = p.playerId ? Number(p.playerId) : null;
        if (side === "A") {
          shootoutA.push({ round: shootoutA.length + 1, scored, playerId });
        } else {
          shootoutB.push({ round: shootoutB.length + 1, scored, playerId });
        }
        break;
      }
      default:
        break;
    }
  }

  const setsNeeded = Math.ceil(bestOfGames / 2);
  const setsWonA = sets.filter((s) => s.winner === "A").length;
  const setsWonB = sets.filter((s) => s.winner === "B").length;
  const currentSet = sets[sets.length - 1];
  const isDecider = currentSet.setNumber === bestOfGames;
  const goal = isDecider ? deciderPoints : targetPoints;

  let setPointSide: Side | null = null;
  let matchPointSide: Side | null = null;
  if (currentSet.winner === null) {
    if (currentSet.a >= goal - 1 && currentSet.a > currentSet.b) {
      setPointSide = "A";
      if (setsWonA + 1 >= setsNeeded) matchPointSide = "A";
    } else if (currentSet.b >= goal - 1 && currentSet.b > currentSet.a) {
      setPointSide = "B";
      if (setsWonB + 1 >= setsNeeded) matchPointSide = "B";
    }
  }

  const pendingEndSetConfirm = currentSet.winner !== null && !currentSet.confirmed;
  const deciderSwitchPrompt =
    isDecider &&
    !deciderSwitchDone &&
    currentSet.winner === null &&
    Math.max(currentSet.a, currentSet.b) >= 8;

  const penA = shootoutA.filter((s) => s.scored).length;
  const penB = shootoutB.filter((s) => s.scored).length;

  let suggestedWinnerSide: Side | null = null;
  if (setsWonA >= setsNeeded) suggestedWinnerSide = "A";
  else if (setsWonB >= setsNeeded) suggestedWinnerSide = "B";
  else if (phase === "PENALTIES" && shootoutA.length >= 5 && shootoutA.length === shootoutB.length && penA !== penB) {
    suggestedWinnerSide = penA > penB ? "A" : "B";
  }

  const setScoresText = sets.map((s) => `${s.a}-${s.b}`).join(", ");
  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";

  const detail: VolleyballDetail = {
    bestOfGames,
    targetPoints,
    deciderPoints,
    setsNeeded,
    sets,
    setsWonA,
    setsWonB,
    currentSetNumber: currentSet.setNumber,
    currentSet,
    serverSide,
    sidesSwapped,
    deciderSwitchPrompt,
    deciderSwitchDone,
    setPointSide,
    matchPointSide,
    pendingEndSetConfirm,
    timeoutsA,
    timeoutsB,
    subsUsedA,
    subsUsedB,
    courtA,
    courtB,
    liberoA,
    liberoB,
    phase,
    penA,
    penB,
    shootoutA,
    shootoutB,
    sanctions,
    expelledIds: Array.from(expelledIds),
    disqualifiedIds: Array.from(disqualifiedIds),
  };

  return {
    sportId: "volleyball",
    summaryText: `${teamAShort} ${setsWonA}-${setsWonB} ${teamBShort} (${setScoresText})`,
    teamAScoreLabel: `${setsWonA} sets (${currentSet.a})`,
    teamBScoreLabel: `${setsWonB} sets (${currentSet.b})`,
    teamANumeric: setsWonA,
    teamBNumeric: setsWonB,
    periodLabel: phase === "PENALTIES" ? "Penalties" : `Set ${currentSet.setNumber} of ${bestOfGames}`,
    clock: { running: false, anchorEpochMs: null, accumulatedMs: 0 },
    suggestedWinnerSide,
    isMatchDecided:
      (!pendingEndSetConfirm && (setsWonA >= setsNeeded || setsWonB >= setsNeeded)) ||
      (phase === "PENALTIES" && suggestedWinnerSide !== null),
    activeEventCount: active.length,
    detail: detail as unknown as Record<string, unknown>,
  };
}
