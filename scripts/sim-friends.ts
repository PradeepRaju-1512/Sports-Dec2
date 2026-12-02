import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { db, pool } from "../server/db/index.ts";
import { runSeed } from "../server/db/seed.ts";
import {
  clubMemberships,
  playerProfiles,
  sportsClubs,
  userRoles,
  users,
} from "../server/db/schema.ts";

interface FriendAccount {
  loginEmail: string;
  rollNumber: string;
  suggestedPassword: string;
  name: string;
  batch: string;
  gender: "BOYS" | "GIRLS";
  branch: string;
  hostel: string;
  accountType: "STUDENT" | "FACULTY" | "STAFF";
  roleCode: string;
  clubSlug?: string;
  batchScope?: string;
  scopeLabel?: string;
}

const FRIEND_ACCOUNTS: FriendAccount[] = [
  { loginEmail: "friend.sec@iiitt.ac.in", rollNumber: "221901", suggestedPassword: "Sec#2027!1", name: "Aarav (Sports Sec)", batch: "4TH", gender: "BOYS", branch: "CSE", hostel: "Cauvery Hostel", accountType: "STUDENT", roleCode: "SPORTS_SECRETARY" },
  { loginEmail: "friend.ped@iiitt.ac.in", rollNumber: "FAC-901", suggestedPassword: "Ped#2027!2", name: "Dr. Karthik (Faculty Advisor)", batch: "FACULTY", gender: "BOYS", branch: "PED", hostel: "Faculty Quarters", accountType: "FACULTY", roleCode: "FACULTY_ADVISOR" },
  { loginEmail: "friend.cricket@iiitt.ac.in", rollNumber: "221902", suggestedPassword: "Cric#2027!3", name: "Rohan (Cricket Sec)", batch: "4TH", gender: "BOYS", branch: "CSE", hostel: "Cauvery Hostel", accountType: "STUDENT", roleCode: "CLUB_SECRETARY", clubSlug: "cricket" },
  { loginEmail: "friend.badminton@iiitt.ac.in", rollNumber: "231903", suggestedPassword: "Badm#2027!4", name: "Ananya (Badminton Sec)", batch: "3RD", gender: "GIRLS", branch: "ECE", hostel: "Vaigai Hostel", accountType: "STUDENT", roleCode: "CLUB_SECRETARY", clubSlug: "badminton" },
  { loginEmail: "friend.football@iiitt.ac.in", rollNumber: "221904", suggestedPassword: "Foot#2027!5", name: "Vikram (Football Sec)", batch: "4TH", gender: "BOYS", branch: "ME", hostel: "Cauvery Hostel", accountType: "STUDENT", roleCode: "CLUB_SECRETARY", clubSlug: "football" },
  { loginEmail: "friend.coord@iiitt.ac.in", rollNumber: "231905", suggestedPassword: "Coord#2027!6", name: "Siddharth (3rd Yr Coord)", batch: "3RD", gender: "BOYS", branch: "CSE", hostel: "Bhavani Hostel", accountType: "STUDENT", roleCode: "CLUB_COORDINATOR", clubSlug: "cricket", batchScope: "3RD", scopeLabel: "Boys" },
  { loginEmail: "friend.scorer@iiitt.ac.in", rollNumber: "241906", suggestedPassword: "Score#2027!7", name: "Diya (Live Scorer)", batch: "2ND", gender: "GIRLS", branch: "CSE", hostel: "Vaigai Hostel", accountType: "STUDENT", roleCode: "MATCH_SCORER" },
  { loginEmail: "friend.auction@iiitt.ac.in", rollNumber: "231907", suggestedPassword: "Auc#2027!8", name: "Pranav (Auction Console)", batch: "3RD", gender: "BOYS", branch: "ECE", hostel: "Bhavani Hostel", accountType: "STUDENT", roleCode: "AUCTION_OPERATOR" },
  { loginEmail: "friend.captain@iiitt.ac.in", rollNumber: "241908", suggestedPassword: "Cap#2027!9", name: "Kavya (Team Captain)", batch: "2ND", gender: "GIRLS", branch: "ECE", hostel: "Vaigai Hostel", accountType: "STUDENT", roleCode: "CAPTAIN" },
  { loginEmail: "friend.equip@iiitt.ac.in", rollNumber: "STF-901", suggestedPassword: "Gear#2027!10", name: "Suresh (Equipment Staff)", batch: "STAFF", gender: "BOYS", branch: "OPS", hostel: "Staff Quarters", accountType: "STAFF", roleCode: "EQUIPMENT_STAFF" },
];

