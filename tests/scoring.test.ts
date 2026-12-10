import test from "node:test";
import assert from "node:assert/strict";
import { reduceMatchEvents } from "../shared/scoring/reducers/index.ts";
import { reduceClockFromEvents, computeElapsedClockMs, resolveClockState } from "../shared/scoring/types.ts";
import { computeStandingsByTrack, computeStandingsForSport } from "../shared/scoring/standings.ts";
import { formatMatchTimeline } from "../shared/scoring/formatEvent.ts";
import { buildCricketScorecard, buildFootballScorecard } from "../shared/scoring/scorecard.ts";
import { computeMottContendersForSport } from "../shared/scoring/mott.ts";

test("Cricket reducer computes runs, extras, wickets, overs, and tombstone undo cleanly", () => {
  const events = [
    { seq: 1, occurredAt: 1000, eventType: "BALL", payloadJson: { side: "A", runs: 4, extraType: null, wicket: false, batterId: 1, bowlerId: 10 } },
    { seq: 2, occurredAt: 2000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: "WD", wicket: false, batterId: 1, bowlerId: 10 } },
    { seq: 3, occurredAt: 3000, eventType: "BALL", payloadJson: { side: "A", runs: 6, extraType: null, wicket: false, batterId: 1, bowlerId: 10 } },
    { seq: 4, occurredAt: 4000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: null, wicket: true, wicketType: "BOWLED", batterId: 1, bowlerId: 10 }, voided: true },
  ];

  const derived = reduceMatchEvents("cricket", events, { teamAShort: "TTN", teamBShort: "CCG", oversPerInnings: 10 });
  assert.equal(derived.teamANumeric, 11); // 4 + 1(WD) + 6 = 11 (voided wicket ignored)
  assert.equal(derived.teamAScoreLabel, "11/0 (0.2)");
  assert.deepEqual(derived.detail.oversGroups, [{ overNumber: 1, balls: ["4", "WD", "6"] }]);
});

test("Badminton reducer enforces 21-point win-by-2 and 30-point cap", () => {
  const events: Array<{ seq: number; occurredAt: number; eventType: string; payloadJson: Record<string, unknown> }> = [];
  let seq = 1;
  for (let i = 0; i < 29; i++) {
    events.push({ seq: seq++, occurredAt: seq * 1000, eventType: "POINT", payloadJson: { side: "A" } });
    events.push({ seq: seq++, occurredAt: seq * 1000, eventType: "POINT", payloadJson: { side: "B" } });
  }
  // 29-29, next point by A hits 30 cap and wins Set 1
  events.push({ seq: seq++, occurredAt: seq * 1000, eventType: "POINT", payloadJson: { side: "A" } });
  const derived = reduceMatchEvents("badminton", events);
  assert.equal(derived.teamANumeric, 1);
  assert.equal(derived.teamBNumeric, 0);
});

test("All remaining 7 sports (Football, Volleyball, TT, Kabaddi, Kho Kho, Carrom, Chess) reduce deterministically", () => {
  const fb = reduceMatchEvents("football", [
    { seq: 1, occurredAt: 1000, eventType: "GOAL", payloadJson: { side: "A" } },
    { seq: 2, occurredAt: 2000, eventType: "GOAL", payloadJson: { side: "B" } },
    { seq: 3, occurredAt: 3000, eventType: "GOAL", payloadJson: { side: "A" } },
    { seq: 4, occurredAt: 4000, eventType: "PERIOD", payloadJson: { period: "FT" } },
  ]);
  assert.equal(fb.teamANumeric, 2);
  assert.equal(fb.suggestedWinnerSide, "A");

  const vb = reduceMatchEvents("volleyball", Array.from({ length: 25 }, (_, i) => ({
    seq: i + 1,
    occurredAt: (i + 1) * 1000,
    eventType: "POINT",
    payloadJson: { side: "B" },
  })));
  assert.equal(vb.teamBNumeric, 1);

  const tt = reduceMatchEvents("table_tennis", Array.from({ length: 11 }, (_, i) => ({
    seq: i + 1,
    occurredAt: (i + 1) * 1000,
    eventType: "POINT",
    payloadJson: { side: "A" },
  })));
  assert.equal(tt.teamANumeric, 1);

  const kab = reduceMatchEvents("kabaddi", [
    { seq: 1, occurredAt: 1000, eventType: "RAID", payloadJson: { side: "A", points: 3 } },
    { seq: 2, occurredAt: 2000, eventType: "ALL_OUT", payloadJson: { side: "A" } },
  ]);
  assert.equal(kab.teamANumeric, 5);

  const kk = reduceMatchEvents("kho_kho", [
    { seq: 1, occurredAt: 1000, eventType: "DISMISSAL", payloadJson: { side: "B", method: "POLE_DIVE", points: 1 } },
  ]);
  assert.equal(kk.teamBNumeric, 1);

  const car = reduceMatchEvents("carrom", [
    { seq: 1, occurredAt: 1000, eventType: "BOARD_RESULT", payloadJson: { side: "A", points: 4, queenCovered: true } },
  ]);
  assert.equal(car.teamANumeric, 7);

  const ch = reduceMatchEvents("chess", [
    { seq: 1, occurredAt: 1000, eventType: "MOVE", payloadJson: { san: "e4" } },
    { seq: 2, occurredAt: 2000, eventType: "RESULT", payloadJson: { result: "1-0", termination: "CHECKMATE" } },
  ]);
  assert.equal(ch.teamANumeric, 1);
  assert.equal(ch.suggestedWinnerSide, "A");
});

test("Timestamp-anchored clock computes elapsed ms accurately without tick drift", () => {
  const clock = { running: true, anchorEpochMs: 10000, accumulatedMs: 5000 };
  assert.equal(computeElapsedClockMs(clock, 25000), 20000);
});

test("Standings engine calculates Cricket NRR and Football GD accurately", () => {
  const fbDerived = reduceMatchEvents("football", [
    { seq: 1, occurredAt: 1000, eventType: "GOAL", payloadJson: { side: "A" } },
    { seq: 2, occurredAt: 2000, eventType: "GOAL", payloadJson: { side: "A" } },
    { seq: 3, occurredAt: 3000, eventType: "GOAL", payloadJson: { side: "B" } },
  ]);
  const rows = computeStandingsForSport("football", [1, 2], [
    { teamAId: 1, teamBId: 2, winnerTeamId: 1, sportId: "football", derived: fbDerived },
  ]);
  assert.equal(rows[0].teamId, 1);
  assert.equal(rows[0].points, 3);
  assert.equal(rows[0].goalDiff, 1);
  assert.equal(rows[1].goalDiff, -1);
});

