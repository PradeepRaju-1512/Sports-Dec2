import test from "node:test";
import assert from "node:assert/strict";
import {
  computeMaxAllowedBid,
  isAllowedMatchEventType,
  isMatchEventPayloadWithinLimit,
  MAX_MATCH_EVENT_PAYLOAD_BYTES,
  validateUrgentBannerWords,
} from "../shared/validation.ts";
import {
  detectAllowedUploadMime,
  detectImageMimeFromBuffer,
  isWeakSessionSecret,
} from "../server/lib/security.ts";
import { computeRequestPayloadHash, sanitizeCsvCell } from "../server/lib/http.ts";
import { isTrustedUploadUrl } from "../server/lib/storage.ts";
import { computeSemesterRollover } from "../shared/academic.ts";

test("Urgent alert banner enforces strict <= 5 words", () => {
  assert.equal(validateUrgentBannerWords("CRICKET SEMIS LIVE NOW").valid, true);
  assert.equal(validateUrgentBannerWords("MAIN GROUND CLOSED FOR RAIN TODAY").valid, false);
  assert.equal(validateUrgentBannerWords("   ").valid, false);
});

test("Auction purse guardrail calculates Max Allowed Bid without double-counting overlapping quotas", () => {
  // Franchise needs min 11 players, currently has 8 (needs 3 more total).
  // Already has 2 CLUB (min 3 -> deficit 1) and 3 NON_CLUB (min 4 -> deficit 1).
  // Bidding on a CLUB player: after acquisition -> 9 squad, 3 CLUB (deficit 0), 3 NON_CLUB (deficit 1),
  // 1 more general slot needed beyond non-club deficit -> reserve = 1*200 (non-club) + 1*200 (min base) = 400.
  const res = computeMaxAllowedBid({
    remainingPurse: 5000,
    currentSquadCount: 8,
    currentClubCount: 2,
    currentNonClubCount: 3,
    minSquad: 11,
    maxSquad: 15,
    minClubQuota: 3,
    minNonClubQuota: 4,
    clubBasePrice: 500,
    nonClubBasePrice: 200,
    candidateClass: "CLUB",
  });

  assert.equal(res.eligible, true);
  assert.equal(res.requiredReserve, 400);
  assert.equal(res.maxAllowedBid, 4600);
});

test("Security helpers enforce magic-byte image checks and strong session secrets", () => {
  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const svgSpoof = Buffer.from("<svg onload=alert(1)></svg>");
  assert.equal(detectImageMimeFromBuffer(pngBuf), "image/png");
  assert.equal(detectImageMimeFromBuffer(svgSpoof), null);
  assert.equal(detectAllowedUploadMime(svgSpoof), null);

  assert.equal(isWeakSessionSecret("short"), true);
  assert.equal(isWeakSessionSecret("iiitt_local_dev_secret_change_in_prod_2026"), true);
  assert.equal(isWeakSessionSecret("a9F!k2Lm#8Qp$4Vz7Xw1Yb6Nc3Rt0Gh5Jk"), false);
});

