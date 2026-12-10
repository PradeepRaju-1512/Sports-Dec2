import { Chess } from "chess.js";
import type {
  DerivedMatchState,
  MatchEventRecord,
  MatchReducerConfig,
  Side,
} from "../types.ts";
import { resolveClockState } from "../types.ts";

export type ChessTrackingMode = "LIVE_BOARD" | "RESULT_ONLY";
export type ChessResult = "1-0" | "0-1" | "0.5-0.5";

export interface ChessMoveRecord {
  ply: number;
  san: string;
  from: string;
  to: string;
  fen: string;
  remainingMs?: number | null;
}

export interface ChessBoardState {
  boardNo: number;
  isArmageddon: boolean;
  whiteSide: Side;
  whitePlayerId: number | null;
  blackPlayerId: number | null;
  timeControl: string;
  mode: ChessTrackingMode;
  fen: string;
  moves: ChessMoveRecord[];
  lastMove: { from: string; to: string } | null;
  illegalW: number;
  illegalB: number;
  bonusSecondsW: number;
  bonusSecondsB: number;
  result: ChessResult | null;
  reason: string | null;
  inCheck: boolean;
  isCheckmate: boolean;
  isStalemate: boolean;
  isThreefoldRepetition: boolean;
  isInsufficientMaterial: boolean;
  isDraw50: boolean;
}

export interface ChessFixtureDetail {
  boards: ChessBoardState[];
  scoreA: number;
  scoreB: number;
  finishedBoards: number;
  totalBoards: number;
  isFixtureTied: boolean;
  tieBreakWinnerSide: Side | null;
  tieBreakSummary: string | null;
  hasArmageddon: boolean;
}

export const INITIAL_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function createDefaultBoard(
  boardNo: number,
  config: MatchReducerConfig,
  isArmageddon = false
): ChessBoardState {
  const whiteSide: Side = boardNo % 2 === 1 ? "A" : "B";
  const lineupA = Array.isArray(config.lineupA) ? config.lineupA : [];
  const lineupB = Array.isArray(config.lineupB) ? config.lineupB : [];
  const idx = boardNo - 1;
  const whitePlayerId =
    whiteSide === "A" ? lineupA[idx] ?? null : lineupB[idx] ?? null;
  const blackPlayerId =
    whiteSide === "A" ? lineupB[idx] ?? null : lineupA[idx] ?? null;

  return {
    boardNo,
    isArmageddon,
    whiteSide,
    whitePlayerId,
    blackPlayerId,
    timeControl: isArmageddon ? "Armageddon (5m vs 4m)" : "Rapid 15+10",
    mode: "LIVE_BOARD",
    fen: INITIAL_FEN,
    moves: [],
    lastMove: null,
    illegalW: 0,
    illegalB: 0,
    bonusSecondsW: 0,
    bonusSecondsB: 0,
    result: null,
    reason: null,
    inCheck: false,
    isCheckmate: false,
    isStalemate: false,
    isThreefoldRepetition: false,
    isInsufficientMaterial: false,
    isDraw50: false,
  };
}

function syncChessFlags(board: ChessBoardState) {
  try {
    const game = new Chess(board.fen);
    board.inCheck = game.inCheck();
    board.isCheckmate = game.isCheckmate();
    board.isStalemate = game.isStalemate();
    board.isThreefoldRepetition = game.isThreefoldRepetition();
    board.isInsufficientMaterial = game.isInsufficientMaterial();
    board.isDraw50 = game.isDraw() && !board.isStalemate && !board.isInsufficientMaterial && !board.isThreefoldRepetition;
  } catch {
    board.inCheck = false;
    board.isCheckmate = false;
    board.isStalemate = false;
    board.isThreefoldRepetition = false;
    board.isInsufficientMaterial = false;
    board.isDraw50 = false;
  }
}

export function createInitialChessState(config: MatchReducerConfig = {}): ChessFixtureDetail {
  const boards = [1, 2, 3, 4].map((n) => createDefaultBoard(n, config));
  return {
    boards,
    scoreA: 0,
    scoreB: 0,
    finishedBoards: 0,
    totalBoards: boards.length,
    isFixtureTied: false,
    tieBreakWinnerSide: null,
    tieBreakSummary: null,
    hasArmageddon: false,
  };
}