test("Persisted clock config overrides event clock state and formats readable timeline rows", () => {
  const clock = resolveClockState([], {
    clockRunning: true,
    clockAnchorMs: 10000,
    clockAccumulatedMs: 30000,
  });
  assert.equal(clock.running, true);
  assert.equal(computeElapsedClockMs(clock, 25000), 45000);

  const items = formatMatchTimeline(
    [
      {
        seq: 1,
        occurredAt: 1000,
        eventType: "BALL",
        payloadJson: { side: "A", runs: 4, extraType: null, wicket: false, batterId: 2, bowlerId: 7 },
      },
    ],
    {
      sportId: "cricket",
      teamAShort: "TTN",
      teamBShort: "CCG",
      playerNames: { 2: "Aarav Sharma", 7: "Arjun Reddy" },
    }
  );
  assert.equal(items[0].badge, "4");
  assert.equal(items[0].contextLabel, "0.1 ov");
  assert.equal(items[0].headline, "TTN: Boundary Four");
  assert.equal(items[0].subline, "Aarav Sharma • b. Arjun Reddy");
});

test("buildCricketScorecard derives full batting, bowling, extras, maidens, didNotBat, and POTM", () => {
  const card = buildCricketScorecard(
    {
      id: 99,
      status: "COMPLETED",
      venue: "Main Ground",
      scheduledAt: "2026-11-26T10:00:00Z",
      roundLabel: "Final",
    },
    [
      { seq: 1, occurredAt: 1000, eventType: "BALL", payloadJson: { side: "A", runs: 4, extraType: null, wicket: false, batterId: 1, bowlerId: 10 } },
      { seq: 2, occurredAt: 2000, eventType: "BALL", payloadJson: { side: "A", runs: 6, extraType: null, wicket: false, batterId: 1, bowlerId: 10 } },
      { seq: 3, occurredAt: 3000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: "WD", wicket: false, batterId: 1, bowlerId: 10 } },
      { seq: 4, occurredAt: 4000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: null, wicket: true, wicketType: "CAUGHT", batterId: 1, bowlerId: 10, fielderId: 11 } },
      // Maiden over by bowlerId 11 (6 legal dots)
      ...Array.from({ length: 6 }, (_, i) => ({
        seq: 5 + i,
        occurredAt: (5 + i) * 1000,
        eventType: "BALL",
        payloadJson: { side: "A", runs: 0, extraType: null, wicket: false, batterId: 2, bowlerId: 11 },
      })),
    ],
    {
      sideA: {
        id: 1,
        name: "Trichy Titans",
        shortCode: "TTN",
        roster: [
          { playerProfileId: 1, displayName: "Aarav Sharma", playingRole: "Captain" },
          { playerProfileId: 2, displayName: "Kabir Verma", playingRole: "Wicketkeeper" },
          { playerProfileId: 3, displayName: "Vikram Nair", playingRole: "All-Rounder" },
        ],
      },
      sideB: {
        id: 2,
        name: "Cauvery Chargers",
        shortCode: "CCG",
        roster: [
          { playerProfileId: 10, displayName: "Arjun Reddy", playingRole: "Spinner" },
          { playerProfileId: 11, displayName: "Devansh Patel", playingRole: "Pacer" },
        ],
      },
    }
  );

  assert.equal(card.innings.length, 1);
  const inn = card.innings[0];
  assert.equal(inn.totalRuns, 11);
  assert.equal(inn.wickets, 1);
  assert.equal(inn.extrasText, "1 (W 1)");
  assert.equal(inn.battingRows[0].isCaptain, true);
  assert.equal(inn.battingRows[0].dismissalText, "c Devansh Patel b Arjun Reddy");
  assert.equal(inn.battingRows[0].strikeRate, "333.33");
  assert.equal(inn.didNotBat.length, 1);
  assert.equal(inn.didNotBat[0].playerName, "Vikram Nair");
  assert.equal(inn.bowlingRows[1].maidens, 1);
  assert.equal(inn.topBatters[0].playerName, "Aarav Sharma");
  assert.equal(card.playerOfTheMatch?.playerName, "Arjun Reddy");
});

