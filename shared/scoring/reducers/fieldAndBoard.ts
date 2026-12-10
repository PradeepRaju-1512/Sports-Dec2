import type {
  DerivedMatchState,
  MatchEventRecord,
  MatchReducerConfig,
  Side,
} from "../types.ts";
import { resolveClockState } from "../types.ts";

export function reduceFootball(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);
  let goalsA = 0;
  let goalsB = 0;
  let penA = 0;
  let penB = 0;
  let period = "1H";
  let addedTimeMinutes = 0;

  const initA = Array.isArray(config.lineupA) ? (config.lineupA as number[]) : [];
  const initB = Array.isArray(config.lineupB) ? (config.lineupB as number[]) : [];
  const onFieldA = new Set<number>(initA);
  const onFieldB = new Set<number>(initB);
  const redCarded = new Set<number>();
  const yellowCounts: Record<number, number> = {};
  let subsUsedA = 0;
  let subsUsedB = 0;

  const goalsList: Array<{
    side: Side;
    scorerId?: number;
    assistId?: number;
    goalType?: string;
    minute?: number;
  }> = [];
  const cards: Array<{
    side: Side;
    playerId?: number;
    card: "YELLOW" | "RED";
    reason?: string;
    secondYellow?: boolean;
    minute?: number;
  }> = [];
  const subs: Array<{ side: Side; outId?: number; inId?: number; minute?: number }> = [];
  const shootoutA: Array<{ round: number; scored: boolean; kickerId?: number }> = [];
  const shootoutB: Array<{ round: number; scored: boolean; kickerId?: number }> = [];

  for (const ev of active) {
    const p = ev.payloadJson ?? {};
    if (ev.eventType === "PERIOD") {
      period = String(p.period ?? period);
      addedTimeMinutes = 0;
    } else if (ev.eventType === "ADDED_TIME") {
      addedTimeMinutes = Math.max(0, Number(p.minutes ?? p.minute ?? 0));
    } else if (ev.eventType === "GOAL") {
      const rawSide = (p.side as Side) ?? "A";
      const goalType = String(p.goalType ?? (p.ownGoal ? "OWN_GOAL" : "OPEN_PLAY"));
      const scoringSide: Side =
        goalType === "OWN_GOAL" ? (rawSide === "A" ? "B" : "A") : rawSide;
      if (scoringSide === "A") goalsA += 1;
      else goalsB += 1;
      goalsList.push({
        side: scoringSide,
        scorerId: p.scorerId ? Number(p.scorerId) : undefined,
        assistId: p.assistId ? Number(p.assistId) : undefined,
        goalType,
        minute: p.minute ? Number(p.minute) : undefined,
      });
    } else if (ev.eventType === "CARD") {
      const side = (p.side as Side) ?? "A";
      const playerId = p.playerId ? Number(p.playerId) : undefined;
      const requestedCard = (p.card as "YELLOW" | "RED") ?? "YELLOW";
      let effectiveCard: "YELLOW" | "RED" = requestedCard;
      let secondYellow = Boolean(p.secondYellow || p.reason === "SECOND_YELLOW");

      if (playerId) {
        if (requestedCard === "YELLOW") {
          yellowCounts[playerId] = (yellowCounts[playerId] ?? 0) + 1;
          if (yellowCounts[playerId] >= 2) {
            effectiveCard = "RED";
            secondYellow = true;
          }
        }
        if (effectiveCard === "RED") {
          redCarded.add(playerId);
          onFieldA.delete(playerId);
          onFieldB.delete(playerId);
        }
      }

      cards.push({
        side,
        playerId,
        card: effectiveCard,
        reason: p.reason ? String(p.reason) : secondYellow ? "SECOND_YELLOW" : undefined,
        secondYellow,
        minute: p.minute ? Number(p.minute) : undefined,
      });
    } else if (ev.eventType === "SUB") {
      const side = (p.side as Side) ?? "A";
      const outId = p.outId ? Number(p.outId) : undefined;
      const inId = p.inId ? Number(p.inId) : undefined;
      if (side === "A") {
        subsUsedA += 1;
        if (outId) onFieldA.delete(outId);
        if (inId && !redCarded.has(inId)) onFieldA.add(inId);
      } else {
        subsUsedB += 1;
        if (outId) onFieldB.delete(outId);
        if (inId && !redCarded.has(inId)) onFieldB.add(inId);
      }
      subs.push({
        side,
        outId,
        inId,
        minute: p.minute ? Number(p.minute) : undefined,
      });
    } else if (ev.eventType === "PENALTY_SHOOTOUT") {
      const side = (p.side as Side) ?? "A";
      const scored = Boolean(p.scored);
      const kickerId = p.kickerId ? Number(p.kickerId) : undefined;
      if (side === "A") {
        if (scored) penA += 1;
        shootoutA.push({
          round: Number(p.round ?? shootoutA.length + 1),
          scored,
          kickerId,
        });
      } else {
        if (scored) penB += 1;
        shootoutB.push({
          round: Number(p.round ?? shootoutB.length + 1),
          scored,
          kickerId,
        });
      }
    }
  }

  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";
  const penText = penA > 0 || penB > 0 || shootoutA.length > 0 || shootoutB.length > 0 ? ` (PEN ${penA}-${penB})` : "";
  const addedText = addedTimeMinutes > 0 ? ` +${addedTimeMinutes}'` : "";

  let suggestedWinnerSide: Side | "DRAW" | null = null;
  if (period === "FT" || period === "PEN") {
    if (goalsA > goalsB || (goalsA === goalsB && penA > penB)) suggestedWinnerSide = "A";
    else if (goalsB > goalsA || (goalsA === goalsB && penB > penA)) suggestedWinnerSide = "B";
    else suggestedWinnerSide = "DRAW";
  }

  return {
    sportId: "football",
    summaryText: `${teamAShort} ${goalsA} - ${goalsB} ${teamBShort}${penText}`,
    teamAScoreLabel: String(goalsA),
    teamBScoreLabel: String(goalsB),
    teamANumeric: goalsA,
    teamBNumeric: goalsB,
    periodLabel: `${period}${addedText}`,
    clock: resolveClockState(active, config),
    suggestedWinnerSide,
    isMatchDecided:
      period === "FT" ||
      (period === "PEN" && (suggestedWinnerSide === "A" || suggestedWinnerSide === "B")),
    activeEventCount: active.length,
    detail: {
      goalsA,
      goalsB,
      penA,
      penB,
      period,
      addedTimeMinutes,
      onFieldA: Array.from(onFieldA),
      onFieldB: Array.from(onFieldB),
      redCardedIds: Array.from(redCarded),
      yellowCounts,
      subsUsedA,
      subsUsedB,
      shootoutA,
      shootoutB,
      goalsList,
      cards,
      subs,
    },
  };
}