export function foldEvents(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): ChessFixtureDetail {
  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);
  const boardMap = new Map<number, ChessBoardState>();
  for (let i = 1; i <= 4; i++) {
    boardMap.set(i, createDefaultBoard(i, config));
  }

  const getBoard = (no: number) => {
    const bNo = Math.max(1, Number(no || 1));
    let existing = boardMap.get(bNo);
    if (!existing) {
      existing = createDefaultBoard(bNo, config);
      boardMap.set(bNo, existing);
    }
    return existing;
  };

  for (const ev of active) {
    const p = ev.payloadJson ?? {};
    const boardNo = Number(p.board_no ?? p.boardNo ?? 1);

    switch (ev.eventType) {
      case "BOARD_INITIALIZED": {
        const b = getBoard(boardNo);
        if (p.white_player_id !== undefined) b.whitePlayerId = Number(p.white_player_id) || null;
        if (p.black_player_id !== undefined) b.blackPlayerId = Number(p.black_player_id) || null;
        if (p.white_side === "A" || p.white_side === "B") b.whiteSide = p.white_side;
        if (typeof p.time_control === "string" && p.time_control) b.timeControl = p.time_control;
        if (typeof p.starting_fen === "string" && p.starting_fen) {
          b.fen = p.starting_fen;
          b.moves = [];
          b.lastMove = null;
        }
        break;
      }
      case "ARMAGEDDON_SPAWNED": {
        const armageddonBoardNo = p.board_no != null || p.boardNo != null ? boardNo : 5;
        const b = createDefaultBoard(armageddonBoardNo, config, true);
        if (p.white_side === "A" || p.white_side === "B") b.whiteSide = p.white_side;
        if (p.white_player_id) b.whitePlayerId = Number(p.white_player_id);
        if (p.black_player_id) b.blackPlayerId = Number(p.black_player_id);
        boardMap.set(b.boardNo, b);
        break;
      }
      case "MOVE_PLAYED": {
        const b = getBoard(boardNo);
        const fen = typeof p.fen === "string" ? p.fen : "";
        const san = String(p.san ?? "");
        const from = String(p.from ?? "");
        const to = String(p.to ?? "");
        const ply = Number(p.ply ?? b.moves.length + 1);
        let nextFen = fen;
        if (!nextFen && san) {
          try {
            const g = new Chess(b.fen);
            const m = g.move(san);
            nextFen = g.fen();
            b.moves.push({ ply, san: m.san, from: m.from, to: m.to, fen: nextFen, remainingMs: p.remainingMs ? Number(p.remainingMs) : null });
            b.lastMove = { from: m.from, to: m.to };
            b.fen = nextFen;
            break;
          } catch {
            // fallback
          }
        }
        if (nextFen) {
          b.fen = nextFen;
          b.moves.push({
            ply,
            san,
            from,
            to,
            fen: nextFen,
            remainingMs: p.remainingMs ? Number(p.remainingMs) : null,
          });
          if (from && to) b.lastMove = { from, to };
        }
        break;
      }
      case "MOVE": {
        // Legacy single-board move support
        const b = getBoard(1);
        const san = String(p.san ?? "");
        try {
          const g = new Chess(b.fen);
          const m = g.move(san);
          const nextFen = g.fen();
          b.fen = nextFen;
          b.moves.push({ ply: b.moves.length + 1, san: m.san, from: m.from, to: m.to, fen: nextFen });
          b.lastMove = { from: m.from, to: m.to };
        } catch {
          b.moves.push({ ply: b.moves.length + 1, san, from: "", to: "", fen: b.fen });
        }
        break;
      }
      case "MOVE_UNDONE": {
        const b = getBoard(boardNo);
        const targetPly = Math.max(0, Number(p.reverted_to_ply ?? b.moves.length - 1));
        b.moves = b.moves.slice(0, targetPly);
        const prev = b.moves[b.moves.length - 1];
        b.fen = typeof p.fen === "string" && p.fen ? p.fen : prev?.fen ?? INITIAL_FEN;
        b.lastMove = prev && prev.from && prev.to ? { from: prev.from, to: prev.to } : null;
        break;
      }
      case "POSITION_SYNCED": {
        const b = getBoard(boardNo);
        if (typeof p.fen === "string" && p.fen) {
          b.fen = p.fen;
          b.lastMove = null;
        }
        break;
      }
      case "ILLEGAL_MOVE_LOGGED": {
        const b = getBoard(boardNo);
        const color = p.player_color === "b" ? "b" : "w";
        const bonus = Number(p.bonus_seconds ?? 0);
        if (color === "w") {
          b.illegalW = Math.min(2, Number(p.count ?? b.illegalW + 1));
          if (bonus > 0) b.bonusSecondsB += bonus;
        } else {
          b.illegalB = Math.min(2, Number(p.count ?? b.illegalB + 1));
          if (bonus > 0) b.bonusSecondsW += bonus;
        }
        break;
      }
      case "CLOCK_BONUS": {
        const b = getBoard(boardNo);
        const color = p.player_color === "b" ? "b" : "w";
        const bonus = Number(p.bonus_seconds ?? 120);
        if (color === "w") b.bonusSecondsW += bonus;
        else b.bonusSecondsB += bonus;
        break;
      }
      case "TIME_CONTROL_SET": {
        const b = getBoard(boardNo);
        if (typeof p.time_control === "string" && p.time_control) {
          b.timeControl = p.time_control;
        }
        break;
      }
      case "MODE_SWITCHED": {
        const b = getBoard(boardNo);
        b.mode = p.mode === "RESULT_ONLY" ? "RESULT_ONLY" : "LIVE_BOARD";
        break;
      }
      case "BOARD_FINISHED": {
        const b = getBoard(boardNo);
        const r = String(p.result ?? "0.5-0.5");
        b.result = r === "1-0" || r === "0-1" || r === "0.5-0.5" ? r : "0.5-0.5";
        b.reason = String(p.reason ?? "Completed");
        break;
      }
      case "RESULT": {
        // Legacy single-board result support
        const b = getBoard(1);
        const r = String(p.result ?? "1/2-1/2");
        b.result = r === "1-0" ? "1-0" : r === "0-1" ? "0-1" : "0.5-0.5";
        b.reason = String(p.termination ?? "COMPLETED");
        break;
      }
      default:
        break;
    }
  }

  const boards = Array.from(boardMap.values()).sort((a, b) => a.boardNo - b.boardNo);
  let scoreA = 0;
  let scoreB = 0;
  let finishedBoards = 0;
  let weightedA = 0;
  let weightedB = 0;

  for (const b of boards) {
    syncChessFlags(b);
    if (b.result) {
      finishedBoards += 1;
      let wPts = 0.5;
      let bPts = 0.5;
      if (b.result === "1-0") {
        wPts = 1;
        bPts = 0;
      } else if (b.result === "0-1") {
        wPts = 0;
        bPts = 1;
      } else if (b.isArmageddon) {
        // Armageddon draw = Black wins
        wPts = 0;
        bPts = 1;
      }
      const ptsA = b.whiteSide === "A" ? wPts : bPts;
      const ptsB = b.whiteSide === "A" ? bPts : wPts;
      scoreA += ptsA;
      scoreB += ptsB;
      if (!b.isArmageddon) {
        const weight = Math.max(1, 5 - b.boardNo);
        weightedA += ptsA * weight;
        weightedB += ptsB * weight;
      }
    }
  }

  const hasArmageddon = boards.some((b) => b.isArmageddon);
  const mainBoards = boards.filter((b) => !b.isArmageddon);
  const allMainFinished = mainBoards.every((b) => b.result !== null);
  const isFixtureTied = allMainFinished && scoreA === scoreB && !hasArmageddon;
  const tieBreakWinnerSide: Side | null =
    isFixtureTied && weightedA !== weightedB ? (weightedA > weightedB ? "A" : "B") : null;
  const tieBreakSummary = isFixtureTied
    ? tieBreakWinnerSide
      ? `Board-Count Tiebreak (${weightedA.toFixed(1)} vs ${weightedB.toFixed(1)}) favors Team ${tieBreakWinnerSide}`
      : `Board-Count Tiebreak Deadlocked (${weightedA.toFixed(1)} vs ${weightedB.toFixed(1)}) — Armageddon Ready`
    : null;

  return {
    boards,
    scoreA,
    scoreB,
    finishedBoards,
    totalBoards: boards.length,
    isFixtureTied,
    tieBreakWinnerSide,
    tieBreakSummary,
    hasArmageddon,
  };
}