test("Cricket reducer handles strike rotation, over completion, free hit, and Super Over deterministically", () => {
  const baseEvents = [
    { seq: 1, occurredAt: 1000, eventType: "SET_PLAYERS", payloadJson: { strikerId: 1, nonStrikerId: 2, bowlerId: 10 } },
    // Ball 1: 1 run -> swaps strike (2 on strike)
    { seq: 2, occurredAt: 2000, eventType: "BALL", payloadJson: { side: "A", runs: 1, extraType: null, wicket: false } },
    // Ball 2: No Ball + 0 -> freeHit = true, strike stays 2
    { seq: 3, occurredAt: 3000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: "NB", wicket: false } },
    // Balls 2..5 legal dots, Ball 6: 1 run -> oddRunsSwap (true) XOR overCompleted (true) = no swap! (2 stays on strike)
    { seq: 4, occurredAt: 4000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: null, wicket: false } },
    { seq: 5, occurredAt: 5000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: null, wicket: false } },
    { seq: 6, occurredAt: 6000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: null, wicket: false } },
    { seq: 7, occurredAt: 7000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: null, wicket: false } },
    { seq: 8, occurredAt: 8000, eventType: "BALL", payloadJson: { side: "A", runs: 1, extraType: null, wicket: false } },
  ];

  const mid = reduceMatchEvents("cricket", baseEvents, { teamAShort: "TTN", teamBShort: "CCG", oversPerInnings: 1 });
  assert.equal(mid.detail.strikerId, 2);
  assert.equal(mid.detail.nonStrikerId, 1);
  assert.equal(mid.detail.innings1Complete, true);
  assert.equal(mid.teamAScoreLabel, "3/0 (1.0)");

  // 2nd innings ties at 3/0 -> matchTied = true, then Super Over 1
  const tieEvents = [
    ...baseEvents,
    { seq: 9, occurredAt: 9000, eventType: "INNINGS_SWITCH", payloadJson: { battingSide: "B", strikerId: 10, nonStrikerId: 11, bowlerId: 1 } },
    { seq: 10, occurredAt: 10000, eventType: "BALL", payloadJson: { side: "B", runs: 3, extraType: null, wicket: false } },
    { seq: 11, occurredAt: 11000, eventType: "BALL", payloadJson: { side: "B", runs: 0, extraType: null, wicket: false } },
    { seq: 12, occurredAt: 12000, eventType: "BALL", payloadJson: { side: "B", runs: 0, extraType: null, wicket: false } },
    { seq: 13, occurredAt: 13000, eventType: "BALL", payloadJson: { side: "B", runs: 0, extraType: null, wicket: false } },
    { seq: 14, occurredAt: 14000, eventType: "BALL", payloadJson: { side: "B", runs: 0, extraType: null, wicket: false } },
    { seq: 15, occurredAt: 15000, eventType: "BALL", payloadJson: { side: "B", runs: 0, extraType: null, wicket: false } },
  ];
  const tied = reduceMatchEvents("cricket", tieEvents, { teamAShort: "TTN", teamBShort: "CCG", oversPerInnings: 1 });
  assert.equal(tied.detail.matchTied, true);
  assert.equal(tied.suggestedWinnerSide, "DRAW");

  const soEvents = [
    ...tieEvents,
    { seq: 16, occurredAt: 16000, eventType: "SUPER_OVER_START", payloadJson: { superOverIndex: 1, battingSide: "A", strikerId: 1, nonStrikerId: 2, bowlerId: 10 } },
    { seq: 17, occurredAt: 17000, eventType: "BALL", payloadJson: { side: "A", runs: 6, extraType: null, wicket: false } },
    { seq: 18, occurredAt: 18000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: null, wicket: true, wicketType: "BOWLED" } },
    { seq: 19, occurredAt: 19000, eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: null, wicket: true, wicketType: "CAUGHT" } },
  ];
  const so1 = reduceMatchEvents("cricket", soEvents, { teamAShort: "TTN", teamBShort: "CCG", oversPerInnings: 1 });
  assert.equal(so1.detail.isSuperOver, true);
  assert.equal(so1.detail.superOverRuns, 6);
  assert.equal(so1.detail.superOverWickets, 2);
  assert.equal(so1.detail.superOverHalf1Complete, true);
  // Main match scorelines must remain untouched by Super Over runs
  assert.equal(so1.teamAScoreLabel, "3/0 (1.0)");
  assert.equal(so1.teamBScoreLabel, "3/0 (1.0)");

  const soChaseEvents = [
    ...soEvents,
    { seq: 20, occurredAt: 20000, eventType: "SUPER_OVER_SWITCH", payloadJson: { battingSide: "B", strikerId: 10, nonStrikerId: 11, bowlerId: 1 } },
    { seq: 21, occurredAt: 21000, eventType: "BALL", payloadJson: { side: "B", runs: 4, extraType: null, wicket: false } },
    { seq: 22, occurredAt: 22000, eventType: "BALL", payloadJson: { side: "B", runs: 4, extraType: null, wicket: false } },
  ];
  const soWon = reduceMatchEvents("cricket", soChaseEvents, { teamAShort: "TTN", teamBShort: "CCG", oversPerInnings: 1 });
  assert.equal(soWon.detail.superOverTarget, 7);
  assert.equal(soWon.detail.superOverComplete, true);
  assert.equal(soWon.suggestedWinnerSide, "B");
});

test("Football reducer handles own goals, 2nd yellow auto-red, substitutions, added time, and shootout", () => {
  const res = reduceMatchEvents(
    "football",
    [
      { seq: 1, occurredAt: 1000, eventType: "GOAL", payloadJson: { side: "A", goalType: "OPEN_PLAY", scorerId: 1 } },
      { seq: 2, occurredAt: 2000, eventType: "GOAL", payloadJson: { side: "A", goalType: "OWN_GOAL", scorerId: 2 } },
      { seq: 3, occurredAt: 3000, eventType: "CARD", payloadJson: { side: "A", card: "YELLOW", playerId: 3, reason: "FOUL" } },
      { seq: 4, occurredAt: 4000, eventType: "CARD", payloadJson: { side: "A", card: "YELLOW", playerId: 3, reason: "DISSENT" } },
      { seq: 5, occurredAt: 5000, eventType: "SUB", payloadJson: { side: "A", outId: 1, inId: 12 } },
      { seq: 6, occurredAt: 6000, eventType: "ADDED_TIME", payloadJson: { minutes: 3 } },
      { seq: 7, occurredAt: 7000, eventType: "PERIOD", payloadJson: { period: "PEN" } },
      { seq: 8, occurredAt: 8000, eventType: "PENALTY_SHOOTOUT", payloadJson: { side: "A", scored: true, round: 1 } },
      { seq: 9, occurredAt: 9000, eventType: "PENALTY_SHOOTOUT", payloadJson: { side: "B", scored: false, round: 1 } },
    ],
    {
      teamAShort: "RMA",
      teamBShort: "FCB",
      lineupA: [1, 2, 3],
      lineupB: [10, 11],
    }
  );

  // Own Goal by A increments B -> 1-1
  assert.equal(res.teamANumeric, 1);
  assert.equal(res.teamBNumeric, 1);
  // 2nd Yellow on player 3 auto-converts to RED & removes player 3; sub replaces 1 with 12
  const cards = res.detail.cards as Array<{ card: string; secondYellow?: boolean }>;
  assert.equal(cards[1].card, "RED");
  assert.equal(cards[1].secondYellow, true);
  assert.deepEqual(res.detail.redCardedIds, [3]);
  assert.deepEqual((res.detail.onFieldA as number[]).sort((a, b) => a - b), [2, 12]);
  assert.equal(res.detail.subsUsedA, 1);
  assert.equal(res.detail.penA, 1);
  assert.equal(res.detail.penB, 0);
  assert.equal(res.suggestedWinnerSide, "A");
});

