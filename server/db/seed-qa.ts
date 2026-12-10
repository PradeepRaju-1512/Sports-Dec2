import "dotenv/config";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, pool } from "./index.ts";
import {
  users,
  playerProfiles,
  userRoles,
  roleRequests,
  sports,
  sportsClubs,
  clubMemberships,
  tournaments,
  tournamentSports,
  teams,
  teamRosters,
  standings,
  matches,
  matchEvents,
  auctions,
  auctionRounds,
  auctionFranchises,
  auctionRegistrations,
  auctionTeamRegistrations,
} from "./schema.ts";
import { runSeed } from "./seed.ts";
import { defaultSemesterForBatch } from "../../shared/academic.ts";
import { reduceMatchEvents } from "../../shared/scoring/reducers/index.ts";
import type { SportId } from "../../shared/scoring/types.ts";

function assertSafeQaSeed(): void {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_PROD_RESET !== "true") {
    throw new Error(
      "Refusing to run QA seed in production (set ALLOW_PROD_RESET=true to override explicitly)."
    );
  }
}

const QA_FIRST_NAMES_BOYS = [
  "Siddharth", "Pranav", "Harshvardhan", "Kunal", "Aditya", "Varun", "Manish",
  "Surya", "Yash", "Tejas", "Aryan", "Dhruv", "Karthikeya", "Nitin", "Samarth",
  "Raghav", "Akash", "Vivek", "Tarun", "Gaurav", "Shubham", "Mayank", "Abhishek",
];

const QA_FIRST_NAMES_GIRLS = [
  "Shreya", "Nandini", "Divya", "Kavya", "Pooja", "Sneha", "Aishwarya",
  "Bhavana", "Harini", "Keerthana", "Lakshmi", "Madhuri", "Niharika", "Pavithra",
  "Rashmi", "Sahana", "Swathi", "Vaishnavi", "Yamini", "Anjali", "Deepika", "Sana",
];

const QA_LAST_NAMES = [
  "Subramanian", "Krishnamurthy", "Ranganathan", "Desai", "Kulkarni", "Chatterjee",
  "Venkatesh", "Bhattacharya", "Natarajan", "Rajagopal", "Srinivasan", "Pattnaik",
  "Sundaram", "Prakash", "Agarwal", "Banerjee", "Choudhary", "Mahajan", "Rao", "Pillai",
];

const BRANCH_CODES = ["CSE", "ECE", "ME", "DS"] as const;
const BATCH_DEFS = [
  { batch: "1ST", prefix: "25", programType: "BTECH", sem: defaultSemesterForBatch("1ST") },
  { batch: "2ND", prefix: "24", programType: "BTECH", sem: defaultSemesterForBatch("2ND") },
  { batch: "3RD", prefix: "23", programType: "BTECH", sem: defaultSemesterForBatch("3RD") },
  { batch: "4TH", prefix: "22", programType: "BTECH", sem: defaultSemesterForBatch("4TH") },
  { batch: "MTECH", prefix: "25", programType: "MTECH", sem: defaultSemesterForBatch("MTECH") },
] as const;

const HOSTELS_BOYS = ["Satpura Hostel", "Vindhya Hostel", "Cauvery Hostel"] as const;
const HOSTELS_GIRLS = ["Narmada Hostel", "Godavari Hostel"] as const;

const OFFICIAL_CLUB_SLUGS = [
  "cricket",
  "football",
  "volleyball",
  "kho_kho",
  "kabaddi",
  "badminton",
  "table_tennis",
  "carrom",
  "chess",
] as const;

const ALL_SPORT_SLUGS: SportId[] = [
  "cricket",
  "football",
  "volleyball",
  "kho_kho",
  "kabaddi",
  "badminton",
  "table_tennis",
  "carrom",
  "chess",
  "throwball",
];