const BOYS_FIRST = ["Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Ayaan", "Krishna", "Ishaan", "Shaurya", "Atharv", "Pranav", "Rohan", "Karthik", "Siddharth", "Harsha", "Varun", "Nikhil", "Devansh"];
const GIRLS_FIRST = ["Ananya", "Diya", "Kavya", "Sneha", "Divya", "Nandini", "Shruti", "Pooja", "Meera", "Tanvi", "Riya", "Gayathri", "Aishwarya", "Neha", "Swathi", "Keerthana", "Harini", "Lakshmi", "Bhavana", "Sanjana"];
const LAST_NAMES = ["Menon", "Sundaram", "Kulkarni", "Raghavan", "Gokhale", "Narayanan", "Vardhan", "Pillai", "Subramanian", "Deshpande", "Murthy", "Nair", "Patel", "Joshi", "Roy", "Sharma", "Iyer", "Reddy", "Verma", "Rao"];
const BATCHES = ["1ST", "2ND", "3RD", "4TH", "MTECH"] as const;
const BRANCHES = ["CSE", "ECE", "ME", "DS"] as const;
const CLUB_SLUGS = ["cricket", "football", "volleyball", "badminton", "table_tennis", "kabaddi", "kho_kho", "chess", "carrom"] as const;

async function main() {
  // Ensure base roles, sports, clubs, and tournaments exist
  await runSeed({ reset: false });

  const allClubs = await db.select().from(sportsClubs);
  const clubBySlug = Object.fromEntries(allClubs.map((c) => [c.slug, c]));

  // 1. Insert 10 Friend Role Accounts
  for (const f of FRIEND_ACCOUNTS) {
    let [user] = await db.select().from(users).where(eq(users.email, f.loginEmail)).limit(1);
    if (!user) {
      [user] = await db
        .insert(users)
        .values({
          email: f.loginEmail,
          name: f.name,
          rollNumber: f.rollNumber,
          batch: f.batch,
          programType: f.batch === "MTECH" ? "MTECH" : "BTECH",
          currentSemester: f.batch === "4TH" ? 7 : f.batch === "3RD" ? 5 : f.batch === "2ND" ? 3 : 1,
          gender: f.gender,
          hostel: f.hostel,
          qrCodeToken: `IIITT-QR-${f.rollNumber}`,
          accountType: f.accountType,
          onboardingComplete: true,
        })
        .returning();
    }

    let [profile] = await db.select().from(playerProfiles).where(eq(playerProfiles.userId, user.id)).limit(1);
    if (!profile) {
      [profile] = await db
        .insert(playerProfiles)
        .values({
          userId: user.id,
          displayName: f.name,
          batch: f.batch,
          programType: f.batch === "MTECH" ? "MTECH" : "BTECH",
          gender: f.gender,
          branch: f.branch,
          rollNumber: f.rollNumber,
          bio: `Simulation Role: ${f.roleCode}`,
          preferredSports: f.clubSlug ? [f.clubSlug] : ["cricket", "badminton"],
          visibility: "PUBLIC",
          isClaimed: true,
        })
        .returning();
    }

    const clubId = f.clubSlug ? clubBySlug[f.clubSlug]?.id ?? null : null;
    const [existingRole] = await db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, user.id), eq(userRoles.roleCode, f.roleCode), eq(userRoles.active, true)))
      .limit(1);

    if (!existingRole) {
      await db.insert(userRoles).values({
        userId: user.id,
        roleCode: f.roleCode,
        clubId,
        batchScope: f.batchScope ?? null,
        scopeLabel: f.scopeLabel ?? null,
        grantedBy: user.id,
        active: true,
      });
    }

    if (clubId && profile) {
      await db
        .insert(clubMemberships)
        .values({
          clubId,
          playerProfileId: profile.id,
          role: f.roleCode === "CLUB_SECRETARY" ? "SECRETARY" : f.roleCode === "CLUB_COORDINATOR" ? "COORDINATOR" : "MEMBER",
          batchScope: f.batchScope ?? null,
          scopeLabel: f.scopeLabel ?? null,
          status: "INDUCTED",
          inductedAt: new Date(),
        })
        .onConflictDoNothing();
    }
  }

  // 2. Insert 40 Realistic IIITT Students (50 total new accounts)
  for (let i = 0; i < 40; i++) {
    const isGirls = i % 2 === 1;
    const gender = isGirls ? "GIRLS" : "BOYS";
    const batch = BATCHES[i % BATCHES.length];
    const branch = BRANCHES[i % BRANCHES.length];
    const yearPrefix = batch === "1ST" ? "25" : batch === "2ND" ? "24" : batch === "3RD" ? "23" : batch === "4TH" ? "22" : "26";
    const branchDigit = branch === "CSE" ? "1" : branch === "ECE" ? "2" : branch === "ME" ? "3" : "4";
    const roll = `${yearPrefix}${branchDigit}${String(200 + i).padStart(3, "0")}`;
    const email = `${roll}@iiitt.ac.in`;
    const first = isGirls ? GIRLS_FIRST[i % GIRLS_FIRST.length] : BOYS_FIRST[i % BOYS_FIRST.length];
    const last = LAST_NAMES[(i * 7) % LAST_NAMES.length];
    const fullName = `${first} ${last}`;
    const primarySport = CLUB_SLUGS[i % CLUB_SLUGS.length];
    const secondarySport = CLUB_SLUGS[(i + 4) % CLUB_SLUGS.length];

    let [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) {
      [user] = await db
        .insert(users)
        .values({
          email,
          name: fullName,
          rollNumber: roll,
          batch,
          programType: batch === "MTECH" ? "MTECH" : "BTECH",
          currentSemester: batch === "4TH" ? 7 : batch === "3RD" ? 5 : batch === "2ND" ? 3 : 1,
          gender,
          hostel: isGirls ? "Vaigai Hostel" : batch === "1ST" ? "Amaravathi Hostel" : "Bhavani Hostel",
          qrCodeToken: `IIITT-QR-${roll}`,
          accountType: "STUDENT",
          onboardingComplete: true,
        })
        .returning();

      await db.insert(userRoles).values({
        userId: user.id,
        roleCode: "STUDENT",
        grantedBy: user.id,
        active: true,
      });
    }

    let [profile] = await db.select().from(playerProfiles).where(eq(playerProfiles.userId, user.id)).limit(1);
    if (!profile) {
      [profile] = await db
        .insert(playerProfiles)
        .values({
          userId: user.id,
          displayName: fullName,
          batch,
          programType: batch === "MTECH" ? "MTECH" : "BTECH",
          gender,
          branch,
          rollNumber: roll,
          bio: `${batch} Year ${branch} • ${primarySport.replace("_", " ")} & ${secondarySport.replace("_", " ")}`,
          preferredSports: [primarySport, secondarySport],
          visibility: i % 8 === 0 ? "IIITT_ONLY" : "PUBLIC",
          isClaimed: true,
        })
        .returning();
    }

    const club = clubBySlug[primarySport];
    if (club && profile) {
      const status = i % 4 === 0 ? "APPLIED" : i % 4 === 1 ? "TRIAL_ATTENDED" : "INDUCTED";
      await db
        .insert(clubMemberships)
        .values({
          clubId: club.id,
          playerProfileId: profile.id,
          role: "MEMBER",
          status,
          evaluationScore: status === "TRIAL_ATTENDED" ? 6 + (i % 5) : null,
          inductedAt: status === "INDUCTED" ? new Date() : null,
        })
        .onConflictDoNothing();
    }
  }

  console.log("\n=== 50 SIMULATION USERS + 10 FRIEND ROLE ACCOUNTS READY ===");
  console.table(
    FRIEND_ACCOUNTS.map((f) => ({
      Role: f.roleCode,
      Club: f.clubSlug ?? "-",
      Login_Email: f.loginEmail,
      Roll_ID: f.rollNumber,
      Password: f.suggestedPassword,
    }))
  );
}

main()
  .then(() => pool.end())
  .catch((err) => {
    console.error("[SIM-FRIENDS] Error:", err);
    process.exit(1);
  });