test("buildFootballScorecard derives header goals, box scores, and MOTM formula", () => {
  const card = buildFootballScorecard(
    {
      id: 77,
      status: "COMPLETED",
      venue: "Main Ground",
      scheduledAt: "2026-11-28T10:00:00Z",
      roundLabel: "Final",
      lineupAJson: [1, 2],
      lineupBJson: [10],
    },
    [
      { seq: 1, occurredAt: 1000, eventType: "GOAL", payloadJson: { side: "A", goalType: "OPEN_PLAY", scorerId: 1, assistId: 2, minute: 42 } },
      { seq: 2, occurredAt: 2000, eventType: "PERIOD", payloadJson: { period: "FT" } },
    ],
    {
      sideA: {
        id: 1,
        name: "Trichy XI",
        shortCode: "TRI",
        roster: [
          { playerProfileId: 1, displayName: "Aarav", playingRole: "FWD" },
          { playerProfileId: 2, displayName: "Rohan", playingRole: "MID" },
        ],
      },
      sideB: {
        id: 2,
        name: "Cauvery FC",
        shortCode: "CAU",
        roster: [{ playerProfileId: 10, displayName: "Vikram", playingRole: "GK" }],
      },
    }
  );
  assert.equal(card.headerGoalsA[0].displayText, "42' ⚽ Aarav (ast. Rohan)");
  // Aarav: Goal (+5) + Clean Sheet (+3) = 8 pts; Rohan: Assist (+3) + Clean Sheet (+3) = 6 pts
  assert.equal(card.suggestedMotm?.playerId, 1);
  assert.equal(card.suggestedMotm?.motmScore, 8);
  assert.equal(card.playerOfTheMatch?.playerName, "Aarav");
});

test("Volleyball reducer tracks set points, side-out rotation, libero vs subs, red sanctions, and penalties", () => {
  const events: Array<{ seq: number; occurredAt: number; eventType: string; payloadJson: Record<string, unknown> }> = [
    { seq: 1, occurredAt: 1000, eventType: "SET_LINEUP", payloadJson: { side: "A", zones: [1, 2, 3, 4, 5, 6], liberoId: 7 } },
    { seq: 2, occurredAt: 2000, eventType: "SET_LINEUP", payloadJson: { side: "B", zones: [11, 12, 13, 14, 15, 16], liberoId: 17 } },
    // Side B scores while A is serving -> side-out transfers serve to B and rotates B clockwise [12, 13, 14, 15, 16, 11]
    { seq: 3, occurredAt: 3000, eventType: "POINT", payloadJson: { side: "B", tag: "KILL", playerId: 12 } },
    // Libero swap on A does not consume sub counter; regular sub consumes 1/6
    { seq: 4, occurredAt: 4000, eventType: "LIBERO_SWAP", payloadJson: { side: "A", outPlayerId: 5, inPlayerId: 7 } },
    { seq: 5, occurredAt: 5000, eventType: "SUBSTITUTION", payloadJson: { side: "A", outPlayerId: 2, inPlayerId: 8 } },
    // Red card on B awards +1 point & serve to A
    { seq: 6, occurredAt: 6000, eventType: "SANCTION", payloadJson: { side: "B", card: "RED" } },
  ];
  const state = reduceMatchEvents("volleyball", events);
  const detail = state.detail as {
    serverSide: string;
    courtB: number[];
    courtA: number[];
    subsUsedA: number;
    currentSet: { a: number; b: number };
  };
  assert.equal(state.clock.running, false);
  assert.equal(detail.serverSide, "A");
  assert.deepEqual(detail.courtB, [12, 13, 14, 15, 16, 11]);
  assert.equal(detail.subsUsedA, 1);
  assert.ok(detail.courtA.includes(7));
  assert.ok(detail.courtA.includes(8));
  assert.equal(detail.currentSet.a, 1);
  assert.equal(detail.currentSet.b, 1);
});

test("Kho Kho reducer tracks toss, countdown turn clock, batch-of-3 auto-promotion, survival time, fouls, and rest lock", () => {
  const events: Array<{ seq: number; occurredAt: number; eventType: string; payloadJson: Record<string, unknown> }> = [
    { seq: 1, occurredAt: 1000, eventType: "SET_FORMAT", payloadJson: { turnMinutes: 7, maxSubs: 5 } },
    { seq: 2, occurredAt: 2000, eventType: "SET_TOSS", payloadJson: { firstChasingSide: "B", tossWinnerSide: "B" } },
    { seq: 3, occurredAt: 3000, eventType: "CLOCK_START", payloadJson: { anchorEpochMs: 3000 } },
    // Dismiss all 3 defenders in active batch -> auto-promotes next batch of 3
    { seq: 4, occurredAt: 13000, eventType: "DISMISSAL", payloadJson: { side: "B", defenderId: 1, method: "TOUCH", elapsedMs: 10000 } },
    { seq: 5, occurredAt: 23000, eventType: "DISMISSAL", payloadJson: { side: "B", defenderId: 2, method: "DIVE", elapsedMs: 20000 } },
    { seq: 6, occurredAt: 33000, eventType: "DISMISSAL", payloadJson: { side: "B", defenderId: 3, method: "POLE_DIVE", elapsedMs: 30000 } },
    // Foul & Yellow card award 0 points
    { seq: 7, occurredAt: 34000, eventType: "FOUL", payloadJson: { side: "B", foulType: "EARLY_GET_UP" } },
    { seq: 8, occurredAt: 35000, eventType: "SANCTION", payloadJson: { side: "B", card: "YELLOW", playerId: 11 } },
    // Turn end locks scoring and starts 3:00 rest countdown
    { seq: 9, occurredAt: 423000, eventType: "TURN_END", payloadJson: { anchorEpochMs: 423000 } },
  ];
  const state = reduceMatchEvents("kho_kho", events, {
    lineupA: [1, 2, 3, 4, 5, 6, 7],
    lineupB: [11, 12, 13, 14, 15, 16, 17, 18, 19],
  });
  const detail = state.detail as {
    turnMinutes: number;
    chasingSide: string;
    activeBatch: number[];
    turnLocked: boolean;
    restClock: { active: boolean; durationMs: number };
    dismissals: Array<{ survivalMs: number }>;
  };
  assert.equal(detail.turnMinutes, 7);
  assert.equal(detail.chasingSide, "B");
  assert.equal(state.teamBNumeric, 3);
  assert.equal(state.teamANumeric, 0);
  assert.deepEqual(detail.activeBatch, [4, 5, 6]);
  assert.equal(detail.dismissals[2].survivalMs, 30000);
  assert.equal(detail.turnLocked, true);
  assert.equal(detail.restClock.active, true);
  assert.equal(detail.restClock.durationMs, 180000);
});