function buildEventsForLiveSport(
  slug: SportId,
  lineupA: number[],
  lineupB: number[]
): Array<{ eventType: string; payloadJson: Record<string, unknown> }> {
  const a0 = lineupA[0] ?? 1;
  const a1 = lineupA[1] ?? a0;
  const b0 = lineupB[0] ?? 2;
  const b1 = lineupB[1] ?? b0;

  switch (slug) {
    case "cricket":
      return [
        { eventType: "SET_PLAYERS", payloadJson: { strikerId: a0, nonStrikerId: a1, bowlerId: b0 } },
        { eventType: "BALL", payloadJson: { side: "A", runs: 4, extraType: null, wicket: false, batterId: a0, bowlerId: b0 } },
        { eventType: "BALL", payloadJson: { side: "A", runs: 1, extraType: null, wicket: false, batterId: a0, bowlerId: b0 } },
        { eventType: "BALL", payloadJson: { side: "A", runs: 6, extraType: null, wicket: false, batterId: a1, bowlerId: b0 } },
        { eventType: "BALL", payloadJson: { side: "A", runs: 2, extraType: null, wicket: false, batterId: a1, bowlerId: b0 } },
        { eventType: "BALL", payloadJson: { side: "A", runs: 0, extraType: "WD", wicket: false, batterId: a1, bowlerId: b0 } },
      ];
    case "football":
      return [
        { eventType: "PERIOD", payloadJson: { period: "1H" } },
        { eventType: "GOAL", payloadJson: { side: "A", scorerId: a0, assistId: a1, goalType: "OPEN_PLAY", minute: 14 } },
        { eventType: "CARD", payloadJson: { side: "B", playerId: b0, card: "YELLOW", reason: "Tactical foul", minute: 27 } },
        { eventType: "GOAL", payloadJson: { side: "B", scorerId: b1, goalType: "OPEN_PLAY", minute: 38 } },
        { eventType: "PERIOD", payloadJson: { period: "2H" } },
        { eventType: "GOAL", payloadJson: { side: "A", scorerId: a1, assistId: a0, goalType: "HEADER", minute: 56 } },
      ];
    case "volleyball":
      return [
        { eventType: "SET_CONFIG", payloadJson: { bestOf: 3, setTarget: 25, deciderTarget: 15 } },
        { eventType: "SET_SERVER", payloadJson: { side: "A" } },
        { eventType: "POINT", payloadJson: { side: "A", reason: "Spike kill" } },
        { eventType: "POINT", payloadJson: { side: "A", reason: "Service ace" } },
        { eventType: "POINT", payloadJson: { side: "B", reason: "Block point" } },
        { eventType: "POINT", payloadJson: { side: "A", reason: "Quick attack" } },
      ];
    case "kho_kho":
      return [
        { eventType: "SET_FORMAT", payloadJson: { turnMinutes: 9, totalTurns: 4 } },
        { eventType: "SET_TOSS", payloadJson: { winnerSide: "A", choice: "CHASE" } },
        { eventType: "DISMISSAL", payloadJson: { side: "A", method: "POLE_DIVE", points: 1, defenderId: b0 } },
        { eventType: "DISMISSAL", payloadJson: { side: "A", method: "SKY_DIVE", points: 1, defenderId: b1 } },
        { eventType: "FOUL", payloadJson: { side: "A", foulType: "EARLY_GET_UP" } },
      ];
    case "kabaddi":
      return [
        { eventType: "SET_TOSS", payloadJson: { winnerSide: "A", choice: "RAID" } },
        { eventType: "RAID", payloadJson: { side: "A", raiderId: a0, touchPoints: 2, bonusPoint: 1 } },
        { eventType: "TACKLE", payloadJson: { side: "B", defenderId: b0, points: 1, superTackle: false } },
        { eventType: "EMPTY_RAID", payloadJson: { side: "A", raiderId: a1 } },
        { eventType: "RAID", payloadJson: { side: "B", raiderId: b1, touchPoints: 1, bonusPoint: 0 } },
      ];
    case "badminton":
      return [
        { eventType: "SET_FORMAT", payloadJson: { bestOf: 3, pointsToWin: 21, capPoints: 30 } },
        { eventType: "SET_TOSS", payloadJson: { winnerSide: "A", serverSide: "A" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
        { eventType: "POINT", payloadJson: { side: "B" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
      ];
    case "table_tennis":
      return [
        { eventType: "SET_FORMAT", payloadJson: { bestOf: 5, pointsToWin: 11 } },
        { eventType: "SET_TOSS", payloadJson: { winnerSide: "A", firstServerSide: "A" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
        { eventType: "POINT", payloadJson: { side: "B" } },
        { eventType: "POINT", payloadJson: { side: "B" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
      ];
    case "carrom":
      return [
        { eventType: "BOARD_RESULT", payloadJson: { boardNumber: 1, winner: "A", points: 7, queenCovered: true } },
        { eventType: "BOARD_RESULT", payloadJson: { boardNumber: 2, winner: "B", points: 4, queenCovered: false } },
        { eventType: "BOARD_RESULT", payloadJson: { boardNumber: 3, winner: "A", points: 5, queenCovered: false } },
      ];
    case "chess":
      return [
        { eventType: "BOARD_INITIALIZED", payloadJson: { board_no: 1, white_side: "A", white_player_id: a0, black_player_id: b0, time_control: "15+10" } },
        { eventType: "BOARD_INITIALIZED", payloadJson: { board_no: 2, white_side: "B", white_player_id: b1, black_player_id: a1, time_control: "15+10" } },
        { eventType: "MOVE_PLAYED", payloadJson: { board_no: 1, san: "e4" } },
        { eventType: "MOVE_PLAYED", payloadJson: { board_no: 1, san: "c5" } },
        { eventType: "MOVE_PLAYED", payloadJson: { board_no: 1, san: "Nf3" } },
      ];
    case "throwball":
      return [
        { eventType: "SET_SERVER", payloadJson: { side: "A" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
        { eventType: "POINT", payloadJson: { side: "B" } },
        { eventType: "POINT", payloadJson: { side: "A" } },
      ];
  }
}

export async function runQaSeed() {
  assertSafeQaSeed();
  console.log("[SEED-QA] Running base reset & core persona seed...");
  await runSeed({ reset: true });

  const allSports = await db.select().from(sports);
  const sportBySlug = Object.fromEntries(allSports.map((s) => [s.slug, s]));
  const allClubs = await db.select().from(sportsClubs);
  const clubBySportId = Object.fromEntries(allClubs.map((c) => [c.sportId, c]));

  const coreUsers = await db.select().from(users);
  const userByEmail = Object.fromEntries(coreUsers.map((u) => [u.email, u]));
  const secUser = userByEmail["221101@iiitt.ac.in"];
  const rohan = userByEmail["231122@iiitt.ac.in"];
  const arjun = userByEmail["231145@iiitt.ac.in"];
  const ananya = userByEmail["241105@iiitt.ac.in"];
  const kabir = userByEmail["251119@iiitt.ac.in"];
  const meera = userByEmail["241142@iiitt.ac.in"];
  const vikram = userByEmail["221114@iiitt.ac.in"];
  const priya = userByEmail["231108@iiitt.ac.in"];
  const devansh = userByEmail["221130@iiitt.ac.in"];

  if (!secUser || !rohan || !arjun || !ananya || !kabir || !meera || !vikram || !priya || !devansh) {
    throw new Error("Base seed personas missing; cannot continue QA seed.");
  }

  // ---------------------------------------------------------------------------
  // 1. Expand Student Pool (+45 realistic IIITT students -> 60+ total users)
  // ---------------------------------------------------------------------------
  console.log("[SEED-QA] Seeding 45 additional IIITT student accounts...");
  const extraUsers: Array<{
    email: string;
    name: string;
    rollNumber: string;
    batch: string;
    programType: string;
    currentSemester: number;
    gender: "BOYS" | "GIRLS";
    branch: string;
    hostel: string;
    preferredSports: string[];
  }> = [];

  for (let i = 0; i < 45; i++) {
    const isGirl = i % 2 === 1;
    const gender: "BOYS" | "GIRLS" = isGirl ? "GIRLS" : "BOYS";
    const batchDef = BATCH_DEFS[i % BATCH_DEFS.length];
    const branchIndex = (i % 4) + 1;
    const branch = BRANCH_CODES[i % BRANCH_CODES.length];
    const seq = 201 + i;
    const rollNumber = `${batchDef.prefix}${branchIndex}${String(seq).padStart(3, "0")}`;
    const first = isGirl
      ? QA_FIRST_NAMES_GIRLS[i % QA_FIRST_NAMES_GIRLS.length]
      : QA_FIRST_NAMES_BOYS[i % QA_FIRST_NAMES_BOYS.length];
    const last = QA_LAST_NAMES[(i * 3) % QA_LAST_NAMES.length];
    const hostel = isGirl
      ? HOSTELS_GIRLS[i % HOSTELS_GIRLS.length]
      : HOSTELS_BOYS[i % HOSTELS_BOYS.length];

    const sportA = ALL_SPORT_SLUGS[i % ALL_SPORT_SLUGS.length];
    const sportB = ALL_SPORT_SLUGS[(i + 3) % ALL_SPORT_SLUGS.length];

    extraUsers.push({
      email: `${rollNumber}@iiitt.ac.in`,
      name: `${first} ${last}`,
      rollNumber,
      batch: batchDef.batch,
      programType: batchDef.programType,
      currentSemester: batchDef.sem,
      gender,
      branch,
      hostel,
      preferredSports: [sportA, sportB],
    });
  }

  for (const stu of extraUsers) {
    const [insertedUser] = await db
      .insert(users)
      .values({
        email: stu.email,
        name: stu.name,
        rollNumber: stu.rollNumber,
        batch: stu.batch,
        programType: stu.programType,
        currentSemester: stu.currentSemester,
        gender: stu.gender,
        hostel: stu.hostel,
        qrCodeToken: `IIITT-QA-${stu.rollNumber}`,
        accountType: "STUDENT",
        onboardingComplete: true,
      })
      .onConflictDoNothing()
      .returning();

    if (insertedUser) {
      await db
        .insert(playerProfiles)
        .values({
          userId: insertedUser.id,
          displayName: insertedUser.name,
          batch: insertedUser.batch,
          programType: insertedUser.programType,
          currentSemester: insertedUser.currentSemester,
          gender: insertedUser.gender,
          branch: stu.branch,
          rollNumber: insertedUser.rollNumber,
          bio: `${insertedUser.batch} Year ${stu.branch} student athlete at IIIT Tiruchirappalli.`,
          preferredSports: stu.preferredSports,
          visibility: "PUBLIC",
          isClaimed: true,
        })
        .onConflictDoNothing();

      await db.insert(userRoles).values({
        userId: insertedUser.id,
        roleCode: "STUDENT",
        grantedBy: secUser.id,
        active: true,
      });
    }
  }

  const allUsersAfter = await db.select().from(users);
  const allStudents = allUsersAfter.filter((u) => u.accountType === "STUDENT");
  const allProfilesAfter = await db.select().from(playerProfiles);
  const profileByUserId = Object.fromEntries(
    allProfilesAfter.filter((p) => p.userId !== null).map((p) => [p.userId!, p])
  );

  // ---------------------------------------------------------------------------
  // 2. Open Club Inductions & Seed ~35 Pending / Trial / Inducted Applications
  // ---------------------------------------------------------------------------
  console.log("[SEED-QA] Opening inductions on all 9 official clubs & seeding queues...");
  await db.update(sportsClubs).set({ inductionOpen: true });

  const existingMemberships = await db.select().from(clubMemberships);
  const membershipSet = new Set(
    existingMemberships.map((m) => `${m.clubId}:${m.playerProfileId}`)
  );

  let membershipApplicationsSeeded = 0;
  const qaPool = allStudents.filter((u) => u.email.endsWith("@iiitt.ac.in") && u.rollNumber && Number(u.rollNumber.slice(-3)) >= 201);

  for (let idx = 0; idx < 36; idx++) {
    const clubSlug = OFFICIAL_CLUB_SLUGS[idx % OFFICIAL_CLUB_SLUGS.length];
    const sport = sportBySlug[clubSlug];
    const club = sport ? clubBySportId[sport.id] : undefined;
    const student = qaPool[(idx * 7) % qaPool.length];
    const profile = student ? profileByUserId[student.id] : undefined;
    if (!club || !student || !profile) continue;

    const key = `${club.id}:${profile.id}`;
    if (membershipSet.has(key)) continue;
    membershipSet.add(key);

    const mod = idx % 3;
    if (mod === 0) {
      await db.insert(clubMemberships).values({
        clubId: club.id,
        playerProfileId: profile.id,
        role: "MEMBER",
        status: "APPLIED",
        trialNotes: `Applied for ${club.name} (${student.batch} batch) — eager for trials.`,
      });
    } else if (mod === 1) {
      await db.insert(clubMemberships).values({
        clubId: club.id,
        playerProfileId: profile.id,
        role: "MEMBER",
        status: "TRIAL_ATTENDED",
        trialNotes: `Strong fundamentals and court/field awareness observed during batch trials.`,
        evaluationScore: 7 + (idx % 4),
        evaluatedBy: arjun.id,
      });
    } else {
      await db.insert(clubMemberships).values({
        clubId: club.id,
        playerProfileId: profile.id,
        role: "MEMBER",
        status: "INDUCTED",
        trialNotes: `Cleared official ${club.name} selection trials.`,
        evaluationScore: 8 + (idx % 3),
        evaluatedBy: arjun.id,
        approvedBy: secUser.id,
        inductedAt: new Date(),
      });
    }
    membershipApplicationsSeeded++;
  }

  // ---------------------------------------------------------------------------
  // 3. Active Tournament: Ensure All 10 Sports Included, Future Deadlines & Teams
  // ---------------------------------------------------------------------------
  console.log("[SEED-QA] Configuring active tournament across all 10 sports...");
  const [currentTournament] = await db
    .select()
    .from(tournaments)
    .where(eq(tournaments.isCurrent, true))
    .limit(1);

  if (!currentTournament) {
    throw new Error("No current tournament found after base seed.");
  }

  const deadline7Days = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const existingTs = await db
    .select()
    .from(tournamentSports)
    .where(eq(tournamentSports.tournamentId, currentTournament.id));
  const tsBySportId = Object.fromEntries(existingTs.map((ts) => [ts.sportId, ts]));

  for (const slug of ALL_SPORT_SLUGS) {
    const sport = sportBySlug[slug];
    if (!sport) continue;
    const minSquad = slug === "cricket" || slug === "football" ? 5 : 2;
    const maxSquad = slug === "cricket" || slug === "football" ? 15 : 10;

    if (tsBySportId[sport.id]) {
      await db
        .update(tournamentSports)
        .set({ registrationDeadline: deadline7Days })
        .where(eq(tournamentSports.id, tsBySportId[sport.id].id));
    } else {
      await db.insert(tournamentSports).values({
        tournamentId: currentTournament.id,
        sportId: sport.id,
        format: "GROUP_KNOCKOUT",
        minSquadSize: minSquad,
        maxSquadSize: maxSquad,
        registrationDeadline: deadline7Days,
      });
    }
  }

  // Seed at least 2 APPROVED teams per sport (and add 4 SUBMITTED + 2 CHANGES_REQUESTED)
  const existingTeams = await db
    .select()
    .from(teams)
    .where(eq(teams.tournamentId, currentTournament.id));

  const approvedBySport = new Map<number, typeof existingTeams>();
  for (const t of existingTeams) {
    if (t.submissionStatus === "APPROVED" || t.submissionStatus === "LOCKED") {
      const list = approvedBySport.get(t.sportId) ?? [];
      list.push(t);
      approvedBySport.set(t.sportId, list);
    }
  }

  const teamTemplates = [
    { name: "Cauvery Titans", shortCode: "CTN", color: "#B91C1C" },
    { name: "Agni Warriors", shortCode: "AGW", color: "#D97706" },
    { name: "Vindhya Blazers", shortCode: "VNB", color: "#0284C7" },
    { name: "Satpura Strikers", shortCode: "SPT", color: "#059669" },
  ];

  let teamsAdded = 0;
  for (const slug of ALL_SPORT_SLUGS) {
    const sport = sportBySlug[slug];
    if (!sport) continue;
    const currentApproved = approvedBySport.get(sport.id) ?? [];
    let needed = Math.max(0, 2 - currentApproved.length);

    for (let k = 0; k < needed; k++) {
      const tpl = teamTemplates[(currentApproved.length + k) % teamTemplates.length];
      const captain = qaPool[(sport.id * 5 + k) % qaPool.length] ?? kabir;
      const [newTeam] = await db
        .insert(teams)
        .values({
          tournamentId: currentTournament.id,
          sportId: sport.id,
          name: `${tpl.name} (${sport.name.split(" ")[0]})`,
          shortCode: tpl.shortCode,
          accentColor: tpl.color,
          captainUserId: captain.id,
          track: "COMBINED",
          submissionStatus: "APPROVED",
          reviewedBy: secUser.id,
        })
        .returning();

      const rosterCandidates = qaPool.slice((sport.id * 3 + k * 5) % 25, ((sport.id * 3 + k * 5) % 25) + 6);
      const rosterValues = rosterCandidates
        .map((u, rIdx) => {
          const prof = profileByUserId[u.id];
          if (!prof) return null;
          return {
            teamId: newTeam.id,
            playerProfileId: prof.id,
            jerseyNumber: 7 + rIdx,
            isCaptain: u.id === captain.id,
          };
        })
        .filter((v): v is NonNullable<typeof v> => v !== null);

      if (rosterValues.length > 0) {
        await db.insert(teamRosters).values(rosterValues).onConflictDoNothing();
      }
      await db
        .insert(standings)
        .values({
          tournamentId: currentTournament.id,
          sportId: sport.id,
          teamId: newTeam.id,
          played: 0,
          won: 0,
          lost: 0,
          drawn: 0,
          points: 0,
          rank: currentApproved.length + k + 1,
        })
        .onConflictDoNothing();

      currentApproved.push(newTeam);
      approvedBySport.set(sport.id, currentApproved);
      teamsAdded++;
    }
  }

  // 4 SUBMITTED + 2 CHANGES_REQUESTED teams for Secretary review queue
  const reviewQueueDefs = [
    { slug: "football", name: "Narmada Rangers FC", shortCode: "NRG", status: "SUBMITTED", notes: null },
    { slug: "volleyball", name: "Chola Spikers", shortCode: "CHS", status: "SUBMITTED", notes: null },
    { slug: "kabaddi", name: "Rockfort Raiders", shortCode: "RFR", status: "SUBMITTED", notes: null },
    { slug: "badminton", name: "Trichy Shuttlers", shortCode: "TRS", status: "SUBMITTED", notes: null },
    { slug: "table_tennis", name: "Spin Masters IIITT", shortCode: "SPM", status: "CHANGES_REQUESTED", notes: "Please add at least 1 reserve player to the squad." },
    { slug: "throwball", name: "Godavari Aces", shortCode: "GDA", status: "CHANGES_REQUESTED", notes: "Verify roll number of player #4 before resubmitting." },
  ] as const;

  for (let i = 0; i < reviewQueueDefs.length; i++) {
    const def = reviewQueueDefs[i];
    const sport = sportBySlug[def.slug];
    if (!sport) continue;
    const captain = qaPool[(i * 4 + 2) % qaPool.length] ?? meera;
    const [pendingTeam] = await db
      .insert(teams)
      .values({
        tournamentId: currentTournament.id,
        sportId: sport.id,
        name: def.name,
        shortCode: def.shortCode,
        accentColor: "#B91C1C",
        captainUserId: captain.id,
        track: "COMBINED",
        submissionStatus: def.status,
        reviewNotes: def.notes,
        reviewedBy: def.status === "CHANGES_REQUESTED" ? secUser.id : null,
      })
      .returning();

    const prof = profileByUserId[captain.id];
    const prof2 = profileByUserId[qaPool[(i * 4 + 3) % qaPool.length]?.id ?? -1];
    const rows = [prof, prof2]
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((p, idx) => ({
        teamId: pendingTeam.id,
        playerProfileId: p.id,
        jerseyNumber: 10 + idx,
        isCaptain: idx === 0,
      }));
    if (rows.length > 0) {
      await db.insert(teamRosters).values(rows).onConflictDoNothing();
    }
    teamsAdded++;
  }

  // ---------------------------------------------------------------------------
  // 4. All 10 Sports LIVE Simultaneously for Scorer Testing
  // ---------------------------------------------------------------------------
  console.log("[SEED-QA] Ensuring 1 LIVE match for each of the 10 sports assigned to Rohan...");
  const existingLiveMatches = await db
    .select()
    .from(matches)
    .where(and(eq(matches.tournamentId, currentTournament.id), eq(matches.status, "LIVE")));

  const liveBySportId = new Map(existingLiveMatches.map((m) => [m.sportId, m]));
  let liveMatchesSeeded = existingLiveMatches.length;

  const sportVenues: Record<SportId, string> = {
    cricket: "IIITT Main Cricket Ground",
    football: "Main Football Ground",
    volleyball: "Floodlit Volleyball Court",
    kho_kho: "Kho Kho Turf Arena",
    kabaddi: "Kabaddi Mat Court 1",
    badminton: "Indoor Badminton Hall",
    table_tennis: "Table Tennis Hall — Table 1",
    carrom: "SAC Indoor Carrom Zone",
    chess: "SAC Chess Hall — Boards 1-4",
    throwball: "Hostel Quadrangle Court 2",
  };

  for (const slug of ALL_SPORT_SLUGS) {
    const sport = sportBySlug[slug];
    if (!sport) continue;

    let liveMatch = liveBySportId.get(sport.id);
    const sportTeams = approvedBySport.get(sport.id) ?? [];
    const teamA = sportTeams[0];
    const teamB = sportTeams[1] ?? sportTeams[0];
    if (!teamA || !teamB) continue;

    const rosterA = await db.select().from(teamRosters).where(eq(teamRosters.teamId, teamA.id));
    const rosterB = await db.select().from(teamRosters).where(eq(teamRosters.teamId, teamB.id));
    const lineupA = rosterA.map((r) => r.playerProfileId);
    const lineupB = rosterB.map((r) => r.playerProfileId);

    if (!liveMatch) {
      const seedEvents = buildEventsForLiveSport(slug, lineupA, lineupB);
      const derived = reduceMatchEvents(
        slug,
        seedEvents.map((ev, idx) => ({
          seq: idx + 1,
          eventType: ev.eventType,
          payloadJson: ev.payloadJson,
          voided: false,
          occurredAt: new Date().toISOString(),
        })),
        {
          teamAShort: teamA.shortCode,
          teamBShort: teamB.shortCode,
          lineupA,
          lineupB,
        }
      );

      const [createdMatch] = await db
        .insert(matches)
        .values({
          tournamentId: currentTournament.id,
          matchCategory: "TOURNAMENT",
          sportId: sport.id,
          roundLabel: `${sport.name} QA Live Showcase`,
          matchOrder: 10 + sport.id,
          track: "COMBINED",
          teamAId: teamA.id,
          teamBId: teamB.id,
          venue: sportVenues[slug],
          scheduledAt: new Date(),
          status: "LIVE",
          scoreSummary: derived.summaryText,
          scorerUserId: rohan.id,
          lineupAJson: lineupA,
          lineupBJson: lineupB,
          configJson: slug === "cricket" ? { oversLimit: 10 } : {},
        })
        .returning();

      if (seedEvents.length > 0) {
        await db.insert(matchEvents).values(
          seedEvents.map((ev, idx) => ({
            matchId: createdMatch.id,
            seq: idx + 1,
            eventType: ev.eventType,
            payloadJson: ev.payloadJson,
            createdBy: rohan.id,
          }))
        );
      }

      liveMatch = createdMatch;
      liveMatchesSeeded++;
    } else {
      // Ensure existing live match has Rohan assigned as scorer
      if (liveMatch.scorerUserId !== rohan.id) {
        await db
          .update(matches)
          .set({ scorerUserId: rohan.id })
          .where(eq(matches.id, liveMatch.id));
      }
    }

    // Ensure Rohan has active MATCH_SCORER role for every live match
    const [existingScorerRole] = await db
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(
        and(
          eq(userRoles.userId, rohan.id),
          eq(userRoles.roleCode, "MATCH_SCORER"),
          eq(userRoles.matchId, liveMatch.id),
          eq(userRoles.active, true)
        )
      )
      .limit(1);

    if (!existingScorerRole) {
      await db.insert(userRoles).values({
        userId: rohan.id,
        roleCode: "MATCH_SCORER",
        matchId: liveMatch.id,
        grantedBy: secUser.id,
        active: true,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Ongoing Prothymos Auction Pool & Pending Franchise Approvals
  // ---------------------------------------------------------------------------
  console.log("[SEED-QA] Expanding Prothymos Auction pool & pending franchise reviews...");
  const [auction] = await db.select().from(auctions).limit(1);
  if (auction) {
    const deadline10Days = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    await db
      .update(auctions)
      .set({
        status: "REGISTRATION_OPEN",
        registrationDeadline: deadline10Days,
        activePlayerId: null,
        projectorMode: "STAGE",
        projectorPaused: false,
      })
      .where(eq(auctions.id, auction.id));

    const rounds = await db
      .select()
      .from(auctionRounds)
      .where(eq(auctionRounds.auctionId, auction.id));
    const roundBySportId = new Map<number, number>();
    for (const r of rounds) {
      if (r.sportId !== null && !roundBySportId.has(r.sportId)) {
        roundBySportId.set(r.sportId, r.id);
      }
    }

    const majorAuctionSlugs = ["cricket", "football", "badminton", "volleyball", "kabaddi"] as const;
    const existingRegs = await db
      .select()
      .from(auctionRegistrations)
      .where(eq(auctionRegistrations.auctionId, auction.id));
    const regKeys = new Set(existingRegs.map((r) => `${r.sportId}:${r.playerProfileId}`));

    let auctionRegsCount = existingRegs.length;
    for (let i = 0; i < 36; i++) {
      const slug = majorAuctionSlugs[i % majorAuctionSlugs.length];
      const sport = sportBySlug[slug];
      const student = qaPool[i % qaPool.length];
      const profile = student ? profileByUserId[student.id] : undefined;
      if (!sport || !student || !profile) continue;

      const key = `${sport.id}:${profile.id}`;
      if (regKeys.has(key)) continue;
      regKeys.add(key);

      const isClub = i % 2 === 0;
      const tier = i % 5 === 0 ? "MARQUEE" : i % 2 === 0 ? "TIER_1" : "STANDARD";
      const basePrice = tier === "MARQUEE" ? 1000 : tier === "TIER_1" ? 500 : 200;

      await db
        .insert(auctionRegistrations)
        .values({
          auctionId: auction.id,
          sportId: sport.id,
          roundId: roundBySportId.get(sport.id) ?? null,
          track: auction.splitMode === "SEPARATE_BOYS_GIRLS" ? (student.gender as "BOYS" | "GIRLS") : "COMBINED",
          gender: student.gender,
          playerProfileId: profile.id,
          positionsJson: [slug === "cricket" ? "All-Rounder" : slug === "football" ? "Midfielder" : "Core Starter"],
          playerClass: isClub ? "CLUB" : "NON_CLUB",
          tier,
          basePrice,
          experience: `${student.batch} Year ${sport.name} squad player`,
          status: "ELIGIBLE",
          queueOrder: 50 + i,
        })
        .onConflictDoNothing();
      auctionRegsCount++;
    }

    // Ensure 4 approved franchises per major sport
    const existingFranchises = await db
      .select()
      .from(auctionFranchises)
      .where(eq(auctionFranchises.auctionId, auction.id));
    const franchisesBySport = new Map<number, typeof existingFranchises>();
    for (const f of existingFranchises) {
      const list = franchisesBySport.get(f.sportId) ?? [];
      list.push(f);
      franchisesBySport.set(f.sportId, list);
    }

    const franchiseNames = [
      { name: "Trichy Royal Challengers", shortCode: "TRC", color: "#B91C1C" },
      { name: "Cauvery Super Kings", shortCode: "CSK", color: "#D97706" },
      { name: "Rockfort Capitals", shortCode: "RFC", color: "#0284C7" },
      { name: "Srirangam Sunrisers", shortCode: "SRS", color: "#059669" },
    ];

    for (const slug of majorAuctionSlugs) {
      const sport = sportBySlug[slug];
      if (!sport) continue;
      const list = franchisesBySport.get(sport.id) ?? [];
      for (let idx = list.length; idx < 4; idx++) {
        const tpl = franchiseNames[idx % franchiseNames.length];
        const cap = qaPool[(sport.id * 4 + idx + 15) % qaPool.length] ?? vikram;
        await db.insert(auctionFranchises).values({
          auctionId: auction.id,
          sportId: sport.id,
          slotNumber: idx + 1,
          track: "COMBINED",
          name: `${tpl.name} (${sport.name.split(" ")[0]})`,
          shortCode: tpl.shortCode,
          accentColor: tpl.color,
          captainUserId: cap.id,
          startingPurse: 20000,
          remainingPurse: 20000,
          status: "APPROVED",
        });
      }
    }

    // Seed 3 PENDING_APPROVAL team registrations
    const pendingAuctionTeams = [
      { slug: "cricket", name: "Kaveri Strikers XI", shortCode: "KSX", color: "#B91C1C", idx: 0 },
      { slug: "football", name: "Trichy United FC", shortCode: "TUF", color: "#0284C7", idx: 1 },
      { slug: "badminton", name: "Srirangam Smashers", shortCode: "SSM", color: "#059669", idx: 2 },
    ];
    for (const pt of pendingAuctionTeams) {
      const sport = sportBySlug[pt.slug];
      if (!sport) continue;
      const submitter = qaPool[(20 + pt.idx) % qaPool.length] ?? devansh;
      const [existingPending] = await db
        .select({ id: auctionTeamRegistrations.id })
        .from(auctionTeamRegistrations)
        .where(
          and(
            eq(auctionTeamRegistrations.auctionId, auction.id),
            eq(auctionTeamRegistrations.teamName, pt.name)
          )
        )
        .limit(1);

      if (!existingPending) {
        await db.insert(auctionTeamRegistrations).values({
          auctionId: auction.id,
          sportId: sport.id,
          submittedByUserId: submitter.id,
          teamName: pt.name,
          shortCode: pt.shortCode,
          track: "COMBINED",
          gender: submitter.gender,
          accentColor: pt.color,
          captainUserId: submitter.id,
          memberUserIdsJson: [submitter.id],
          rosterNotes: "QA pending franchise application for Prothymos review.",
          status: "PENDING_APPROVAL",
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Pending Governance Role Requests (3 PENDING)
  // ---------------------------------------------------------------------------
  console.log("[SEED-QA] Seeding 3 PENDING governance role requests...");
  const cricketClub = clubBySportId[sportBySlug["cricket"].id];
  const footballClub = clubBySportId[sportBySlug["football"].id];
  const targetCoord = qaPool[5] ?? kabir;
  const targetScorer = qaPool[6] ?? meera;

  const existingRoleReqs = await db
    .select()
    .from(roleRequests)
    .where(eq(roleRequests.status, "PENDING"));

  if (existingRoleReqs.length < 3) {
    await db.insert(roleRequests).values([
      {
        requesterUserId: arjun.id,
        targetUserId: targetCoord.id,
        requestedRole: "CLUB_COORDINATOR",
        action: "APPOINT",
        clubId: cricketClub?.id ?? null,
        batchScope: targetCoord.batch,
        reason: "Needs batch coordinator access to evaluate incoming Cricket induction trials.",
        status: "PENDING",
      },
      {
        requesterUserId: priya.id,
        targetUserId: targetScorer.id,
        requestedRole: "MATCH_SCORER",
        action: "APPOINT",
        clubId: footballClub?.id ?? null,
        reason: "Volunteer scorer for upcoming Football Premier League knockout rounds.",
        status: "PENDING",
      },
      {
        requesterUserId: ananya.id,
        targetUserId: rohan.id,
        requestedRole: "CLUB_COORDINATOR",
        action: "REMOVE",
        clubId: footballClub?.id ?? null,
        batchScope: rohan.batch,
        reason: "Stepping down from coordinator duties to focus on match officiating.",
        status: "PENDING",
      },
    ]);
  }

  // ---------------------------------------------------------------------------
  // Summary Output
  // ---------------------------------------------------------------------------
  const [{ userCount }] = await db.select({ userCount: sql<number>`count(*)::int` }).from(users);
  const [{ liveCount }] = await db
    .select({ liveCount: sql<number>`count(*)::int` })
    .from(matches)
    .where(eq(matches.status, "LIVE"));
  const [{ auctionRegCount }] = await db
    .select({ auctionRegCount: sql<number>`count(*)::int` })
    .from(auctionRegistrations);
  const [{ pendingReqCount }] = await db
    .select({ pendingReqCount: sql<number>`count(*)::int` })
    .from(roleRequests)
    .where(eq(roleRequests.status, "PENDING"));

  console.log("\n======================================================================");
  console.log("[SEED-QA] QA & Full-Workflow Seed Complete!");
  console.log("======================================================================");
  console.log(`Total Users:                 ${userCount}`);
  console.log(`Club Applications Added:     ${membershipApplicationsSeeded} (all 9 clubs open)`);
  console.log(`Teams Added (All 10 Sports): ${teamsAdded} (incl. 4 SUBMITTED + 2 CHANGES_REQUESTED)`);
  console.log(`Live Matches Across Sports:  ${liveCount} (all 10 sports LIVE & assigned to Rohan)`);
  console.log(`Auction Pool Registrations:  ${auctionRegCount} (REGISTRATION_OPEN, +3 PENDING_APPROVAL franchises)`);
  console.log(`Pending Role Requests:       ${pendingReqCount}`);
  console.log("----------------------------------------------------------------------");
  console.log("Recommended Demo Personas for QA:");
  console.log("  - Sports Secretary (Full Authority): Aarav Sharma (221101@iiitt.ac.in)");
  console.log("  - Faculty Advisor (Governance):      Dr. R. Karthikeyan (faculty.ped@iiitt.ac.in)");
  console.log("  - Match Scorer (All 10 Live Sports): Rohan Deshmukh (231122@iiitt.ac.in)");
  console.log("  - Cricket Club Secretary:            Arjun Reddy (231145@iiitt.ac.in)");
  console.log("  - Badminton Club Secretary:          Ananya Iyer (241105@iiitt.ac.in)");
  console.log("  - Auction Operator:                  Devansh Patel (221130@iiitt.ac.in)");
  console.log("  - Regular Student / Applicant:       Kabir Verma (251119@iiitt.ac.in)");
  console.log("======================================================================\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runQaSeed()
    .then(() => pool.end())
    .catch((err) => {
      console.error("[SEED-QA] Failed:", err);
      process.exit(1);
    });
}
