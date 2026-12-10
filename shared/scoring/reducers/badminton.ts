import type {
  DerivedMatchState,
  MatchEventRecord,
  MatchReducerConfig,
  Side,
} from "../types.ts";

export type BadmintonDiscipline = "SINGLES" | "DOUBLES";
export type BadmintonCardType = "YELLOW" | "RED" | "BLACK";

export interface BadmintonGameScore {
  gameNumber: number;
  a: number;
  b: number;
  winner: Side | null;
  confirmed: boolean;
}

export interface BadmintonDetail {
  discipline: BadmintonDiscipline;
  bestOfGames: 1 | 3;
  targetPoints: 21 | 15;
  maxCap: number | null;
  setsNeeded: number;
  games: BadmintonGameScore[];
  gamesWonA: number;
  gamesWonB: number;
  currentGameNumber: number;
  currentGame: BadmintonGameScore;
  servesFirst: Side;
  serverSide: Side;
  serverCourt: "RIGHT" | "LEFT";
  sidesSwapped: boolean;
  // [Right/Even playerId, Left/Odd playerId]
  courtA: [number, number];
  courtB: [number, number];
  activeServerPlayerId: number | null;
  activeReceiverPlayerId: number | null;
  gamePointSide: Side | null;
  matchPointSide: Side | null;
  pendingEndGameConfirm: boolean;
  midGameIntervalGame: number | null;
  deciderChangeEndsGame: number | null;
  shuttleCount: number;
  disqualifiedSide: Side | null;
  terminationReason: "RETIRED" | "WALKOVER" | "BLACK_CARD" | null;
}