test("Kabaddi reducer handles atomic raids, FIFO revival, Super Tackle, Do-or-Die, All-Out, and HT swap", () => {
  const events: Array<{ seq: number; occurredAt: number; eventType: string; payloadJson: Record<string, unknown> }> = [
    // Raid 1 (A raids): 5 touch points + bonus -> B drops to 2 on mat (Super Tackle active!)
    { seq: 1, occurredAt: 1000, eventType: "RAID_COMPLETED", payloadJson: { raidingSide: "A", outcome: "RAID_SUCCESS", touchPoints: 5, eliminatedDefenderIds: [11, 12, 13, 14, 15], bonusPoint: true, raiderOut: false, superTackle: false, allOut: false, technicalPoints: 0, defendingPoints: 0 } },
    // Raid 2 (B raids): tackled by A -> A +1, B drops to 6 on mat
    { seq: 2, occurredAt: 2000, eventType: "RAID_COMPLETED", payloadJson: { raidingSide: "B", raiderId: 16, outcome: "TACKLED", touchPoints: 0, bonusPoint: false, raiderOut: true, superTackle: false, allOut: false, technicalPoints: 0, defendingPoints: 1 } },
    // Raid 3 (A raids vs 3 defenders -> tackles A raider for Super Tackle +2, revives 11 from B's FIFO queue!)
    { seq: 3, occurredAt: 3000, eventType: "RAID_COMPLETED", payloadJson: { raidingSide: "A", raiderId: 1, outcome: "TACKLED", touchPoints: 0, bonusPoint: false, raiderOut: true, superTackle: true, allOut: false, technicalPoints: 0, defendingPoints: 2 } },
    // Phase HT auto-swaps sides
    { seq: 4, occurredAt: 4000, eventType: "PHASE", payloadJson: { phase: "HT" } },
  ];
  const state = reduceMatchEvents("kabaddi", events, {
    lineupA: [1, 2, 3, 4, 5, 6, 7],
    lineupB: [11, 12, 13, 14, 15, 16, 17],
  });
  const detail = state.detail as {
    onMatA: number[];
    onMatB: number[];
    benchQueueB: number[];
    sidesSwapped: boolean;
    superTackleActive: boolean;
  };
  // A scored 5 + 1 (bonus) + 1 (tackle) = 7; B scored 2 (super tackle)
  assert.equal(state.teamANumeric, 7);
  assert.equal(state.teamBNumeric, 2);
  // B lost 11,12,13,14,15,16 (6 players), then revived 11 (FIFO) -> 2 players on mat (17, 11)
  assert.deepEqual(detail.onMatB, [17, 11]);
  assert.deepEqual(detail.benchQueueB, [12, 13, 14, 15, 16]);
  assert.equal(detail.sidesSwapped, true);
});

test("Badminton reducer handles doubles court swap, 11-pt interval, Red/Black cards, and zero clock", () => {
  const events: Array<{ seq: number; occurredAt: number; eventType: string; payloadJson: Record<string, unknown> }> = [
    { seq: 1, occurredAt: 1000, eventType: "SET_FORMAT", payloadJson: { discipline: "DOUBLES", bestOfGames: 3, targetPoints: 21 } },
    { seq: 2, occurredAt: 2000, eventType: "SET_TOSS", payloadJson: { servesFirst: "A" } },
    // Serving team A wins point -> courtA swaps [1,2] -> [2,1], serverSide stays A, serverCourt becomes LEFT
    { seq: 3, occurredAt: 3000, eventType: "POINT", payloadJson: { side: "A" } },
    // Red card on A -> +1 point & serve to B (courtB stays [11, 12] on side-out)
    { seq: 4, occurredAt: 4000, eventType: "CARD", payloadJson: { side: "A", card: "RED" } },
  ];
  const state = reduceMatchEvents("badminton", events, {
    lineupA: [1, 2],
    lineupB: [11, 12],
  });
  const detail = state.detail as {
    serverSide: string;
    serverCourt: string;
    courtA: [number, number];
    courtB: [number, number];
    currentGame: { a: number; b: number };
  };
  assert.equal(state.clock.running, false);
  assert.equal(detail.serverSide, "B");
  assert.equal(detail.serverCourt, "LEFT");
  assert.deepEqual(detail.courtA, [2, 1]);
  assert.deepEqual(detail.courtB, [11, 12]);
  assert.equal(detail.currentGame.a, 1);
  assert.equal(detail.currentGame.b, 1);
});

test("Table Tennis reducer handles 2-serve rotation, deuce 1-serve alternation, doubles cycle, and YR cards", () => {
  const events: Array<{ seq: number; occurredAt: number; eventType: string; payloadJson: Record<string, unknown> }> = [
    { seq: 1, occurredAt: 1000, eventType: "SET_FORMAT", payloadJson: { discipline: "DOUBLES", bestOfGames: 5 } },
    { seq: 2, occurredAt: 2000, eventType: "SET_TOSS", payloadJson: { servesFirst: "A" } },
    { seq: 3, occurredAt: 3000, eventType: "SET_DOUBLES_PAIR", payloadJson: { a1: 1, a2: 2, b1: 11, b2: 12 } },
    // 2 points -> serve switches from A to B (B1 -> A2)
    { seq: 4, occurredAt: 4000, eventType: "POINT", payloadJson: { side: "A" } },
    { seq: 5, occurredAt: 5000, eventType: "POINT", payloadJson: { side: "B" } },
    // YR_1 card on B -> +1 pt to A
    { seq: 6, occurredAt: 6000, eventType: "CARD", payloadJson: { side: "B", card: "YR_1" } },
  ];
  const state = reduceMatchEvents("table_tennis", events);
  const detail = state.detail as {
    serverSide: string;
    serveNumberInTurn: number;
    serveTotalInTurn: number;
    activeServerPlayerId: number;
    activeReceiverPlayerId: number;
    currentGame: { a: number; b: number };
  };
  assert.equal(detail.serverSide, "B");
  assert.equal(detail.serveNumberInTurn, 2);
  assert.equal(detail.serveTotalInTurn, 2);
  assert.equal(detail.activeServerPlayerId, 11);
  assert.equal(detail.activeReceiverPlayerId, 2);
  assert.equal(detail.currentGame.a, 2);
  assert.equal(detail.currentGame.b, 1);
});