export function reduceChess(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  const detail = foldEvents(events, config);
  const activeCount = events.filter((e) => !e.voided).length;
  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";

  let suggestedWinnerSide: Side | "DRAW" | null = null;
  if (detail.finishedBoards === detail.totalBoards && detail.totalBoards > 0) {
    if (detail.scoreA > detail.scoreB) suggestedWinnerSide = "A";
    else if (detail.scoreB > detail.scoreA) suggestedWinnerSide = "B";
    else if (detail.tieBreakWinnerSide) suggestedWinnerSide = detail.tieBreakWinnerSide;
    else suggestedWinnerSide = "DRAW";
  } else if (detail.boards.length === 4 && detail.finishedBoards === 1 && events.some((e) => !e.voided && e.eventType === "RESULT")) {
    // Legacy single-game RESULT event
    if (detail.scoreA > detail.scoreB) suggestedWinnerSide = "A";
    else if (detail.scoreB > detail.scoreA) suggestedWinnerSide = "B";
    else suggestedWinnerSide = "DRAW";
  }

  return {
    sportId: "chess",
    summaryText: `${teamAShort} ${detail.scoreA} - ${detail.scoreB} ${teamBShort} (${detail.finishedBoards}/${detail.totalBoards} Boards)`,
    teamAScoreLabel: String(detail.scoreA),
    teamBScoreLabel: String(detail.scoreB),
    teamANumeric: detail.scoreA,
    teamBNumeric: detail.scoreB,
    periodLabel: `${detail.finishedBoards}/${detail.totalBoards} Boards Finished`,
    clock: resolveClockState(events.filter((e) => !e.voided), config),
    suggestedWinnerSide,
    isMatchDecided: suggestedWinnerSide !== null,
    activeEventCount: activeCount,
    detail: detail as unknown as Record<string, unknown>,
  };
}
