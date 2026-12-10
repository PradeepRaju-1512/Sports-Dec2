import type {
  DerivedMatchState,
  MatchEventRecord,
  MatchReducerConfig,
  Side,
} from "../types.ts";
import { formatClockMs } from "../types.ts";

export type KhoKhoDismissalMethod =
  | "TOUCH"
  | "DIVE"
  | "POLE_DIVE"
  | "OUT_OF_FIELD"
  | "LATE_ENTRY"
  | "SELF_OUT";

export type KhoKhoFoulType =
  | "EARLY_GET_UP"
  | "WRONG_DIRECTION"
  | "LINE_CUT"
  | "TOUCHING_SITTING_CHASER"
  | "WRONG_KHO";

export interface KhoKhoDismissalRecord {
  seq: number;
  innings: 1 | 2;
  turn: number;
  side: Side;
  method: string;
  defenderId?: number;
  chaserId?: number;
  survivalMs: number;
  turnClockLabel: string;
}

export interface KhoKhoFoulRecord {
  seq: number;
  turn: number;
  side: Side;
  foulType: KhoKhoFoulType;
  chaserId?: number;
}

export interface KhoKhoSanctionRecord {
  seq: number;
  turn: number;
  side: Side;
  card: "YELLOW" | "RED";
  playerId?: number;
}

export interface KhoKhoTurnClock {
  running: boolean;
  anchorEpochMs: number | null;
  elapsedMs: number;
  durationMs: number;
}

export interface KhoKhoRestClock {
  active: boolean;
  anchorEpochMs: number | null;
  durationMs: number;
  label: string;
}

export interface KhoKhoDetail {
  turnMinutes: 9 | 7;
  maxSubs: number;
  innings: 1 | 2;
  turn: number;
  tossWinnerSide: Side | null;
  firstChasingSide: Side;
  chasingSide: Side;
  defendingSide: Side;
  turnLocked: boolean;
  turnClock: KhoKhoTurnClock;
  restClock: KhoKhoRestClock;
  activeBatch: number[];
  nextBatch: number[];
  active9Chasers: number[];
  activeAttackerId: number | null;
  subsUsedA: number;
  subsUsedB: number;
  dismissals: KhoKhoDismissalRecord[];
  fouls: KhoKhoFoulRecord[];
  sanctions: KhoKhoSanctionRecord[];
  expelledIds: number[];
}

export function computeKhoKhoRemainingMs(
  turnClock: KhoKhoTurnClock,
  nowMs: number = Date.now()
): number {
  const runningDelta =
    turnClock.running && turnClock.anchorEpochMs !== null
      ? Math.max(0, nowMs - turnClock.anchorEpochMs)
      : 0;
  const totalElapsed = turnClock.elapsedMs + runningDelta;
  return Math.max(0, turnClock.durationMs - totalElapsed);
}

export function computeKhoKhoRestRemainingMs(
  restClock: KhoKhoRestClock,
  nowMs: number = Date.now()
): number {
  if (!restClock.active || restClock.anchorEpochMs === null) return 0;
  return Math.max(0, restClock.durationMs - Math.max(0, nowMs - restClock.anchorEpochMs));
}