test("Chess reducer folds multi-board moves, undo, illegal moves, result-only mode, and Armageddon tiebreak", () => {
  const events: Array<{ seq: number; occurredAt: number; eventType: string; payloadJson: Record<string, unknown> }> = [
    { seq: 1, occurredAt: 1000, eventType: "MOVE_PLAYED", payloadJson: { board_no: 1, ply: 1, san: "e4", from: "e2", to: "e4", fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1" } },
    { seq: 2, occurredAt: 2000, eventType: "MOVE_UNDONE", payloadJson: { board_no: 1, reverted_to_ply: 0 } },
    { seq: 3, occurredAt: 3000, eventType: "ILLEGAL_MOVE_LOGGED", payloadJson: { board_no: 1, player_color: "b", count: 1, bonus_seconds: 120 } },
    { seq: 4, occurredAt: 4000, eventType: "MODE_SWITCHED", payloadJson: { board_no: 2, mode: "RESULT_ONLY" } },
    // Board 1 (A=White) wins -> A +1; Board 2 (B=White) wins -> B +1; Board 3 (A=White) draws -> +0.5 each; Board 4 (B=White) draws -> +0.5 each => 1.5 - 1.5? Wait: 1 + 0.5 + 0.5 = 2.0 vs 2.0!
    { seq: 5, occurredAt: 5000, eventType: "BOARD_FINISHED", payloadJson: { board_no: 1, result: "1-0", reason: "Checkmate" } },
    { seq: 6, occurredAt: 6000, eventType: "BOARD_FINISHED", payloadJson: { board_no: 2, result: "1-0", reason: "Resignation" } },
    { seq: 7, occurredAt: 7000, eventType: "BOARD_FINISHED", payloadJson: { board_no: 3, result: "0.5-0.5", reason: "Stalemate" } },
    { seq: 8, occurredAt: 8000, eventType: "BOARD_FINISHED", payloadJson: { board_no: 4, result: "0.5-0.5", reason: "Mutual Agreement" } },
  ];
  const state = reduceMatchEvents("chess", events);
  const detail = state.detail as {
    scoreA: number;
    scoreB: number;
    isFixtureTied: boolean;
    tieBreakWinnerSide: string;
    boards: Array<{ boardNo: number; moves: unknown[]; illegalB: number; bonusSecondsW: number; mode: string }>;
  };
  assert.equal(detail.scoreA, 2);
  assert.equal(detail.scoreB, 2);
  assert.equal(detail.isFixtureTied, true);
  // Board 1 (weight 4) won by A > Board 2 (weight 3) won by B -> A wins board-count tiebreak
  assert.equal(detail.tieBreakWinnerSide, "A");
  assert.equal(detail.boards[0].moves.length, 0);
  assert.equal(detail.boards[0].illegalB, 1);
  assert.equal(detail.boards[0].bonusSecondsW, 120);
  assert.equal(detail.boards[1].mode, "RESULT_ONLY");
});

test("Walkover matches award points without distorting Cricket NRR or Football GD", () => {
  const footballWalkover = computeStandingsForSport("football", [1, 2], [
    {
      teamAId: 1,
      teamBId: 2,
      winnerTeamId: 1,
      sportId: "football",
      isWalkover: true,
      derived: {
        sportId: "football",
        summaryText: "Walkover",
        teamAScoreLabel: "0",
        teamBScoreLabel: "0",
        teamANumeric: 3,
        teamBNumeric: 0,
        periodLabel: "FT",
        clock: { running: false, anchorEpochMs: null, accumulatedMs: 0 },
        suggestedWinnerSide: "A",
        activeEventCount: 0,
        detail: {},
      },
    },
  ]);
  const winner = footballWalkover.find((r) => r.teamId === 1)!;
  assert.equal(winner.won, 1);
  assert.equal(winner.points, 3);
  assert.equal(winner.goalDiff, 0);
  assert.equal(winner.goalsFor, 0);
});

test("Cricket TARGET_REVISION updates oversLimit, target, and winning condition", () => {
  const events = [
    { seq: 1, occurredAt: 1000, eventType: "BALL", payloadJson: { runs: 6 } },
    { seq: 2, occurredAt: 2000, eventType: "INNINGS_SWITCH", payloadJson: { battingSide: "B" } },
    {
      seq: 3,
      occurredAt: 3000,
      eventType: "TARGET_REVISION",
      payloadJson: { revisedOvers: 5, revisedTarget: 4, reason: "Rain shortened" },
    },
    { seq: 4, occurredAt: 4000, eventType: "BALL", payloadJson: { runs: 4 } },
  ];
  const state = reduceMatchEvents("cricket", events, { oversPerInnings: 10 });
  const detail = state.detail as {
    oversLimit: number;
    target: number;
    isTargetRevised: boolean;
    innings2Complete: boolean;
  };
  assert.equal(detail.oversLimit, 5);
  assert.equal(detail.target, 4);
  assert.equal(detail.isTargetRevised, true);
  assert.equal(detail.innings2Complete, true);
  assert.equal(state.suggestedWinnerSide, "B");
});

test("computeStandingsByTrack ranks Boys and Girls tracks independently 1..N", () => {
  const mkMatch = (teamAId: number, teamBId: number, winnerTeamId: number, aScore: number, bScore: number) => ({
    teamAId,
    teamBId,
    winnerTeamId,
    sportId: "football" as const,
    derived: {
      sportId: "football" as const,
      teamAScoreLabel: String(aScore),
      teamBScoreLabel: String(bScore),
      summaryText: `${aScore}-${bScore}`,
      teamANumeric: aScore,
      teamBNumeric: bScore,
      periodLabel: "FT",
      clock: { running: false, anchorEpochMs: null, accumulatedMs: 0 },
      suggestedWinnerSide: (winnerTeamId === teamAId ? "A" : "B") as "A" | "B",
      activeEventCount: 1,
      detail: {},
    },
  });

  const rows = computeStandingsByTrack(
    "football",
    [
      { id: 1, track: "BOYS" },
      { id: 2, track: "BOYS" },
      { id: 3, track: "GIRLS" },
      { id: 4, track: "GIRLS" },
    ],
    [mkMatch(1, 2, 1, 3, 0), mkMatch(3, 4, 3, 2, 1)]
  );

  assert.equal(rows.find((r) => r.teamId === 1)?.rank, 1);
  assert.equal(rows.find((r) => r.teamId === 2)?.rank, 2);
  assert.equal(rows.find((r) => r.teamId === 3)?.rank, 1);
  assert.equal(rows.find((r) => r.teamId === 4)?.rank, 2);
});

test("computeStandingsForSport calculates Cricket NRR accurately", () => {
  const teamAEvents = Array.from({ length: 6 }, (_, i) => ({
    seq: i + 1,
    occurredAt: (i + 1) * 1000,
    eventType: "BALL",
    payloadJson: { side: "A", runs: 2 },
  }));
  const teamBEvents = [
    ...teamAEvents,
    { seq: 7, occurredAt: 7000, eventType: "INNINGS_SWITCH", payloadJson: { battingSide: "B" } },
    ...Array.from({ length: 6 }, (_, i) => ({
      seq: 8 + i,
      occurredAt: (8 + i) * 1000,
      eventType: "BALL",
      payloadJson: { side: "B", runs: 1 },
    })),
  ];
  const derived = reduceMatchEvents("cricket", teamBEvents, { oversPerInnings: 1 });
  const standings = computeStandingsForSport("cricket", [10, 20], [
    { teamAId: 10, teamBId: 20, winnerTeamId: 10, sportId: "cricket", derived },
  ]);
  const aRow = standings.find((r) => r.teamId === 10)!;
  const bRow = standings.find((r) => r.teamId === 20)!;
  assert.equal(aRow.nrr, 6);
  assert.equal(bRow.nrr, -6);
});

test("buildCricketScorecard handles RETIRED_HURT, dismissedBatterId, and Super Over isolation", () => {
  const scorecard = buildCricketScorecard(
    {
      id: 1,
      status: "COMPLETED",
      venue: "Main Ground",
      scheduledAt: new Date(1000),
      roundLabel: "Final",
    },
    [
      {
        seq: 1,
        occurredAt: 1000,
        eventType: "BALL",
        payloadJson: { side: "A", runs: 4, batterId: 1, nonStrikerId: 2, bowlerId: 10 },
      },
      {
        seq: 2,
        occurredAt: 2000,
        eventType: "BALL",
        payloadJson: {
          side: "A",
          runs: 0,
          wicket: true,
          wicketType: "RETIRED_HURT",
          batterId: 3,
          nonStrikerId: 2,
          bowlerId: 10,
        },
      },
      {
        seq: 3,
        occurredAt: 3000,
        eventType: "BALL",
        payloadJson: {
          side: "A",
          runs: 1,
          wicket: true,
          wicketType: "RUN_OUT",
          batterId: 1,
          nonStrikerId: 2,
          dismissedBatterId: 2,
          bowlerId: 10,
        },
      },
      { seq: 4, occurredAt: 4000, eventType: "INNINGS_SWITCH", payloadJson: { battingSide: "B" } },
      {
        seq: 5,
        occurredAt: 5000,
        eventType: "BALL",
        payloadJson: { side: "B", runs: 6, batterId: 11, bowlerId: 3 },
      },
      { seq: 6, occurredAt: 6000, eventType: "SUPER_OVER_START", payloadJson: { battingSide: "A" } },
      {
        seq: 7,
        occurredAt: 7000,
        eventType: "BALL",
        payloadJson: { side: "A", runs: 6, batterId: 1, bowlerId: 10 },
      },
    ],
    {
      sideA: {
        id: 1,
        name: "Team A",
        shortCode: "TMA",
        roster: [
          { playerProfileId: 1, displayName: "Striker One", playingRole: "Batter" },
          { playerProfileId: 2, displayName: "NonStriker Two", playingRole: "Batter" },
          { playerProfileId: 3, displayName: "Bowler Three", playingRole: "Bowler" },
        ],
      },
      sideB: {
        id: 2,
        name: "Team B",
        shortCode: "TMB",
        roster: [
          { playerProfileId: 10, displayName: "Bowler Ten", playingRole: "Bowler" },
          { playerProfileId: 11, displayName: "Batter Eleven", playingRole: "Batter" },
        ],
      },
    }
  );

  const inn1 = scorecard.innings[0];
  assert.equal(inn1.wickets, 1); // RETIRED_HURT not counted as team wicket
  assert.equal(inn1.bowlingRows[0].wickets, 0); // neither RETIRED_HURT nor RUN_OUT credited to bowler
  assert.equal(inn1.battingRows.find((b) => b.playerId === 1)?.notOut, true);
  assert.equal(inn1.battingRows.find((b) => b.playerId === 2)?.notOut, false);

  const inn2 = scorecard.innings[1];
  assert.equal(inn2.totalRuns, 6); // Super Over ball excluded from 2nd innings
  assert.equal(inn2.oversDisplay, "0.1");
});

test("Table Tennis doubles rotation advances sequentially without skipping in deuce", () => {
  const events: Array<{ seq: number; occurredAt: number; eventType: string; payloadJson: Record<string, unknown> }> = [
    {
      seq: 1,
      occurredAt: 1000,
      eventType: "SET_FORMAT",
      payloadJson: { discipline: "DOUBLES" },
    },
    {
      seq: 2,
      occurredAt: 1500,
      eventType: "SET_DOUBLES_PAIR",
      payloadJson: { a1: 101, a2: 102, b1: 201, b2: 202 },
    },
  ];
  let seq = 3;
  for (let i = 0; i < 10; i++) {
    events.push({ seq: seq++, occurredAt: seq * 1000, eventType: "POINT", payloadJson: { side: "A" } });
    events.push({ seq: seq++, occurredAt: seq * 1000, eventType: "POINT", payloadJson: { side: "B" } });
  }
  const at10_10 = reduceMatchEvents("table_tennis", events).detail as {
    activeServerPlayerId: number;
    activeReceiverPlayerId: number;
  };
  events.push({ seq: seq++, occurredAt: seq * 1000, eventType: "POINT", payloadJson: { side: "A" } });
  const at11_10 = reduceMatchEvents("table_tennis", events).detail as {
    activeServerPlayerId: number;
    activeReceiverPlayerId: number;
  };
  events.push({ seq: seq++, occurredAt: seq * 1000, eventType: "POINT", payloadJson: { side: "B" } });
  const at11_11 = reduceMatchEvents("table_tennis", events).detail as {
    activeServerPlayerId: number;
    activeReceiverPlayerId: number;
  };

  // Cycle at 10-10 (step 10 % 4 = 2: A2->B2), 11-10 (step 3: B2->A1), 11-11 (step 0: A1->B1)
  assert.deepEqual([at10_10.activeServerPlayerId, at10_10.activeReceiverPlayerId], [102, 202]);
  assert.deepEqual([at11_10.activeServerPlayerId, at11_10.activeReceiverPlayerId], [202, 101]);
  assert.deepEqual([at11_11.activeServerPlayerId, at11_11.activeReceiverPlayerId], [101, 201]);
});

test("Chess ARMAGEDDON_SPAWNED defaults to board 5 without overwriting board 1", () => {
  const derived = reduceMatchEvents("chess", [
    { seq: 1, occurredAt: 1000, eventType: "BOARD_INITIALIZED", payloadJson: { board_no: 1, white_side: "A" } },
    { seq: 2, occurredAt: 2000, eventType: "ARMAGEDDON_SPAWNED", payloadJson: { white_side: "B" } },
  ]);
  const detail = derived.detail as { boards: Array<{ boardNo: number; isArmageddon: boolean }> };
  assert.equal(detail.boards.some((b) => b.boardNo === 1 && !b.isArmageddon), true);
  assert.equal(detail.boards.some((b) => b.boardNo === 5 && b.isArmageddon), true);
});

test("reduceClockFromEvents applies CLOCK_NUDGE cleanly", () => {
  const clock = reduceClockFromEvents([
    { seq: 1, occurredAt: 1000, eventType: "CLOCK_START", payloadJson: { anchorEpochMs: 1000 } },
    { seq: 2, occurredAt: 3000, eventType: "CLOCK_NUDGE", payloadJson: { deltaMs: 5000 } },
    { seq: 3, occurredAt: 4000, eventType: "CLOCK_PAUSE", payloadJson: {} },
  ]);
  assert.equal(clock.running, false);
  assert.equal(clock.accumulatedMs, 8000);
});

test("computeMottContendersForSport scores Cricket runs, wickets, fielding dismissals, and track", () => {
  const contenders = computeMottContendersForSport({
    sportSlug: "cricket",
    completedMatches: [
      {
        id: 1,
        teamAId: 10,
        teamBId: 20,
        motmPlayerProfileId: 101,
        lineupAJson: [101],
        lineupBJson: [201, 202],
      },
    ],
    matchEvents: [
      {
        matchId: 1,
        eventType: "BALL",
        voided: false,
        payloadJson: { side: "A", runs: 6, batterId: 101, bowlerId: 201 },
      },
      {
        matchId: 1,
        eventType: "BALL",
        voided: false,
        payloadJson: {
          side: "A",
          runs: 0,
          wicket: true,
          wicketType: "CAUGHT",
          batterId: 101,
          bowlerId: 201,
          fielderId: 202,
        },
      },
    ],
    mvpByMatchId: {},
    rosterNameMap: {
      101: { name: "Batter A", teamId: 10 },
      201: { name: "Bowler B", teamId: 20 },
      202: { name: "Fielder B", teamId: 20 },
    },
    teamMap: {
      10: { name: "Boys Alpha", track: "BOYS" },
      20: { name: "Boys Beta", track: "BOYS" },
    },
  });

  const batter = contenders.find((c) => c.playerProfileId === 101)!;
  const bowler = contenders.find((c) => c.playerProfileId === 201)!;
  const fielder = contenders.find((c) => c.playerProfileId === 202)!;
  assert.equal(batter.points, 16); // 10 MOTM + 6 runs
  assert.equal(batter.track, "BOYS");
  assert.equal(bowler.points, 15); // 1 wicket * 15
  assert.equal(fielder.points, 8); // 1 catch * 8
});

test("computeMottContendersForSport awards Football clean sheets only to lineup + subbed-in players", () => {
  const contenders = computeMottContendersForSport({
    sportSlug: "football",
    completedMatches: [
      {
        id: 2,
        teamAId: 30,
        teamBId: 40,
        motmPlayerProfileId: null,
        lineupAJson: [301],
        lineupBJson: [401],
      },
    ],
    matchEvents: [
      {
        matchId: 2,
        eventType: "GOAL",
        voided: false,
        payloadJson: { side: "A", scorerId: 301, assistId: 302 },
      },
      {
        matchId: 2,
        eventType: "SUB",
        voided: false,
        payloadJson: { side: "A", playerInId: 302 },
      },
    ],
    mvpByMatchId: {},
    rosterNameMap: {
      301: { name: "Starter", teamId: 30 },
      302: { name: "Subbed In", teamId: 30 },
      303: { name: "Unused Bench", teamId: 30 },
      401: { name: "Opponent", teamId: 40 },
    },
    teamMap: {
      30: { name: "Girls Lions", track: "GIRLS" },
      40: { name: "Girls Tigers", track: "GIRLS" },
    },
  });

  const starter = contenders.find((c) => c.playerProfileId === 301)!;
  const subbedIn = contenders.find((c) => c.playerProfileId === 302)!;
  const bench = contenders.find((c) => c.playerProfileId === 303);
  assert.equal(starter.cleanSheets, 1);
  assert.equal(starter.points, 8); // 5 goal + 3 clean sheet
  assert.equal(starter.track, "GIRLS");
  assert.equal(subbedIn.cleanSheets, 1);
  assert.equal(subbedIn.points, 6); // 3 assist + 3 clean sheet
  assert.equal(bench, undefined); // unused bench player receives no clean sheet
});

test("computeMottContendersForSport attributes Kabaddi actions to raiderId/defenderId", () => {
  const contenders = computeMottContendersForSport({
    sportSlug: "kabaddi",
    completedMatches: [
      {
        id: 3,
        teamAId: 50,
        teamBId: 60,
        motmPlayerProfileId: 501,
        lineupAJson: [501],
        lineupBJson: [601],
      },
    ],
    matchEvents: [
      {
        matchId: 3,
        eventType: "RAID_COMPLETED",
        voided: false,
        payloadJson: { side: "A", raiderId: 501, defenderId: 601 },
      },
    ],
    mvpByMatchId: {},
    rosterNameMap: {
      501: { name: "Raider", teamId: 50 },
      601: { name: "Defender", teamId: 60 },
    },
    teamMap: {
      50: { name: "Titans", track: "COMBINED" },
      60: { name: "Falcons", track: "COMBINED" },
    },
  });

  assert.equal(contenders.find((c) => c.playerProfileId === 501)?.points, 12); // 10 MOTM + 2 action
  assert.equal(contenders.find((c) => c.playerProfileId === 601)?.points, 2); // 2 action
});
