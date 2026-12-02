import "dotenv/config";
import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { db, pool } from "./index.ts";
import {
  playerProfiles,
  roles,
  siteSettings,
  sports,
  sportsClubs,
  userRoles,
  users,
} from "./schema.ts";

const ROLE_SEEDS = [
  { code: "SUPER_ADMIN", label: "System Owner (Tech Only)", level: 5, description: "Platform infrastructure & recovery only; no sports authority." },
  { code: "FACULTY_ADVISOR", label: "Faculty Advisor / PED", level: 4, description: "Highest institute sports authority." },
  { code: "SPORTS_SECRETARY", label: "Sports Secretary", level: 3, description: "Institute student sports head." },
  { code: "EQUIPMENT_STAFF", label: "Equipment & Ground Staff", level: 2, description: "Campus equipment QR desk & facility approvals." },
  { code: "CLUB_SECRETARY", label: "Club Secretary", level: 2, description: "Heads one official sports club." },
  { code: "CLUB_COORDINATOR", label: "Club Coordinator", level: 2, description: "Batch-scoped club induction & activity coordinator." },
  { code: "CAPTAIN", label: "Team Captain", level: 2, description: "Submits team rosters & match Playing XI." },
  { code: "AUCTION_OPERATOR", label: "Auction Operator", level: 2, description: "Stage console operator for Prothymos." },
  { code: "MATCH_SCORER", label: "Match Scorer", level: 2, description: "Assigned live match scorer (/scorer)." },
  { code: "TOURNAMENT_MANAGER", label: "Tournament Manager", level: 2, description: "Assists with fixture logistics." },
  { code: "CLUB_MEMBER", label: "Inducted Club Member", level: 1, description: "Verified official sports club member." },
  { code: "STUDENT", label: "IIITT Student", level: 1, description: "Authenticated @iiitt.ac.in student." },
];

const SPORT_SEEDS = [
  { slug: "cricket", name: "Cricket", category: "OUTDOOR_TEAM", isOfficialClub: true, displayOrder: 1 },
  { slug: "football", name: "Football", category: "OUTDOOR_TEAM", isOfficialClub: true, displayOrder: 2 },
  { slug: "volleyball", name: "Volleyball", category: "OUTDOOR_TEAM", isOfficialClub: true, displayOrder: 3 },
  { slug: "badminton", name: "Badminton", category: "INDOOR", isOfficialClub: true, displayOrder: 4 },
  { slug: "table_tennis", name: "Table Tennis", category: "INDOOR", isOfficialClub: true, displayOrder: 5 },
  { slug: "kabaddi", name: "Kabaddi", category: "OUTDOOR_TEAM", isOfficialClub: true, displayOrder: 6 },
  { slug: "kho_kho", name: "Kho-Kho", category: "OUTDOOR_TEAM", isOfficialClub: true, displayOrder: 7 },
  { slug: "chess", name: "Chess", category: "INDOOR", isOfficialClub: true, displayOrder: 8 },
  { slug: "carrom", name: "Carrom", category: "INDOOR", isOfficialClub: true, displayOrder: 9 },
  { slug: "throwball", name: "Throwball", category: "OUTDOOR_TEAM", isOfficialClub: false, displayOrder: 10 },
];

async function upsertAdminAccount(input: {
  email: string;
  name: string;
  roleCode: "FACULTY_ADVISOR" | "SPORTS_SECRETARY";
  accountType: "FACULTY" | "STUDENT";
  batch: string;
  rollNumber: string | null;
}) {
  const email = input.email.trim().toLowerCase();
  if (!email) return;

  let [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!user) {
    const qrCodeToken = `IIITT-QR-${input.rollNumber ?? crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    [user] = await db
      .insert(users)
      .values({
        email,
        name: input.name.trim() || email.split("@")[0],
        rollNumber: input.rollNumber,
        batch: input.batch,
        qrCodeToken,
        accountType: input.accountType,
        onboardingComplete: true,
      })
      .returning();

    await db
      .insert(playerProfiles)
      .values({
        userId: user.id,
        displayName: user.name,
        batch: user.batch,
        rollNumber: user.rollNumber,
        visibility: "PUBLIC",
        isClaimed: true,
      })
      .onConflictDoNothing();
  }

  const [existingRole] = await db
    .select()
    .from(userRoles)
    .where(
      and(
        eq(userRoles.userId, user.id),
        eq(userRoles.roleCode, input.roleCode),
        eq(userRoles.active, true)
      )
    )
    .limit(1);

  if (!existingRole) {
    await db.insert(userRoles).values({
      userId: user.id,
      roleCode: input.roleCode,
      grantedBy: user.id,
      active: true,
    });
  }

  console.log(`[SEED:PROD] Ensured ${input.roleCode}: ${email}`);
}

export async function runProdSeed() {
  console.log("[SEED:PROD] Starting idempotent production foundation seed...");

  // 1. Official Roles
  await db.insert(roles).values(ROLE_SEEDS).onConflictDoNothing({ target: roles.code });

  // 2. Official Sports
  await db.insert(sports).values(SPORT_SEEDS).onConflictDoNothing({ target: sports.slug });
  const allSports = await db.select().from(sports);

  // 3. Official Sports Clubs (1:1 with official sports)
  for (const sport of allSports) {
    if (!sport.isOfficialClub) continue;
    await db
      .insert(sportsClubs)
      .values({
        sportId: sport.id,
        slug: sport.slug,
        name: `IIITT ${sport.name} Club`,
        tagline: `Official ${sport.name} Club of IIIT Tiruchirappalli`,
        description: `Official campus ${sport.name.toLowerCase()} club managing practice sessions, inductions, and institute teams.`,
        bannerUrl: `/images/clubs/${sport.slug}.webp`,
        practiceSchedule: "Evening sessions — check club activities for timings",
        inductionOpen: false,
      })
      .onConflictDoNothing({ target: sportsClubs.sportId });
  }

  // 4. Default Site Settings (never overwrites live admin toggles)
  await db
    .insert(siteSettings)
    .values([
      { key: "showAuctionInNav", valueJson: false },
      { key: "showLiveAuctionInNav", valueJson: false },
      {
        key: "overviewConfig",
        valueJson: {
          headline: "IIITT Sports Calendar",
          summary: "Official campus tournaments, clubs, and Prothymos athletics.",
          upcomingTournaments: [],
        },
      },
    ])
    .onConflictDoNothing({ target: siteSettings.key });

  // 5. Optional real institute admins from environment variables
  if (process.env.SEED_FACULTY_EMAIL) {
    await upsertAdminAccount({
      email: process.env.SEED_FACULTY_EMAIL,
      name: process.env.SEED_FACULTY_NAME ?? "Faculty Advisor (Sports)",
      roleCode: "FACULTY_ADVISOR",
      accountType: "FACULTY",
      batch: "FACULTY",
      rollNumber: null,
    });
  }

  if (process.env.SEED_SECRETARY_EMAIL) {
    await upsertAdminAccount({
      email: process.env.SEED_SECRETARY_EMAIL,
      name: process.env.SEED_SECRETARY_NAME ?? "Sports Secretary",
      roleCode: "SPORTS_SECRETARY",
      accountType: "STUDENT",
      batch: process.env.SEED_SECRETARY_BATCH ?? "4TH",
      rollNumber: process.env.SEED_SECRETARY_ROLL ?? null,
    });
  }

  console.log("[SEED:PROD] Production foundation seed complete.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runProdSeed()
    .then(() => pool.end())
    .catch((err) => {
      console.error("[SEED:PROD] Failed:", err);
      process.exit(1);
    });
}