export function reduceBadminton(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  let discipline: BadmintonDiscipline = "SINGLES";
  let bestOfGames: 1 | 3 = config.bestOfGames === 1 ? 1 : 3;
  let targetPoints: 21 | 15 = config.targetPoints === 15 ? 15 : 21;

  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);

  const rosterA = Array.isArray(config.lineupA) ? config.lineupA : [];
  const rosterB = Array.isArray(config.lineupB) ? config.lineupB : [];
  let courtA: [number, number] = [rosterA[0] ?? 1, rosterA[1] ?? 2];
  let courtB: [number, number] = [rosterB[0] ?? 11, rosterB[1] ?? 12];

  const games: BadmintonGameScore[] = [
    { gameNumber: 1, a: 0, b: 0, winner: null, confirmed: false },
  ];

  let servesFirst: Side = "A";
  let serverSide: Side = "A";
  let sidesSwapped = false;
  let shuttleCount = 0;
  let midGameIntervalGame: number | null = null;
  let deciderChangeEndsGame: number | null = null;
  const intervalTriggeredGames = new Set<number>();
  let deciderSwapped = false;
  let disqualifiedSide: Side | null = null;
  let terminationReason: "RETIRED" | "WALKOVER" | "BLACK_CARD" | null = null;
  let explicitWinner: Side | null = null;

  const awardRallyPoint = (side: Side) => {
    const setsNeeded = Math.ceil(bestOfGames / 2);
    const maxCap = targetPoints === 21 ? 30 : null;

    let current = games[games.length - 1];
    if (current.winner !== null) {
      const wonA = games.filter((g) => g.winner === "A").length;
      const wonB = games.filter((g) => g.winner === "B").length;
      if (wonA >= setsNeeded || wonB >= setsNeeded || games.length >= bestOfGames) {
        return;
      }
      current.confirmed = true;
      current = {
        gameNumber: games.length + 1,
        a: 0,
        b: 0,
        winner: null,
        confirmed: false,
      };
      games.push(current);
    }

    if (side === "A") current.a += 1;
    else current.b += 1;

    if (discipline === "DOUBLES") {
      if (side === serverSide) {
        if (side === "A") courtA = [courtA[1], courtA[0]];
        else courtB = [courtB[1], courtB[0]];
      } else {
        serverSide = side;
      }
    } else {
      serverSide = side;
    }

    // 11-point mid-game interval & deciding Game 3 Change Ends
    const maxPts = Math.max(current.a, current.b);
    if (maxPts === 11 && !intervalTriggeredGames.has(current.gameNumber)) {
      intervalTriggeredGames.add(current.gameNumber);
      midGameIntervalGame = current.gameNumber;
      if (bestOfGames === 3 && current.gameNumber === 3 && !deciderSwapped) {
        deciderSwapped = true;
        sidesSwapped = !sidesSwapped;
        deciderChangeEndsGame = current.gameNumber;
      }
    }

    const lead = Math.abs(current.a - current.b);
    const hitCap = maxCap !== null && maxPts >= maxCap;
    const wonNormally = maxPts >= targetPoints && lead >= 2;
    if (hitCap || wonNormally) {
      current.winner = current.a > current.b ? "A" : "B";
    }
  };

  for (const ev of active) {
    const p = ev.payloadJson ?? {};
    const side: Side = p.side === "B" ? "B" : "A";

    switch (ev.eventType) {
      case "SET_FORMAT": {
        if (p.discipline === "SINGLES" || p.discipline === "DOUBLES") {
          discipline = p.discipline;
        }
        if (p.bestOfGames === 1 || p.bestOfGames === 3) {
          bestOfGames = p.bestOfGames;
        }
        if (p.targetPoints === 21 || p.targetPoints === 15) {
          targetPoints = p.targetPoints;
        }
        break;
      }
      case "SET_TOSS": {
        const first: Side = p.servesFirst === "B" ? "B" : "A";
        servesFirst = first;
        if (games.length === 1 && games[0].a === 0 && games[0].b === 0) {
          serverSide = first;
        }
        if (typeof p.sidesSwapped === "boolean") {
          sidesSwapped = p.sidesSwapped;
        }
        break;
      }
      case "SET_COURT_POSITIONS": {
        const rightId = Number(p.rightId ?? 0);
        const leftId = Number(p.leftId ?? 0);
        if (rightId && leftId) {
          if (side === "A") courtA = [rightId, leftId];
          else courtB = [rightId, leftId];
        }
        break;
      }
      case "SET_SERVER": {
        serverSide = side;
        break;
      }
      case "SWAP_SIDES": {
        sidesSwapped = !sidesSwapped;
        break;
      }
      case "POINT": {
        awardRallyPoint(side);
        break;
      }
      case "END_GAME": {
        const setsNeeded = Math.ceil(bestOfGames / 2);
        const current = games[games.length - 1];
        if (current.winner !== null && !current.confirmed) {
          current.confirmed = true;
          sidesSwapped = !sidesSwapped;
          serverSide = current.winner;
          const wonA = games.filter((g) => g.winner === "A").length;
          const wonB = games.filter((g) => g.winner === "B").length;
          if (wonA < setsNeeded && wonB < setsNeeded && games.length < bestOfGames) {
            games.push({
              gameNumber: games.length + 1,
              a: 0,
              b: 0,
              winner: null,
              confirmed: false,
            });
          }
        }
        break;
      }
      case "SHUTTLE_CHANGE": {
        shuttleCount += 1;
        break;
      }
      case "CARD":
      case "SANCTION": {
        const card = String(p.card ?? "YELLOW") as BadmintonCardType;
        const opp: Side = side === "A" ? "B" : "A";
        if (card === "RED") {
          awardRallyPoint(opp);
        } else if (card === "BLACK") {
          disqualifiedSide = side;
          terminationReason = "BLACK_CARD";
          explicitWinner = opp;
        }
        break;
      }
      case "MATCH_END": {
        const winnerSide: Side = p.winnerSide === "B" ? "B" : "A";
        explicitWinner = winnerSide;
        terminationReason = p.reason === "WALKOVER" ? "WALKOVER" : "RETIRED";
        break;
      }
      default:
        break;
    }
  }

  const setsNeeded = Math.ceil(bestOfGames / 2);
  const gamesWonA = games.filter((g) => g.winner === "A").length;
  const gamesWonB = games.filter((g) => g.winner === "B").length;
  const currentGame = games[games.length - 1];
  const maxCap = targetPoints === 21 ? 30 : null;

  const serverScore = serverSide === "A" ? currentGame.a : currentGame.b;
  const serverCourt: "RIGHT" | "LEFT" = serverScore % 2 === 0 ? "RIGHT" : "LEFT";
  const courtIdx = serverCourt === "RIGHT" ? 0 : 1;
  const activeServerPlayerId =
    discipline === "DOUBLES"
      ? (serverSide === "A" ? courtA[courtIdx] : courtB[courtIdx])
      : (serverSide === "A" ? courtA[0] : courtB[0]);
  const activeReceiverPlayerId =
    discipline === "DOUBLES"
      ? (serverSide === "A" ? courtB[courtIdx] : courtA[courtIdx])
      : (serverSide === "A" ? courtB[0] : courtA[0]);

  let gamePointSide: Side | null = null;
  let matchPointSide: Side | null = null;
  if (currentGame.winner === null) {
    const aAtGP =
      (currentGame.a >= targetPoints - 1 && currentGame.a > currentGame.b) ||
      (maxCap !== null && currentGame.a === maxCap - 1 && currentGame.b === maxCap - 1);
    const bAtGP =
      (currentGame.b >= targetPoints - 1 && currentGame.b > currentGame.a) ||
      (maxCap !== null && currentGame.a === maxCap - 1 && currentGame.b === maxCap - 1);

    if (aAtGP && !bAtGP) {
      gamePointSide = "A";
      if (gamesWonA + 1 >= setsNeeded) matchPointSide = "A";
    } else if (bAtGP && !aAtGP) {
      gamePointSide = "B";
      if (gamesWonB + 1 >= setsNeeded) matchPointSide = "B";
    } else if (aAtGP && bAtGP) {
      gamePointSide = serverSide;
    }
  }

  const pendingEndGameConfirm = currentGame.winner !== null && !currentGame.confirmed;

  let suggestedWinnerSide: Side | null = explicitWinner;
  if (!suggestedWinnerSide) {
    if (gamesWonA >= setsNeeded) suggestedWinnerSide = "A";
    else if (gamesWonB >= setsNeeded) suggestedWinnerSide = "B";
  }

  const gameScoresText = games.map((g) => `${g.a}-${g.b}`).join(", ");
  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";

  const detail: BadmintonDetail = {
    discipline,
    bestOfGames,
    targetPoints,
    maxCap,
    setsNeeded,
    games,
    gamesWonA,
    gamesWonB,
    currentGameNumber: currentGame.gameNumber,
    currentGame,
    servesFirst,
    serverSide,
    serverCourt,
    sidesSwapped,
    courtA,
    courtB,
    activeServerPlayerId,
    activeReceiverPlayerId,
    gamePointSide,
    matchPointSide,
    pendingEndGameConfirm,
    midGameIntervalGame,
    deciderChangeEndsGame,
    shuttleCount,
    disqualifiedSide,
    terminationReason,
  };

  return {
    sportId: "badminton",
    summaryText: `${teamAShort} ${gamesWonA}-${gamesWonB} ${teamBShort} (${gameScoresText})`,
    teamAScoreLabel: `${gamesWonA} games (${currentGame.a})`,
    teamBScoreLabel: `${gamesWonB} games (${currentGame.b})`,
    teamANumeric: gamesWonA,
    teamBNumeric: gamesWonB,
    periodLabel: `Game ${currentGame.gameNumber} of ${bestOfGames}`,
    clock: { running: false, anchorEpochMs: null, accumulatedMs: 0 },
    suggestedWinnerSide,
    isMatchDecided:
      explicitWinner !== null ||
      (!pendingEndGameConfirm && (gamesWonA >= setsNeeded || gamesWonB >= setsNeeded)),
    activeEventCount: active.length,
    detail: detail as unknown as Record<string, unknown>,
  };
}