export function reduceKabaddi(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);
  const stats = {
    A: { total: 0, raid: 0, tackle: 0, bonus: 0, allOut: 0, superRaid: 0, superTackle: 0 },
    B: { total: 0, raid: 0, tackle: 0, bonus: 0, allOut: 0, superRaid: 0, superTackle: 0 },
  };
  let period = "1st Half";
  let doOrDieA = 0;
  let doOrDieB = 0;

  for (const ev of active) {
    const p = ev.payloadJson;
    if (ev.eventType === "PERIOD") {
      period = String(p.period ?? period);
      continue;
    }
    const side = (p.side as Side) ?? "A";
    const s = stats[side];
    if (ev.eventType === "RAID") {
      const pts = Number(p.points ?? 1);
      const bonus = Number(p.bonus ?? 0);
      s.raid += pts;
      s.bonus += bonus;
      s.total += pts + bonus;
      if (pts + bonus >= 3) s.superRaid += 1;
      if (side === "A") doOrDieA = 0;
      else doOrDieB = 0;
    } else if (ev.eventType === "EMPTY_RAID") {
      if (side === "A") doOrDieA = Math.min(2, doOrDieA + 1);
      else doOrDieB = Math.min(2, doOrDieB + 1);
    } else if (ev.eventType === "TACKLE") {
      const isSuper = Boolean(p.superTackle);
      const pts = isSuper ? 2 : Number(p.points ?? 1);
      s.tackle += pts;
      s.total += pts;
      if (isSuper) s.superTackle += 1;
    } else if (ev.eventType === "ALL_OUT") {
      s.allOut += 2;
      s.total += 2;
    }
  }

  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";

  return {
    sportId: "kabaddi",
    summaryText: `${teamAShort} ${stats.A.total} - ${stats.B.total} ${teamBShort}`,
    teamAScoreLabel: String(stats.A.total),
    teamBScoreLabel: String(stats.B.total),
    teamANumeric: stats.A.total,
    teamBNumeric: stats.B.total,
    periodLabel: period,
    clock: resolveClockState(active, config),
    suggestedWinnerSide:
      stats.A.total > stats.B.total ? "A" : stats.B.total > stats.A.total ? "B" : null,
    activeEventCount: active.length,
    detail: {
      stats,
      doOrDieA,
      doOrDieB,
      period,
    },
  };
}

