import type {
  DerivedMatchState,
  MatchEventRecord,
  MatchReducerConfig,
  Side,
} from "../types.ts";

export type TTDiscipline = "SINGLES" | "DOUBLES";
export type TTCardType = "YELLOW" | "YR_1" | "YR_2" | "RED";
export type TTPointTag = "SERVICE_FAULT" | "EDGE" | "DOUBLE_BOUNCE";

export interface TTGameScore {
  gameNumber: number;
  a: number;
  b: number;
  winner: Side | null;
  confirmed: boolean;
  firstServerSide: Side;
}

export interface TTDetail {
  discipline: TTDiscipline;
  bestOfGames: 5 | 7;
  targetPoints: number;
  gamesNeeded: number;
  games: TTGameScore[];
  gamesWonA: number;
  gamesWonB: number;
  currentGameNumber: number;
  currentGame: TTGameScore;
  servesFirstMatch: Side;
  serverSide: Side;
  serveNumberInTurn: 1 | 2;
  serveTotalInTurn: 1 | 2;
  inDeuce: boolean;
  expediteActive: boolean;
  expediteShots: number;
  sidesSwapped: boolean;
  deciderChangeEndsGame: number | null;
  gamePointSide: Side | null;
  matchPointSide: Side | null;
  pendingEndGameConfirm: boolean;
  timeoutUsedA: boolean;
  timeoutUsedB: boolean;
  pairA: [number, number];
  pairB: [number, number];
  activeServerPlayerId: number | null;
  activeReceiverPlayerId: number | null;
  disqualifiedSide: Side | null;
}