test("Controlled Academic Year rollover is idempotent per year, graduates 4TH BTech & 2ND MTech to ALUMNI, and skips non-students", () => {
  // B.Tech 1ST -> 2ND -> 3RD -> 4TH -> GRADUATE (ALUMNI)
  const btech1 = computeSemesterRollover(
    {
      accountType: "STUDENT",
      programType: "BTECH",
      currentSemester: 1,
      lastIncrementedTerm: null,
      isGraduated: false,
    },
    "AY_2027_28"
  );
  assert.deepEqual(btech1, {
    action: "ADVANCE",
    nextSemester: 3,
    nextBatch: "2ND",
    isGraduated: false,
    lastIncrementedTerm: "AY_2027_28",
  });

  // Same academic year rollover must be skipped (idempotent)
  const repeat = computeSemesterRollover(
    {
      accountType: "STUDENT",
      programType: "BTECH",
      currentSemester: 3,
      lastIncrementedTerm: "AY_2027_28",
      isGraduated: false,
    },
    "AY_2027_28"
  );
  assert.deepEqual(repeat, { action: "SKIP", reason: "ALREADY_ROLLED" });

  const btech2 = computeSemesterRollover(
    {
      accountType: "STUDENT",
      programType: "BTECH",
      currentSemester: 3,
      lastIncrementedTerm: "AY_2027_28",
      isGraduated: false,
    },
    "AY_2028_29"
  );
  assert.deepEqual(btech2, {
    action: "ADVANCE",
    nextSemester: 5,
    nextBatch: "3RD",
    isGraduated: false,
    lastIncrementedTerm: "AY_2028_29",
  });

  const btech3 = computeSemesterRollover(
    {
      accountType: "STUDENT",
      programType: "BTECH",
      currentSemester: 5,
      lastIncrementedTerm: "AY_2028_29",
      isGraduated: false,
    },
    "AY_2029_30"
  );
  assert.deepEqual(btech3, {
    action: "ADVANCE",
    nextSemester: 7,
    nextBatch: "4TH",
    isGraduated: false,
    lastIncrementedTerm: "AY_2029_30",
  });

  // B.Tech 4TH year graduates to ALUMNI
  const btechGrad = computeSemesterRollover(
    {
      accountType: "STUDENT",
      programType: "BTECH",
      currentSemester: 7,
      lastIncrementedTerm: "AY_2029_30",
      isGraduated: false,
    },
    "AY_2030_31"
  );
  assert.deepEqual(btechGrad, {
    action: "GRADUATE",
    nextSemester: 8,
    nextBatch: "ALUMNI",
    isGraduated: true,
    lastIncrementedTerm: "AY_2030_31",
  });

  // M.Tech 2-year progression: Sem 1 -> Sem 3 -> GRADUATE (ALUMNI)
  const mtech1 = computeSemesterRollover(
    {
      accountType: "STUDENT",
      programType: "MTECH",
      currentSemester: 1,
      lastIncrementedTerm: null,
      isGraduated: false,
    },
    "AY_2027_28"
  );
  assert.deepEqual(mtech1, {
    action: "ADVANCE",
    nextSemester: 3,
    nextBatch: "MTECH",
    isGraduated: false,
    lastIncrementedTerm: "AY_2027_28",
  });

  const mtechGrad = computeSemesterRollover(
    {
      accountType: "STUDENT",
      programType: "MTECH",
      currentSemester: 3,
      lastIncrementedTerm: "AY_2027_28",
      isGraduated: false,
    },
    "AY_2028_29"
  );
  assert.deepEqual(mtechGrad, {
    action: "GRADUATE",
    nextSemester: 4,
    nextBatch: "ALUMNI",
    isGraduated: true,
    lastIncrementedTerm: "AY_2028_29",
  });

  // Already graduated skipped
  const alreadyGrad = computeSemesterRollover(
    {
      accountType: "STUDENT",
      programType: "BTECH",
      currentSemester: 8,
      lastIncrementedTerm: "AY_2027_28",
      isGraduated: true,
    },
    "AY_2028_29"
  );
  assert.deepEqual(alreadyGrad, { action: "SKIP", reason: "ALREADY_GRADUATED" });

  // Non-student accounts skipped
  const faculty = computeSemesterRollover(
    {
      accountType: "FACULTY",
      programType: "BTECH",
      currentSemester: 1,
      lastIncrementedTerm: null,
      isGraduated: false,
    },
    "AY_2027_28"
  );
  assert.deepEqual(faculty, { action: "SKIP", reason: "NON_STUDENT" });
});

test("Idempotency payload hash is canonical and upload URL trust check rejects external URLs", () => {
  const hashA = computeRequestPayloadHash({ amount: 500, franchiseId: 2 });
  const hashB = computeRequestPayloadHash({ franchiseId: 2, amount: 500 });
  const hashC = computeRequestPayloadHash({ franchiseId: 2, amount: 600 });

  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashC);

  assert.equal(isTrustedUploadUrl("/uploads/players/avatar.png"), true);
  assert.equal(isTrustedUploadUrl("/assets/logo.png"), true);
  assert.equal(isTrustedUploadUrl("https://evil.example.com/avatar.png"), false);
  assert.equal(isTrustedUploadUrl("javascript:alert(1)"), false);
});

test("Match eventType whitelist and payload size cap enforce sport-specific rules", () => {
  // Valid sport-specific events
  assert.equal(isAllowedMatchEventType("cricket", "BALL"), true);
  assert.equal(isAllowedMatchEventType("football", "GOAL"), true);
  assert.equal(isAllowedMatchEventType("chess", "MOVE_PLAYED"), true);
  assert.equal(isAllowedMatchEventType("kabaddi", "RAID_COMPLETED"), true);

  // Common lifecycle & replay events allowed across sports
  assert.equal(isAllowedMatchEventType("cricket", "MATCH_START"), true);
  assert.equal(isAllowedMatchEventType("badminton", "CUSTOM_NOTE"), true);
  assert.equal(isAllowedMatchEventType("badminton", "LET_REPLAY"), true);
  assert.equal(isAllowedMatchEventType("table_tennis", "LET_REPLAY"), true);
  assert.equal(isAllowedMatchEventType("volleyball", "REPLAY_LET"), true);
  assert.equal(isAllowedMatchEventType("throwball", "REPLAY_LET"), true);

  // Cross-sport or arbitrary eventTypes rejected
  assert.equal(isAllowedMatchEventType("cricket", "GOAL"), false);
  assert.equal(isAllowedMatchEventType("football", "BALL"), false);
  assert.equal(isAllowedMatchEventType("chess", "DROP_TABLE"), false);

  // Payload size cap (8 KB / 8,192 bytes)
  assert.equal(isMatchEventPayloadWithinLimit({ runs: 4 }), true);
  assert.equal(
    isMatchEventPayloadWithinLimit({ note: "x".repeat(MAX_MATCH_EVENT_PAYLOAD_BYTES) }),
    false
  );

  // CSV formula-injection sanitization
  assert.equal(sanitizeCsvCell("=SUM(A1:A2)"), `"'=SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell("@cmd"), `"'@cmd"`);
  assert.equal(sanitizeCsvCell("221101"), `"221101"`);
});