export function reduceKhoKho(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);
  let scoreA = 0;
  let scoreB = 0;
  let turn = 1;
  let chasingSide: Side = "A";
  const dismissals: Array<{ turn: number; side: Side; method: string; defenderId?: number }> = [];

  for (const ev of active) {
    const p = ev.payloadJson;
    if (ev.eventType === "TURN_SWITCH") {
      turn = Number(p.turn ?? turn + 1);
      chasingSide = (p.chasingSide as Side) ?? (chasingSide === "A" ? "B" : "A");
    } else if (ev.eventType === "DISMISSAL") {
      const side = (p.side as Side) ?? chasingSide;
      const pts = Number(p.points ?? 1);
      if (side === "A") scoreA += pts;
      else scoreB += pts;
      dismissals.push({
        turn,
        side,
        method: String(p.method ?? "TOUCH"),
        defenderId: p.defenderId ? Number(p.defenderId) : undefined,
      });
    }
  }

  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";

  return {
    sportId: "kho_kho",
    summaryText: `${teamAShort} ${scoreA} - ${scoreB} ${teamBShort} (Turn ${turn})`,
    teamAScoreLabel: String(scoreA),
    teamBScoreLabel: String(scoreB),
    teamANumeric: scoreA,
    teamBNumeric: scoreB,
    periodLabel: `Turn ${turn} of 4 • Chasing: ${chasingSide === "A" ? teamAShort : teamBShort}`,
    clock: resolveClockState(active, config),
    suggestedWinnerSide: scoreA > scoreB ? "A" : scoreB > scoreA ? "B" : null,
    activeEventCount: active.length,
    detail: { turn, chasingSide, dismissals },
  };
}