export function reduceTableTennis(
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  let discipline: TTDiscipline = "SINGLES";
  let bestOfGames: 5 | 7 = config.bestOfGames === 7 ? 7 : 5;
  const targetPoints = config.targetPoints ?? 11;

  const active = events.filter((e) => !e.voided).sort((a, b) => a.seq - b.seq);

  const rosterA = Array.isArray(config.lineupA) ? config.lineupA : [];
  const rosterB = Array.isArray(config.lineupB) ? config.lineupB : [];
  let pairA: [number, number] = [rosterA[0] ?? 1, rosterA[1] ?? 2];
  let pairB: [number, number] = [rosterB[0] ?? 11, rosterB[1] ?? 12];

  let servesFirstMatch: Side = "A";
  let sidesSwapped = false;
  let expediteActive = false;
  let expediteShots = 0;
  let timeoutUsedA = false;
  let timeoutUsedB = false;
  let deciderChangeEndsGame: number | null = null;
  let deciderSwapped = false;
  let disqualifiedSide: Side | null = null;

  const games: TTGameScore[] = [
    { gameNumber: 1, a: 0, b: 0, winner: null, confirmed: false, firstServerSide: "A" },
  ];

  const awardPoint = (side: Side) => {
    const gamesNeeded = Math.ceil(bestOfGames / 2);
    let current = games[games.length - 1];
    if (current.winner !== null) {
      const wonA = games.filter((g) => g.winner === "A").length;
      const wonB = games.filter((g) => g.winner === "B").length;
      if (wonA >= gamesNeeded || wonB >= gamesNeeded || games.length >= bestOfGames) {
        return;
      }
      current.confirmed = true;
      const nextFirst: Side = current.firstServerSide === "A" ? "B" : "A";
      current = {
        gameNumber: games.length + 1,
        a: 0,
        b: 0,
        winner: null,
        confirmed: false,
        firstServerSide: nextFirst,
      };
      games.push(current);
    }

    if (side === "A") current.a += 1;
    else current.b += 1;
    expediteShots = 0;

    if (
      current.gameNumber === bestOfGames &&
      !deciderSwapped &&
      Math.max(current.a, current.b) === 5
    ) {
      deciderSwapped = true;
      sidesSwapped = !sidesSwapped;
      deciderChangeEndsGame = current.gameNumber;
    }

    const maxScore = Math.max(current.a, current.b);
    const lead = Math.abs(current.a - current.b);
    if (maxScore >= targetPoints && lead >= 2) {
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
        if (p.bestOfGames === 5 || p.bestOfGames === 7) {
          bestOfGames = p.bestOfGames;
        }
        break;
      }
      case "SET_TOSS": {
        const first: Side = p.servesFirst === "B" ? "B" : "A";
        servesFirstMatch = first;
        if (games.length === 1 && games[0].a === 0 && games[0].b === 0) {
          games[0].firstServerSide = first;
        }
        if (typeof p.sidesSwapped === "boolean") {
          sidesSwapped = p.sidesSwapped;
        }
        break;
      }
      case "SET_DOUBLES_PAIR": {
        pairA = [Number(p.a1 ?? pairA[0]), Number(p.a2 ?? pairA[1])];
        pairB = [Number(p.b1 ?? pairB[0]), Number(p.b2 ?? pairB[1])];
        break;
      }
      case "SWAP_SIDES": {
        sidesSwapped = !sidesSwapped;
        break;
      }
      case "POINT": {
        awardPoint(side);
        break;
      }
      case "END_GAME": {
        const gamesNeeded = Math.ceil(bestOfGames / 2);
        const current = games[games.length - 1];
        if (current.winner !== null && !current.confirmed) {
          current.confirmed = true;
          sidesSwapped = !sidesSwapped;
          const wonA = games.filter((g) => g.winner === "A").length;
          const wonB = games.filter((g) => g.winner === "B").length;
          if (wonA < gamesNeeded && wonB < gamesNeeded && games.length < bestOfGames) {
            games.push({
              gameNumber: games.length + 1,
              a: 0,
              b: 0,
              winner: null,
              confirmed: false,
              firstServerSide: current.firstServerSide === "A" ? "B" : "A",
            });
          }
        }
        break;
      }
      case "TIMEOUT": {
        if (side === "A") timeoutUsedA = true;
        else timeoutUsedB = true;
        break;
      }
      case "EXPEDITE_TOGGLE": {
        expediteActive = Boolean(p.active);
        expediteShots = 0;
        break;
      }
      case "EXPEDITE_SHOT": {
        const delta = Number(p.delta ?? 1);
        expediteShots = delta === 0 ? 0 : Math.max(0, Math.min(13, expediteShots + delta));
        break;
      }
      case "CARD":
      case "SANCTION": {
        const card = String(p.card ?? "YELLOW") as TTCardType;
        const opp: Side = side === "A" ? "B" : "A";
        if (card === "YR_1") {
          awardPoint(opp);
        } else if (card === "YR_2") {
          awardPoint(opp);
          awardPoint(opp);
        } else if (card === "RED") {
          disqualifiedSide = side;
        }
        break;
      }
      default:
        break;
    }
  }

  const gamesNeeded = Math.ceil(bestOfGames / 2);
  const gamesWonA = games.filter((g) => g.winner === "A").length;
  const gamesWonB = games.filter((g) => g.winner === "B").length;
  const currentGame = games[games.length - 1];

  const totalPts = currentGame.a + currentGame.b;
  const inDeuce = currentGame.a >= targetPoints - 1 && currentGame.b >= targetPoints - 1;
  const firstServer = currentGame.firstServerSide;
  const secondServer: Side = firstServer === "A" ? "B" : "A";

  let serverSide: Side = firstServer;
  let serveNumberInTurn: 1 | 2 = 1;
  let serveTotalInTurn: 1 | 2 = inDeuce || expediteActive ? 1 : 2;
  let serveBlockIndex = 0;

  if (inDeuce || expediteActive) {
    const basePts = inDeuce ? (targetPoints - 1) * 2 : 0;
    const postPts = Math.max(0, totalPts - basePts);
    const blockStartSide = ((targetPoints - 1) * 2 / 2) % 2 === 0 ? firstServer : secondServer;
    const isEvenStep = postPts % 2 === 0;
    serverSide = inDeuce
      ? (isEvenStep ? blockStartSide : blockStartSide === "A" ? "B" : "A")
      : (totalPts % 2 === 0 ? firstServer : secondServer);
    serveNumberInTurn = 1;
    serveTotalInTurn = 1;
    serveBlockIndex = Math.floor(basePts / 2) + postPts;
  } else {
    const turnIdx = Math.floor(totalPts / 2);
    serverSide = turnIdx % 2 === 0 ? firstServer : secondServer;
    serveNumberInTurn = (totalPts % 2 === 0 ? 1 : 2) as 1 | 2;
    serveTotalInTurn = 2;
    serveBlockIndex = turnIdx;
  }

  // Doubles 4-step rotation: A1->B1, B1->A2, A2->B2, B2->A1 (flips receiver order each game)
  const flipReceivers = (currentGame.gameNumber % 2 === 0);
  const effB = flipReceivers ? [pairB[1], pairB[0]] : pairB;
  const effA = pairA;
  const cycle: Array<{ s: number; r: number }> =
    firstServer === "A"
      ? [
          { s: effA[0], r: effB[0] },
          { s: effB[0], r: effA[1] },
          { s: effA[1], r: effB[1] },
          { s: effB[1], r: effA[0] },
        ]
      : [
          { s: effB[0], r: effA[0] },
          { s: effA[0], r: effB[1] },
          { s: effB[1], r: effA[1] },
          { s: effA[1], r: effB[0] },
        ];
  const activeStep = cycle[serveBlockIndex % 4];
  const activeServerPlayerId =
    discipline === "DOUBLES" ? activeStep.s : (serverSide === "A" ? pairA[0] : pairB[0]);
  const activeReceiverPlayerId =
    discipline === "DOUBLES" ? activeStep.r : (serverSide === "A" ? pairB[0] : pairA[0]);

  let gamePointSide: Side | null = null;
  let matchPointSide: Side | null = null;
  if (currentGame.winner === null) {
    if (currentGame.a >= targetPoints - 1 && currentGame.a > currentGame.b) {
      gamePointSide = "A";
      if (gamesWonA + 1 >= gamesNeeded) matchPointSide = "A";
    } else if (currentGame.b >= targetPoints - 1 && currentGame.b > currentGame.a) {
      gamePointSide = "B";
      if (gamesWonB + 1 >= gamesNeeded) matchPointSide = "B";
    }
  }

  const pendingEndGameConfirm = currentGame.winner !== null && !currentGame.confirmed;

  let suggestedWinnerSide: Side | null = disqualifiedSide
    ? disqualifiedSide === "A"
      ? "B"
      : "A"
    : null;
  if (!suggestedWinnerSide) {
    if (gamesWonA >= gamesNeeded) suggestedWinnerSide = "A";
    else if (gamesWonB >= gamesNeeded) suggestedWinnerSide = "B";
  }

  const gameScoresText = games.map((g) => `${g.a}-${g.b}`).join(", ");
  const teamAShort = config.teamAShort ?? "TEAM A";
  const teamBShort = config.teamBShort ?? "TEAM B";

  const detail: TTDetail = {
    discipline,
    bestOfGames,
    targetPoints,
    gamesNeeded,
    games,
    gamesWonA,
    gamesWonB,
    currentGameNumber: currentGame.gameNumber,
    currentGame,
    servesFirstMatch,
    serverSide,
    serveNumberInTurn,
    serveTotalInTurn,
    inDeuce,
    expediteActive,
    expediteShots,
    sidesSwapped,
    deciderChangeEndsGame,
    gamePointSide,
    matchPointSide,
    pendingEndGameConfirm,
    timeoutUsedA,
    timeoutUsedB,
    pairA,
    pairB,
    activeServerPlayerId,
    activeReceiverPlayerId,
    disqualifiedSide,
  };

  return {
    sportId: "table_tennis",
    summaryText: `${teamAShort} ${gamesWonA}-${gamesWonB} ${teamBShort} (${gameScoresText})`,
    teamAScoreLabel: `${gamesWonA} games (${currentGame.a})`,
    teamBScoreLabel: `${gamesWonB} games (${currentGame.b})`,
    teamANumeric: gamesWonA,
    teamBNumeric: gamesWonB,
    periodLabel: `Game ${currentGame.gameNumber} of ${bestOfGames}`,
    clock: { running: false, anchorEpochMs: null, accumulatedMs: 0 },
    suggestedWinnerSide,
    isMatchDecided:
      disqualifiedSide !== null ||
      (!pendingEndGameConfirm && (gamesWonA >= gamesNeeded || gamesWonB >= gamesNeeded)),
    activeEventCount: active.length,
    detail: detail as unknown as Record<string, unknown>,
  };
}