export function reduceKhoKho(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);

  let turnMinutes: 9 | 7 = 9;
  let maxSubs = 5;
  let tossWinnerSide: Side | null = null;
  let firstChasingSide: Side = "A";
  let turn = 1;
  let chasingSide: Side = "A";
  let scoreA = 0;
  let scoreB = 0;
  let turnLocked = false;

  let turnClock: KhoKhoTurnClock = {
    running: false,
    anchorEpochMs: null,
    elapsedMs: 0,
    durationMs: 9 * 60 * 1000,
  };
  let restClock: KhoKhoRestClock = {
    active: false,
    anchorEpochMs: null,
    durationMs: 0,
    label: "",
  };

  let batchEnteredElapsedMs = 0;
  const rosterA = Array.isArray(config.lineupA) ? [...config.lineupA] : [];
  const rosterB = Array.isArray(config.lineupB) ? [...config.lineupB] : [];

  let activeBatch: number[] = rosterB.slice(0, 3);
  let nextBatch: number[] = rosterB.slice(3, 6);
  let reserveQueue: number[] = rosterB.slice(6);
  let active9Chasers: number[] = rosterA.slice(0, 9);
  let activeAttackerId: number | null = active9Chasers[0] ?? null;

  let subsUsedA = 0;
  let subsUsedB = 0;
  const dismissals: KhoKhoDismissalRecord[] = [];
  const fouls: KhoKhoFoulRecord[] = [];
  const sanctions: KhoKhoSanctionRecord[] = [];
  const expelledIds = new Set<number>();

  const resetBatchesForSide = (defSide: Side) => {
    const defRoster = defSide === "A" ? rosterA : rosterB;
    const chsRoster = defSide === "A" ? rosterB : rosterA;
    activeBatch = defRoster.slice(0, 3);
    nextBatch = defRoster.slice(3, 6);
    reserveQueue = defRoster.slice(6);
    active9Chasers = chsRoster.slice(0, 9);
    activeAttackerId = active9Chasers[0] ?? null;
    batchEnteredElapsedMs = 0;
  };

  for (const ev of active) {
    const p = ev.payloadJson ?? {};
    const t =
      typeof ev.occurredAt === "number"
        ? ev.occurredAt
        : new Date(ev.occurredAt).getTime();

    switch (ev.eventType) {
      case "SET_FORMAT": {
        const mins = Number(p.turnMinutes);
        if (mins === 7 || mins === 9) {
          turnMinutes = mins;
          turnClock.durationMs = mins * 60 * 1000;
        }
        if (typeof p.maxSubs === "number" && p.maxSubs >= 1 && p.maxSubs <= 12) {
          maxSubs = p.maxSubs;
        }
        break;
      }
      case "SET_TOSS": {
        const first: Side = p.firstChasingSide === "B" ? "B" : "A";
        firstChasingSide = first;
        tossWinnerSide =
          p.tossWinnerSide === "A" || p.tossWinnerSide === "B"
            ? p.tossWinnerSide
            : null;
        if (turn === 1) {
          chasingSide = first;
          resetBatchesForSide(chasingSide === "A" ? "B" : "A");
        }
        break;
      }
      case "CLOCK_START": {
        if (!turnLocked && !turnClock.running) {
          turnClock.running = true;
          turnClock.anchorEpochMs = Number(p.anchorEpochMs ?? t);
          restClock = { active: false, anchorEpochMs: null, durationMs: 0, label: "" };
        }
        break;
      }
      case "CLOCK_PAUSE": {
        if (turnClock.running && turnClock.anchorEpochMs !== null) {
          turnClock.elapsedMs = Math.min(
            turnClock.durationMs,
            turnClock.elapsedMs + Math.max(0, t - turnClock.anchorEpochMs)
          );
        }
        turnClock.running = false;
        turnClock.anchorEpochMs = null;
        break;
      }
      case "CLOCK_NUDGE": {
        // deltaMs > 0 adds remaining time (reduces elapsedMs); deltaMs < 0 removes remaining time
        const deltaMs = Number(p.deltaMs ?? 0);
        if (turnClock.running && turnClock.anchorEpochMs !== null) {
          turnClock.elapsedMs = Math.min(
            turnClock.durationMs,
            turnClock.elapsedMs + Math.max(0, t - turnClock.anchorEpochMs)
          );
          turnClock.anchorEpochMs = t;
        }
        turnClock.elapsedMs = Math.max(
          0,
          Math.min(turnClock.durationMs, turnClock.elapsedMs - deltaMs)
        );
        break;
      }
      case "TURN_END": {
        if (turnClock.running && turnClock.anchorEpochMs !== null) {
          turnClock.elapsedMs = Math.min(
            turnClock.durationMs,
            turnClock.elapsedMs + Math.max(0, t - turnClock.anchorEpochMs)
          );
        }
        turnClock.running = false;
        turnClock.anchorEpochMs = null;
        turnLocked = true;
        if (turn < 4) {
          const isInningsBreak = turn === 2;
          restClock = {
            active: true,
            anchorEpochMs: Number(p.anchorEpochMs ?? t),
            durationMs: isInningsBreak ? 6 * 60 * 1000 : 3 * 60 * 1000,
            label: isInningsBreak ? "Innings Break (6:00)" : "Turn Break (3:00)",
          };
        }
        break;
      }
      case "TURN_SWITCH": {
        const nextTurn = Number(p.turn ?? Math.min(4, turn + 1));
        turn = Math.max(1, Math.min(4, nextTurn));
        if (p.chasingSide === "A" || p.chasingSide === "B") {
          chasingSide = p.chasingSide;
        } else {
          chasingSide =
            turn % 2 === 1
              ? firstChasingSide
              : firstChasingSide === "A"
              ? "B"
              : "A";
        }
        turnLocked = false;
        turnClock = {
          running: false,
          anchorEpochMs: null,
          elapsedMs: 0,
          durationMs: turnMinutes * 60 * 1000,
        };
        restClock = { active: false, anchorEpochMs: null, durationMs: 0, label: "" };
        resetBatchesForSide(chasingSide === "A" ? "B" : "A");
        break;
      }
      case "SET_DEFENDER_BATCHES": {
        if (Array.isArray(p.activeBatch)) {
          activeBatch = p.activeBatch.map(Number).filter((n) => n > 0).slice(0, 3);
        }
        if (Array.isArray(p.nextBatch)) {
          nextBatch = p.nextBatch.map(Number).filter((n) => n > 0).slice(0, 3);
        }
        break;
      }
      case "SET_CHASER_LINEUP": {
        if (Array.isArray(p.active9)) {
          active9Chasers = p.active9.map(Number).filter((n) => n > 0).slice(0, 9);
        }
        if (p.activeAttackerId) {
          activeAttackerId = Number(p.activeAttackerId);
        }
        break;
      }
      case "SET_ACTIVE_ATTACKER": {
        if (p.chaserId) activeAttackerId = Number(p.chaserId);
        break;
      }
      case "DISMISSAL": {
        const side: Side =
          p.side === "A" || p.side === "B" ? p.side : chasingSide;
        const pts = Number(p.points ?? 1);
        if (side === "A") scoreA += pts;
        else scoreB += pts;

        const currentElapsed =
          typeof p.elapsedMs === "number"
            ? p.elapsedMs
            : turnClock.elapsedMs +
              (turnClock.running && turnClock.anchorEpochMs !== null
                ? Math.max(0, t - turnClock.anchorEpochMs)
                : 0);
        const survivalMs = Math.max(0, currentElapsed - batchEnteredElapsedMs);
        const defenderId = p.defenderId ? Number(p.defenderId) : undefined;
        const chaserId = p.chaserId ? Number(p.chaserId) : activeAttackerId ?? undefined;
        const remainingAtDismissal = Math.max(0, turnClock.durationMs - currentElapsed);

        dismissals.push({
          seq: ev.seq,
          innings: turn <= 2 ? 1 : 2,
          turn,
          side,
          method: String(p.method ?? "TOUCH"),
          defenderId,
          chaserId,
          survivalMs,
          turnClockLabel:
            typeof p.turnClockLabel === "string"
              ? p.turnClockLabel
              : formatClockMs(remainingAtDismissal),
        });

        if (defenderId) {
          activeBatch = activeBatch.filter((id) => id !== defenderId);
          if (activeBatch.length === 0 && nextBatch.length > 0) {
            activeBatch = [...nextBatch];
            nextBatch = reserveQueue.slice(0, 3);
            reserveQueue = reserveQueue.slice(3);
            batchEnteredElapsedMs = currentElapsed;
          }
        }
        break;
      }
      case "FOUL": {
        fouls.push({
          seq: ev.seq,
          turn,
          side: p.side === "B" ? "B" : "A",
          foulType: (p.foulType as KhoKhoFoulType) ?? "EARLY_GET_UP",
          chaserId: p.chaserId ? Number(p.chaserId) : undefined,
        });
        break;
      }
      case "SANCTION": {
        const card = p.card === "RED" ? "RED" : "YELLOW";
        const playerId = p.playerId ? Number(p.playerId) : undefined;
        sanctions.push({
          seq: ev.seq,
          turn,
          side: p.side === "B" ? "B" : "A",
          card,
          playerId,
        });
        if (card === "RED" && playerId) {
          expelledIds.add(playerId);
        }
        break;
      }
      case "SUBSTITUTION": {
        const subSide: Side = p.side === "B" ? "B" : "A";
        const outId = Number(p.outPlayerId ?? 0);
        const inId = Number(p.inPlayerId ?? 0);
        if (subSide === "A") subsUsedA += 1;
        else subsUsedB += 1;

        if (outId && inId) {
          if (active9Chasers.includes(outId)) {
            active9Chasers = active9Chasers.map((id) => (id === outId ? inId : id));
            if (activeAttackerId === outId) activeAttackerId = inId;
          }
          if (nextBatch.includes(outId)) {
            nextBatch = nextBatch.map((id) => (id === outId ? inId : id));
          }
          if (activeBatch.includes(outId)) {
            activeBatch = activeBatch.map((id) => (id === outId ? inId : id));
          }
        }
        break;
      }
      default:
        break;
    }
  }

  const innings: 1 | 2 = turn <= 2 ? 1 : 2;
  const defendingSide: Side = chasingSide === "A" ? "B" : "A";
  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";

  const detail: KhoKhoDetail = {
    turnMinutes,
    maxSubs,
    innings,
    turn,
    tossWinnerSide,
    firstChasingSide,
    chasingSide,
    defendingSide,
    turnLocked,
    turnClock,
    restClock,
    activeBatch,
    nextBatch,
    active9Chasers,
    activeAttackerId,
    subsUsedA,
    subsUsedB,
    dismissals,
    fouls,
    sanctions,
    expelledIds: Array.from(expelledIds),
  };

  return {
    sportId: "kho_kho",
    summaryText: `${teamAShort} ${scoreA} - ${scoreB} ${teamBShort} (Inn ${innings} · Turn ${turn})`,
    teamAScoreLabel: String(scoreA),
    teamBScoreLabel: String(scoreB),
    teamANumeric: scoreA,
    teamBNumeric: scoreB,
    periodLabel: `Innings ${innings} · Turn ${turn}/4 • Chasing: ${chasingSide === "A" ? teamAShort : teamBShort}`,
    clock: {
      running: turnClock.running,
      anchorEpochMs: turnClock.anchorEpochMs,
      accumulatedMs: turnClock.elapsedMs,
    },
    suggestedWinnerSide: scoreA > scoreB ? "A" : scoreB > scoreA ? "B" : null,
    isMatchDecided: innings === 2 && turn >= 4 && turnLocked && scoreA !== scoreB,
    activeEventCount: active.length,
    detail: detail as unknown as Record<string, unknown>,
  };
}