export function reduceCarrom(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);
  let pointsA = 0;
  let pointsB = 0;
  let firstWhiteSide: Side = "A";
  let sideAIds: number[] = [];
  let sideBIds: number[] = [];

  const boards: Array<{
    boardNumber: number;
    winner: Side;
    coins: number;
    points: number;
    queenCovered: boolean;
    effectiveQueenBonus: number;
    queenIgnoredAt22: boolean;
    whiteSide: Side;
  }> = [];
  const fouls: Array<{
    boardNumber: number;
    side: Side;
    foulType: string;
    pointsDeducted: number;
  }> = [];

  for (const ev of active) {
    const p = ev.payloadJson ?? {};
    if (ev.eventType === "SET_TOSS") {
      if (p.whiteSide === "A" || p.whiteSide === "B") {
        firstWhiteSide = p.whiteSide;
      }
    } else if (ev.eventType === "SET_PLAYERS") {
      if (Array.isArray(p.sideAIds)) {
        sideAIds = p.sideAIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
      }
      if (Array.isArray(p.sideBIds)) {
        sideBIds = p.sideBIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
      }
    } else if (ev.eventType === "BOARD_RESULT") {
      const winner = (p.side as Side) ?? "A";
      const coins = Math.max(0, Math.min(9, Number(p.points ?? 1)));
      const queenCovered = Boolean(p.queenCovered);
      const scoreBefore = winner === "A" ? pointsA : pointsB;
      const queenIgnoredAt22 = queenCovered && scoreBefore >= 22;
      const effectiveQueenBonus = queenCovered && scoreBefore < 22 ? 3 : 0;
      const total = coins + effectiveQueenBonus;
      const boardNumber = boards.length + 1;
      const whiteSide: Side =
        boardNumber % 2 === 1 ? firstWhiteSide : firstWhiteSide === "A" ? "B" : "A";

      if (winner === "A") pointsA += total;
      else pointsB += total;

      boards.push({
        boardNumber,
        winner,
        coins,
        points: total,
        queenCovered,
        effectiveQueenBonus,
        queenIgnoredAt22,
        whiteSide,
      });
    } else if (ev.eventType === "FOUL") {
      const side = (p.side as Side) ?? "A";
      const deductPoint = Boolean(p.deductPoint);
      if (deductPoint) {
        if (side === "A") pointsA = Math.max(0, pointsA - 1);
        else pointsB = Math.max(0, pointsB - 1);
      }
      fouls.push({
        boardNumber: boards.length + 1,
        side,
        foulType: typeof p.foulType === "string" && p.foulType ? p.foulType : "DUE_COIN",
        pointsDeducted: deductPoint ? 1 : 0,
      });
    }
  }

  const teamAShort = config.teamAShort ?? "PLAYER A";
  const teamBShort = config.teamBShort ?? "PLAYER B";
  const isTiedAfter8 = boards.length === 8 && pointsA === pointsB;
  const maxBoards = isTiedAfter8 || boards.length >= 9 ? 9 : 8;
  const nextBoard = boards.length + 1;
  const currentWhiteSide: Side =
    nextBoard % 2 === 1 ? firstWhiteSide : firstWhiteSide === "A" ? "B" : "A";

  const isMatchDecided =
    pointsA >= 25 ||
    pointsB >= 25 ||
    (boards.length >= 8 && pointsA !== pointsB);

  const suggestedWinnerSide: Side | null = isMatchDecided
    ? pointsA > pointsB
      ? "A"
      : "B"
    : null;

  const periodLabel = isTiedAfter8
    ? "Tie-Breaker Board 9"
    : `Board ${Math.min(nextBoard, maxBoards)} of ${maxBoards} • First to 25`;

  return {
    sportId: "carrom",
    summaryText: `${teamAShort} ${pointsA} - ${pointsB} ${teamBShort}`,
    teamAScoreLabel: String(pointsA),
    teamBScoreLabel: String(pointsB),
    teamANumeric: pointsA,
    teamBNumeric: pointsB,
    periodLabel,
    clock: resolveClockState(active, config),
    suggestedWinnerSide,
    isMatchDecided,
    activeEventCount: active.length,
    detail: {
      boards,
      fouls,
      pointsA,
      pointsB,
      firstWhiteSide,
      currentWhiteSide,
      maxBoards,
      isTiedAfter8,
      sideAIds,
      sideBIds,
    },
  };
}

export function reduceChess(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);
  let scoreA = 0;
  let scoreB = 0;
  let termination: string | null = null;
  const moves: Array<{ moveNo: number; side: Side; san: string }> = [];

  for (const ev of active) {
    const p = ev.payloadJson;
    if (ev.eventType === "MOVE") {
      moves.push({
        moveNo: Math.floor(moves.length / 2) + 1,
        side: (p.side as Side) ?? (moves.length % 2 === 0 ? "A" : "B"),
        san: String(p.san ?? ""),
      });
    } else if (ev.eventType === "RESULT") {
      const res = String(p.result ?? "1/2-1/2");
      termination = String(p.termination ?? "COMPLETED");
      if (res === "1-0") {
        scoreA = 1;
        scoreB = 0;
      } else if (res === "0-1") {
        scoreA = 0;
        scoreB = 1;
      } else {
        scoreA = 0.5;
        scoreB = 0.5;
      }
    }
  }

  const teamAShort = config.teamAShort ?? "WHITE";
  const teamBShort = config.teamBShort ?? "BLACK";
  const scoreLabel = termination ? `${scoreA} - ${scoreB} (${termination})` : `Move ${Math.floor(moves.length / 2) + 1}`;

  return {
    sportId: "chess",
    summaryText: `${teamAShort} vs ${teamBShort} • ${scoreLabel}`,
    teamAScoreLabel: String(scoreA),
    teamBScoreLabel: String(scoreB),
    teamANumeric: scoreA,
    teamBNumeric: scoreB,
    periodLabel: termination ? `Finished: ${termination}` : `In Progress (Ply ${moves.length})`,
    clock: resolveClockState(active, config),
    suggestedWinnerSide:
      termination === null ? null : scoreA > scoreB ? "A" : scoreB > scoreA ? "B" : "DRAW",
    activeEventCount: active.length,
    detail: { moves, termination, scoreA, scoreB },
  };
}
