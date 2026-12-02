import test from "node:test";
import assert from "node:assert/strict";
import type { SessionActor } from "../server/middleware/auth.ts";
import {
  canDecideClubInduction,
  canEvaluateClubTrial,
  canManageCampusOps,
  canManageClubActivity,
  canOperateAuction,
  canPostNotice,
  canScoreMatch,
  hasGlobalSportsAuthority,
  hasRole,
  isFacultyAdvisor,
  isSportsSecretary,
} from "../server/middleware/rbac.ts";

type RoleSeed = {
  id?: number;
  roleCode: string;
  clubId?: number | null;
  batchScope?: string | null;
  tournamentId?: number | null;
  auctionId?: number | null;
  matchId?: number | null;
};

function makeActor(id: number, roles: RoleSeed[]): SessionActor {
  return {
    id,
    email: `user${id}@iiitt.ac.in`,
    name: `User ${id}`,
    rollNumber: `2311${id}`,
    batch: "3RD",
    hostel: null,
    avatarUrl: null,
    qrCodeToken: `IIITT-QR-${id}`,
    accountType: "STUDENT",
    onboardingComplete: true,
    playerProfileId: id,
    roles: roles.map((r, idx) => ({
      id: r.id ?? idx + 1,
      roleCode: r.roleCode,
      clubId: r.clubId ?? null,
      batchScope: r.batchScope ?? null,
      tournamentId: r.tournamentId ?? null,
      auctionId: r.auctionId ?? null,
      matchId: r.matchId ?? null,
    })),
  } as SessionActor;
}

test("SUPER_ADMIN is strictly isolated from institute sports authority", () => {
  const superAdmin = makeActor(1, [{ roleCode: "SUPER_ADMIN" }]);

  assert.equal(hasRole(superAdmin, "SUPER_ADMIN"), true);
  assert.equal(hasGlobalSportsAuthority(superAdmin), false);
  assert.equal(canManageClubActivity(superAdmin, 1), false);
  assert.equal(canDecideClubInduction(superAdmin, 1), false);
  assert.equal(canScoreMatch(superAdmin, 99), false);
  assert.equal(canOperateAuction(superAdmin, 1), false);
  assert.equal(canManageCampusOps(superAdmin), false);
  assert.equal(canPostNotice(superAdmin, 1), false);
});

test("FACULTY_ADVISOR and SPORTS_SECRETARY hold global sports authority; guests and students do not", () => {
  const faculty = makeActor(2, [{ roleCode: "FACULTY_ADVISOR" }]);
  const secretary = makeActor(3, [{ roleCode: "SPORTS_SECRETARY" }]);
  const student = makeActor(4, [{ roleCode: "STUDENT" }]);

  assert.equal(hasGlobalSportsAuthority(null), false);
  assert.equal(hasGlobalSportsAuthority(student), false);
  assert.equal(hasGlobalSportsAuthority(faculty), true);
  assert.equal(hasGlobalSportsAuthority(secretary), true);
  assert.equal(isFacultyAdvisor(faculty), true);
  assert.equal(isFacultyAdvisor(secretary), false);
  assert.equal(isSportsSecretary(secretary), true);
  assert.equal(isSportsSecretary(faculty), false);
});

test("CLUB_SECRETARY permissions are strictly scoped to their assigned club", () => {
  const cricketSec = makeActor(10, [{ roleCode: "CLUB_SECRETARY", clubId: 1 }]);

  assert.equal(canManageClubActivity(cricketSec, 1, "2ND"), true);
  assert.equal(canEvaluateClubTrial(cricketSec, 1, "1ST"), true);
  assert.equal(canDecideClubInduction(cricketSec, 1), true);
  assert.equal(canPostNotice(cricketSec, 1), true);

  // Denied on other clubs and global notices
  assert.equal(canManageClubActivity(cricketSec, 2, "2ND"), false);
  assert.equal(canDecideClubInduction(cricketSec, 2), false);
  assert.equal(canPostNotice(cricketSec, 2), false);
  assert.equal(canPostNotice(cricketSec, null), false);
});

test("CLUB_COORDINATOR is batch-scoped and cannot finalize inductions or post club notices", () => {
  const secondYrCoord = makeActor(11, [
    { roleCode: "CLUB_COORDINATOR", clubId: 1, batchScope: "2ND" },
  ]);
  const allBatchCoord = makeActor(12, [
    { roleCode: "CLUB_COORDINATOR", clubId: 1, batchScope: "ALL" },
  ]);

  assert.equal(canManageClubActivity(secondYrCoord, 1, "2ND"), true);
  assert.equal(canEvaluateClubTrial(secondYrCoord, 1, "2ND"), true);
  assert.equal(canManageClubActivity(secondYrCoord, 1, "3RD"), false);
  assert.equal(canManageClubActivity(secondYrCoord, 2, "2ND"), false);

  assert.equal(canManageClubActivity(allBatchCoord, 1, "4TH"), true);
  assert.equal(canManageClubActivity(allBatchCoord, 2, "4TH"), false);

  // Coordinators evaluate trials, never finalize inductions or post official notices
  assert.equal(canDecideClubInduction(secondYrCoord, 1), false);
  assert.equal(canDecideClubInduction(allBatchCoord, 1), false);
  assert.equal(canPostNotice(allBatchCoord, 1), false);
});

test("canScoreMatch restricts live scoring to the assigned scorer or global sports authority", () => {
  const scorer = makeActor(20, [{ roleCode: "MATCH_SCORER" }]);
  const otherScorer = makeActor(21, [{ roleCode: "MATCH_SCORER" }]);
  const sportsSec = makeActor(3, [{ roleCode: "SPORTS_SECRETARY" }]);

  assert.equal(canScoreMatch(scorer, 20), true);
  assert.equal(canScoreMatch(otherScorer, 20), false);
  assert.equal(canScoreMatch(scorer, null), false);
  assert.equal(canScoreMatch(null, 20), false);
  assert.equal(canScoreMatch(sportsSec, 20), true);
  assert.equal(canScoreMatch(sportsSec, null), true);
});

test("canOperateAuction enforces per-auction scoping and supports global operators", () => {
  const scopedOp = makeActor(30, [{ roleCode: "AUCTION_OPERATOR", auctionId: 5 }]);
  const globalOp = makeActor(31, [{ roleCode: "AUCTIONEER", auctionId: null }]);
  const student = makeActor(4, [{ roleCode: "STUDENT" }]);

  assert.equal(canOperateAuction(scopedOp, 5), true);
  assert.equal(canOperateAuction(scopedOp, 6), false);
  assert.equal(canOperateAuction(globalOp, 5), true);
  assert.equal(canOperateAuction(globalOp, 6), true);
  assert.equal(canOperateAuction(student, 5), false);
  assert.equal(canOperateAuction(null, 5), false);
});

test("EQUIPMENT_STAFF can manage campus ops and notices without sports governance authority", () => {
  const staff = makeActor(40, [{ roleCode: "EQUIPMENT_STAFF" }]);

  assert.equal(canManageCampusOps(staff), true);
  assert.equal(canPostNotice(staff, null), true);
  assert.equal(hasGlobalSportsAuthority(staff), false);
  assert.equal(canDecideClubInduction(staff, 1), false);
  assert.equal(canOperateAuction(staff, 1), false);
});