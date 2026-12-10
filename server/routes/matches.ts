import { Router } from "express";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.ts";
import {
  matchEvents,
  matches,
  playerMatchStats,
  playerProfiles,
  sports,
  sportsClubs,
  standings,
  teamRosters,
  teams,
  tournaments,
  userRoles,
  users,
} from "../db/schema.ts";
import { invalidateActorCache, requireAuth } from "../middleware/auth.ts";
import {
  canDecideClubInduction,
  canEvaluateClubTrial,
  canScoreMatch,
  hasGlobalSportsAuthority,
} from "../middleware/rbac.ts";
import { recordAuditLog } from "../lib/audit.ts";
import {
  isAllowedMatchEventType,
  isMatchEventPayloadWithinLimit,
  MAX_MATCH_EVENT_PAYLOAD_BYTES,
} from "../../shared/validation.ts";
import { getExcludedNonStudentIds } from "../lib/clubLeadership.ts";
import { broadcastSse } from "../lib/sse.ts";
import { invalidateBootstrapCache } from "./bootstrap.ts";
import { invalidateCurrentTournamentCache } from "./tournaments.ts";
import {
  computeRequestPayloadHash,
  extractIdempotencyKey,
  findIdempotencyRecord,
  parsePositiveIntId,
  sanitizeCsvCell,
  saveIdempotencyRecord,
} from "../lib/http.ts";
import { reduceMatchEvents } from "../../shared/scoring/reducers/index.ts";
import { computeStandingsByTrack } from "../../shared/scoring/standings.ts";
import type { SportId } from "../../shared/scoring/types.ts";

const router = Router();

const MATCH_CACHE_TTL_MS = 2_000;
const MATCHES_LIST_CACHE_TTL_MS = 2_000;
const MAX_MATCH_CACHE_ENTRIES = 200;
type HydratedMatchPayload = NonNullable<Awaited<ReturnType<typeof hydrateMatchFull>>>;
type MatchesListPayload = {
  liveMatches: Array<Record<string, unknown>>;
  upcomingMatches: Array<Record<string, unknown>>;
  completedMatches: Array<Record<string, unknown>>;
};
const matchCache = new Map<number, { expiresAtMs: number; data: HydratedMatchPayload }>();
const inFlightMatchHydrations = new Map<number, Promise<HydratedMatchPayload | null>>();
let matchesListCache: { expiresAtMs: number; data: MatchesListPayload } | null = null;
let inFlightMatchesListPromise: Promise<MatchesListPayload> | null = null;

export function invalidateMatchCache(matchId?: number): void {
  matchesListCache = null;
  invalidateCurrentTournamentCache();
  if (typeof matchId === "number") {
    matchCache.delete(matchId);
    return;
  }
  matchCache.clear();
}

async function getCachedHydratedMatch(matchId: number): Promise<HydratedMatchPayload | null> {
  const now = Date.now();
  const cached = matchCache.get(matchId);
  if (cached && now < cached.expiresAtMs) {
    return { ...cached.data, serverNowMs: now };
  }

  let pending = inFlightMatchHydrations.get(matchId);
  if (!pending) {
    pending = hydrateMatchFull(matchId)
      .then((data) => {
        if (data) {
          if (matchCache.size >= MAX_MATCH_CACHE_ENTRIES) {
            const oldestKey = matchCache.keys().next().value;
            if (oldestKey !== undefined) matchCache.delete(oldestKey);
          }
          matchCache.set(matchId, { expiresAtMs: Date.now() + MATCH_CACHE_TTL_MS, data });
        }
        return data;
      })
      .finally(() => {
        inFlightMatchHydrations.delete(matchId);
      });
    inFlightMatchHydrations.set(matchId, pending);
  }
  return pending;
}

function deriveShortCode(name: string, explicit?: string | null, fallback = "TEAM"): string {
  const cleanExplicit = explicit?.trim().toUpperCase();
  if (cleanExplicit) return cleanExplicit.slice(0, 8);
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return words.map((w) => w[0]).join("").toUpperCase().slice(0, 6);
  }
  return name.trim().toUpperCase().slice(0, 6) || fallback;
}

async function loadPairTeams(
  txOrDb: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0],
  teamAId: number | null,
  teamBId: number | null
) {
  const ids = [teamAId, teamBId].filter((id): id is number => typeof id === "number" && id > 0);
  if (ids.length === 0) return [];
  return txOrDb.select().from(teams).where(inArray(teams.id, ids));
}

async function hydrateMatchFull(matchId: number) {
  const [m] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!m) return null;

  const teamIds = [m.teamAId, m.teamBId].filter((id): id is number => typeof id === "number" && id > 0);

  const [sportRows, tournamentRows, pairTeams, rosterRows, events] = await Promise.all([
    db.select().from(sports).where(eq(sports.id, m.sportId)).limit(1),
    m.tournamentId
      ? db.select().from(tournaments).where(eq(tournaments.id, m.tournamentId)).limit(1)
      : Promise.resolve([]),
    loadPairTeams(db, m.teamAId, m.teamBId),
    teamIds.length > 0
      ? db
          .select({
            teamId: teamRosters.teamId,
            playerProfileId: teamRosters.playerProfileId,
            playingRole: teamRosters.playingRole,
            displayName: playerProfiles.displayName,
            batch: playerProfiles.batch,
            branch: playerProfiles.branch,
          })
          .from(teamRosters)
          .innerJoin(playerProfiles, eq(teamRosters.playerProfileId, playerProfiles.id))
          .where(inArray(teamRosters.teamId, teamIds))
      : Promise.resolve([]),
    db
      .select()
      .from(matchEvents)
      .where(eq(matchEvents.matchId, m.id))
      .orderBy(asc(matchEvents.seq)),
  ]);

  const sport = sportRows[0];
  const tournament = tournamentRows[0] ?? {
    id: 0,
    name: "Campus Exhibition",
    status: "LIVE",
  };
  const dbTeamA = pairTeams.find((t) => t.id === m.teamAId) ?? null;
  const dbTeamB = pairTeams.find((t) => t.id === m.teamBId) ?? null;

  // Build comprehensive playerNames lookup across both teams' rosters, lineups, and event IDs
  const referencedIds = new Set<number>([
    ...rosterRows.map((r) => r.playerProfileId),
    ...(Array.isArray(m.lineupAJson) ? m.lineupAJson : []),
    ...(Array.isArray(m.lineupBJson) ? m.lineupBJson : []),
  ]);
  for (const ev of events) {
    const p = ev.payloadJson ?? {};
    for (const k of ["batterId", "nonStrikerId", "bowlerId", "fielderId", "scorerId", "assistId", "playerId", "defenderId", "chaserId"]) {
      const val = Number(p[k]);
      if (Number.isFinite(val) && val > 0) referencedIds.add(val);
    }
  }
  const extraProfileRows =
    referencedIds.size > 0
      ? await db
          .select({
            id: playerProfiles.id,
            displayName: playerProfiles.displayName,
            batch: playerProfiles.batch,
          })
          .from(playerProfiles)
          .where(inArray(playerProfiles.id, Array.from(referencedIds)))
      : [];
  const playerNames: Record<number, string> = {};
  for (const r of rosterRows) playerNames[r.playerProfileId] = r.displayName;
  for (const p of extraProfileRows) playerNames[p.id] = p.displayName;
  const profileMetaMap = Object.fromEntries(extraProfileRows.map((p) => [p.id, p]));

  const [mvpRow] = await db
    .select({ playerProfileId: playerMatchStats.playerProfileId })
    .from(playerMatchStats)
    .where(and(eq(playerMatchStats.matchId, m.id), eq(playerMatchStats.isMvp, true)))
    .limit(1);

  const scorerUser = m.scorerUserId
    ? (
        await db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, m.scorerUserId))
          .limit(1)
      )[0] ?? null
    : null;

  const rosterAIds = dbTeamA ? rosterRows.filter((r) => r.teamId === dbTeamA.id).map((r) => r.playerProfileId) : [];
  const rosterBIds = dbTeamB ? rosterRows.filter((r) => r.teamId === dbTeamB.id).map((r) => r.playerProfileId) : [];
  const lineupA = Array.isArray(m.lineupAJson) && m.lineupAJson.length > 0 ? m.lineupAJson : rosterAIds;
  const lineupB = Array.isArray(m.lineupBJson) && m.lineupBJson.length > 0 ? m.lineupBJson : rosterBIds;

  const teamAName = dbTeamA?.name ?? m.customTeamAName ?? "Team A";
  const teamBName = dbTeamB?.name ?? m.customTeamBName ?? "Team B";
  const teamAShort = dbTeamA?.shortCode ?? m.teamAShortCode ?? deriveShortCode(teamAName, null, "TEAM A");
  const teamBShort = dbTeamB?.shortCode ?? m.teamBShortCode ?? deriveShortCode(teamBName, null, "TEAM B");

  const buildFallbackRoster = (ids: number[]) =>
    ids.map((pid) => ({
      playerProfileId: pid,
      displayName: profileMetaMap[pid]?.displayName ?? `Player #${pid}`,
      playingRole: null as string | null,
      batch: profileMetaMap[pid]?.batch ?? "",
    }));

  const teamA = dbTeamA
    ? { ...dbTeamA, roster: rosterRows.filter((r) => r.teamId === dbTeamA.id) }
    : {
        id: 0,
        name: teamAName,
        shortCode: teamAShort,
        roster: buildFallbackRoster(lineupA),
      };
  const teamB = dbTeamB
    ? { ...dbTeamB, roster: rosterRows.filter((r) => r.teamId === dbTeamB.id) }
    : {
        id: 0,
        name: teamBName,
        shortCode: teamBShort,
        roster: buildFallbackRoster(lineupB),
      };

  const cfg = (m.configJson as Record<string, unknown>) ?? {};
  const derived = reduceMatchEvents(
    (sport?.slug as SportId) ?? "cricket",
    events.map((e) => ({
      id: e.id,
      seq: e.seq,
      occurredAt: e.occurredAt.toISOString(),
      matchClockMs: e.matchClockMs,
      eventType: e.eventType,
      payloadJson: e.payloadJson,
      voided: e.voided,
    })),
    {
      teamAShort,
      teamBShort,
      teamAName,
      teamBName,
      lineupA,
      lineupB,
      ...cfg,
    }
  );

  return {
    match: m,
    sport,
    tournament,
    teamA,
    teamB,
    scorerUser,
    events: events.map(({ createdBy: _createdBy, ...ev }) => ev),
    playerNames,
    mvpPlayerProfileId: m.motmPlayerProfileId ?? mvpRow?.playerProfileId ?? null,
    derived,
    serverNowMs: Date.now(),
    clock: {
      clockRunning: derived.clock.running,
      clockAnchorMs: derived.clock.anchorEpochMs,
      clockAccumulatedMs: derived.clock.accumulatedMs,
    },
  };
}

router.get("/", async (_req, res) => {
  const now = Date.now();
  if (matchesListCache && now < matchesListCache.expiresAtMs) {
    res.json(matchesListCache.data);
    return;
  }

  if (!inFlightMatchesListPromise) {
    inFlightMatchesListPromise = (async () => {
      const [allMatches, allSports, allTeams, allTournaments] = await Promise.all([
        db.select().from(matches).orderBy(desc(matches.scheduledAt)),
        db.select().from(sports),
        db.select().from(teams),
        db.select().from(tournaments),
      ]);

      const sportMap = Object.fromEntries(allSports.map((s) => [s.id, s]));
      const teamMap = Object.fromEntries(allTeams.map((t) => [t.id, t]));
      const tourMap = Object.fromEntries(allTournaments.map((t) => [t.id, t]));

      const formatted = allMatches
        .filter((m) => m.tournamentId === null || tourMap[m.tournamentId]?.status !== "ARCHIVED")
        .map((m) => {
          const dbTeamA = m.teamAId ? teamMap[m.teamAId] : null;
          const dbTeamB = m.teamBId ? teamMap[m.teamBId] : null;
          const teamAName = dbTeamA?.name ?? m.customTeamAName ?? "Team A";
          const teamBName = dbTeamB?.name ?? m.customTeamBName ?? "Team B";
          return {
            ...m,
            sport: sportMap[m.sportId] ?? null,
            teamA: dbTeamA ?? {
              id: 0,
              name: teamAName,
              shortCode: m.teamAShortCode ?? deriveShortCode(teamAName, null, "TEAM A"),
            },
            teamB: dbTeamB ?? {
              id: 0,
              name: teamBName,
              shortCode: m.teamBShortCode ?? deriveShortCode(teamBName, null, "TEAM B"),
            },
            tournamentName: m.tournamentId ? (tourMap[m.tournamentId]?.name ?? "") : "Exhibition / Friendly",
          };
        });

      const payload: MatchesListPayload = {
        liveMatches: formatted.filter((m) => m.status === "LIVE"),
        upcomingMatches: formatted.filter((m) => m.status === "UPCOMING"),
        completedMatches: formatted.filter((m) => m.status === "COMPLETED"),
      };
      matchesListCache = { expiresAtMs: Date.now() + MATCHES_LIST_CACHE_TTL_MS, data: payload };
      return payload;
    })().finally(() => {
      inFlightMatchesListPromise = null;
    });
  }

  const payload = await inFlightMatchesListPromise;
  res.json(payload);
});

router.post("/exhibition", requireAuth, async (req, res) => {
  const schema = z.object({
    sportId: z.number().int().positive(),
    roundLabel: z.string().trim().min(2).max(80).optional(),
    title: z.string().trim().min(2).max(80).optional(),
    venue: z.string().trim().min(2).max(160),
    scheduledAt: z.string().datetime(),
    track: z.enum(["COMBINED", "BOYS", "GIRLS"]).default("COMBINED"),
    customTeamAName: z.string().trim().min(2).max(80),
    customTeamBName: z.string().trim().min(2).max(80),
    teamAShortCode: z.string().trim().min(1).max(8).optional(),
    teamBShortCode: z.string().trim().min(1).max(8).optional(),
    lineupAJson: z.array(z.number().int().positive()).max(25).optional(),
    lineupBJson: z.array(z.number().int().positive()).max(25).optional(),
    scorerUserId: z.number().int().positive().nullable().optional(),
    startLiveImmediately: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid exhibition match payload." });
    return;
  }

  const [sport] = await db.select().from(sports).where(eq(sports.id, parsed.data.sportId)).limit(1);
  if (!sport) {
    res.status(404).json({ error: "Selected sport not found." });
    return;
  }

  const [club] = await db
    .select({ id: sportsClubs.id })
    .from(sportsClubs)
    .where(eq(sportsClubs.sportId, sport.id))
    .limit(1);

  const isAuthorized =
    hasGlobalSportsAuthority(req.actor) ||
    Boolean(club && canDecideClubInduction(req.actor, club.id));
  if (!isAuthorized) {
    res.status(403).json({
      error: "Only Sports Secretary, Faculty Advisor, or the sport's Club Secretary can schedule exhibition matches.",
    });
    return;
  }

  if (parsed.data.scorerUserId) {
    const [scorerRow] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, parsed.data.scorerUserId))
      .limit(1);
    if (!scorerRow) {
      res.status(404).json({ error: "Assigned scorer user not found." });
      return;
    }
  }

  const lineupA = Array.from(new Set(parsed.data.lineupAJson ?? []));
  const lineupB = Array.from(new Set(parsed.data.lineupBJson ?? []));
  const allLineupIds = Array.from(new Set([...lineupA, ...lineupB]));
  if (allLineupIds.length > 0) {
    const excludedSet = await getExcludedNonStudentIds();
    const validProfiles = await db
      .select({
        id: playerProfiles.id,
        userId: playerProfiles.userId,
        accountType: users.accountType,
      })
      .from(playerProfiles)
      .innerJoin(users, eq(playerProfiles.userId, users.id))
      .where(inArray(playerProfiles.id, allLineupIds));
    if (
      validProfiles.length !== allLineupIds.length ||
      validProfiles.some((p) => p.accountType !== "STUDENT" || (p.userId && excludedSet.includes(p.userId)))
    ) {
      res.status(400).json({ error: "All Playing XI playerProfileIds must belong to active student profiles." });
      return;
    }
  }

  const label = parsed.data.roundLabel?.trim() || parsed.data.title?.trim() || "Exhibition Match";
  const shortA = deriveShortCode(parsed.data.customTeamAName, parsed.data.teamAShortCode, "TEAM A");
  const shortB = deriveShortCode(parsed.data.customTeamBName, parsed.data.teamBShortCode, "TEAM B");

  const created = await db.transaction(async (tx) => {
    const startLive = Boolean(parsed.data.startLiveImmediately);
    const requestedScheduledAt = new Date(parsed.data.scheduledAt);
    const effectiveScheduledAt =
      startLive && requestedScheduledAt.getTime() <= Date.now()
        ? new Date()
        : requestedScheduledAt;

    const [row] = await tx
      .insert(matches)
      .values({
        tournamentId: null,
        matchCategory: "EXHIBITION",
        sportId: sport.id,
        roundLabel: label,
        matchOrder: 1,
        track: parsed.data.track,
        teamAId: null,
        teamBId: null,
        customTeamAName: parsed.data.customTeamAName.trim(),
        customTeamBName: parsed.data.customTeamBName.trim(),
        teamAShortCode: shortA,
        teamBShortCode: shortB,
        venue: parsed.data.venue.trim(),
        scheduledAt: effectiveScheduledAt,
        status: startLive ? "LIVE" : "UPCOMING",
        scoreSummary: startLive ? "Live — In Progress" : null,
        scorerUserId: parsed.data.scorerUserId ?? null,
        lineupAJson: lineupA,
        lineupBJson: lineupB,
      })
      .returning();

    if (parsed.data.scorerUserId) {
      const [existingRole] = await tx
        .select({ id: userRoles.id })
        .from(userRoles)
        .where(
          and(
            eq(userRoles.userId, parsed.data.scorerUserId),
            eq(userRoles.roleCode, "MATCH_SCORER"),
            eq(userRoles.matchId, row.id),
            eq(userRoles.active, true)
          )
        )
        .limit(1);
      if (!existingRole) {
        await tx.insert(userRoles).values({
          userId: parsed.data.scorerUserId,
          roleCode: "MATCH_SCORER",
          matchId: row.id,
          grantedBy: req.actor!.id,
          active: true,
        });
      }
    }

    await recordAuditLog(tx, req.actor!.id, "CREATE_EXHIBITION_MATCH", "matches", row.id, {
      sportId: sport.id,
      label,
      customTeamAName: parsed.data.customTeamAName.trim(),
      customTeamBName: parsed.data.customTeamBName.trim(),
    });
    return row;
  });

  if (parsed.data.scorerUserId) {
    invalidateActorCache(parsed.data.scorerUserId);
  }
  invalidateBootstrapCache();
  broadcastSse("MATCH_STATUS", { matchId: created.id, status: created.status, matchCategory: "EXHIBITION" });
  if (created.status === "LIVE") {
    broadcastSse("NAV_UPDATED", { hasLiveMatches: true });
  }
  res.status(201).json({ match: created });
});

router.get("/:id", async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }

  const hydrated = await getCachedHydratedMatch(matchId);
  if (!hydrated) {
    res.status(404).json({ error: "Match not found." });
    return;
  }

  const [club] = req.actor
    ? await db
        .select({ id: sportsClubs.id })
        .from(sportsClubs)
        .where(eq(sportsClubs.sportId, hydrated.match.sportId))
        .limit(1)
    : [];

  res.json({
    ...hydrated,
    permissions: {
      canScore: canScoreMatch(req.actor, hydrated.match.scorerUserId),
      canVerify: hasGlobalSportsAuthority(req.actor),
      canExportOdSheet:
        hasGlobalSportsAuthority(req.actor) ||
        Boolean(club && canEvaluateClubTrial(req.actor, club.id)),
    },
  });
});

router.get("/:id/od-sheet", requireAuth, async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }

  const [m] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!m) {
    res.status(404).json({ error: "Match not found." });
    return;
  }

  const [club] = await db
    .select({ id: sportsClubs.id })
    .from(sportsClubs)
    .where(eq(sportsClubs.sportId, m.sportId))
    .limit(1);

  const isAuthorized =
    hasGlobalSportsAuthority(req.actor) ||
    Boolean(club && canEvaluateClubTrial(req.actor, club.id));
  if (!isAuthorized) {
    res.status(403).json({
      error: "Only Sports Secretary, Faculty Advisor, Club Secretary, or Club Coordinator can export OD sheets.",
    });
    return;
  }

  const [sportRow] = await db.select().from(sports).where(eq(sports.id, m.sportId)).limit(1);
  const pairTeams = await loadPairTeams(db, m.teamAId, m.teamBId);
  const teamA = pairTeams.find((t) => t.id === m.teamAId);
  const teamB = pairTeams.find((t) => t.id === m.teamBId);
  const teamAName = teamA?.name ?? m.customTeamAName ?? "Team A";
  const teamBName = teamB?.name ?? m.customTeamBName ?? "Team B";

  const teamIds = [m.teamAId, m.teamBId].filter((id): id is number => typeof id === "number" && id > 0);
  const rosterRows =
    teamIds.length > 0
      ? await db
          .select({ teamId: teamRosters.teamId, playerProfileId: teamRosters.playerProfileId })
          .from(teamRosters)
          .where(inArray(teamRosters.teamId, teamIds))
      : [];

  const lineupA =
    Array.isArray(m.lineupAJson) && m.lineupAJson.length > 0
      ? m.lineupAJson
      : m.teamAId
      ? rosterRows.filter((r) => r.teamId === m.teamAId).map((r) => r.playerProfileId)
      : [];
  const lineupB =
    Array.isArray(m.lineupBJson) && m.lineupBJson.length > 0
      ? m.lineupBJson
      : m.teamBId
      ? rosterRows.filter((r) => r.teamId === m.teamBId).map((r) => r.playerProfileId)
      : [];

  const profileTeamMap = new Map<number, string>();
  for (const pid of lineupA) profileTeamMap.set(pid, teamAName);
  for (const pid of lineupB) {
    if (!profileTeamMap.has(pid)) profileTeamMap.set(pid, teamBName);
  }

  const allProfileIds = Array.from(profileTeamMap.keys());
  const studentRows =
    allProfileIds.length > 0
      ? await db
          .select({
            profileId: playerProfiles.id,
            rollNumber: users.rollNumber,
            name: users.name,
            batch: users.batch,
            branch: playerProfiles.branch,
            hostel: users.hostel,
          })
          .from(playerProfiles)
          .innerJoin(users, eq(playerProfiles.userId, users.id))
          .where(and(inArray(playerProfiles.id, allProfileIds), eq(users.accountType, "STUDENT")))
      : [];

  const scheduledWindow = m.scheduledAt.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const sportName = sportRow?.name ?? "Sports";
  const eventLabel = `${teamAName} vs ${teamBName} (${m.roundLabel})`;

  const entries = studentRows
    .map((s) => ({
      rollNumber: s.rollNumber ?? "",
      name: s.name,
      batch: s.batch,
      branch: s.branch ?? "",
      hostel: s.hostel ?? "",
      teamName: profileTeamMap.get(s.profileId) ?? "",
      sportName,
      eventLabel,
      scheduledWindow,
    }))
    .sort(
      (a, b) =>
        a.batch.localeCompare(b.batch) ||
        a.rollNumber.localeCompare(b.rollNumber) ||
        a.name.localeCompare(b.name)
    );

  if (req.query.format === "csv") {
    const headers = [
      "Roll Number",
      "Student Name",
      "Batch",
      "Branch",
      "Hostel",
      "Team",
      "Sport",
      "Event",
      "Scheduled Window (IST)",
    ];
    const lines = [
      headers.map(sanitizeCsvCell).join(","),
      ...entries.map((e) =>
        [
          e.rollNumber,
          e.name,
          e.batch,
          e.branch,
          e.hostel,
          e.teamName,
          e.sportName,
          e.eventLabel,
          e.scheduledWindow,
        ]
          .map(sanitizeCsvCell)
          .join(",")
      ),
    ];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="od-sheet-match-${matchId}.csv"`);
    res.send(lines.join("\n"));
    return;
  }

  res.json({
    title: `On-Duty (OD) Attendance Sheet — ${eventLabel}`,
    sportName,
    eventLabel,
    scheduledWindow,
    generatedAt: new Date().toISOString(),
    entries,
  });
});

router.post("/:id/transition", requireAuth, async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }
  const [existing] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Match not found." });
    return;
  }
  if (!canScoreMatch(req.actor, existing.scorerUserId)) {
    res.status(403).json({ error: "Only the assigned Match Scorer or Sports Secretary can change match state." });
    return;
  }

  const schema = z.object({
    nextStatus: z.enum(["LIVE", "COMPLETED"]),
    expectedVersion: z.number().int().positive(),
    winnerTeamId: z.number().int().positive().nullable().optional(),
    resultNote: z.string().max(240).optional(),
    motmPlayerProfileId: z.number().int().positive().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid match transition payload." });
    return;
  }

  if (existing.status === "COMPLETED" && parsed.data.nextStatus === "LIVE") {
    if (!hasGlobalSportsAuthority(req.actor)) {
      res.status(403).json({ error: "Only Sports Secretary or Faculty Advisor can reopen a completed match." });
      return;
    }
  }

  if (
    parsed.data.winnerTeamId !== undefined &&
    parsed.data.winnerTeamId !== null &&
    parsed.data.winnerTeamId !== existing.teamAId &&
    parsed.data.winnerTeamId !== existing.teamBId
  ) {
    res.status(400).json({ error: "winnerTeamId must match either Team A or Team B of this match." });
    return;
  }

  if (existing.version !== parsed.data.expectedVersion) {
    res.status(409).json({
      error: "Stale match version detected (concurrent update). Please refresh before continuing.",
    });
    return;
  }

  const isPlaceholderSummary = (val: string | null | undefined) => {
    const s = (val ?? "").trim().toLowerCase();
    return s === "" || s === "scheduled" || s === "kickoff scheduled";
  };

  const updated = await db.transaction(async (tx) => {
    let nextScoreSummary = existing.scoreSummary;
    let nextResultNote = parsed.data.resultNote?.trim() || existing.resultNote;

    if (parsed.data.nextStatus === "LIVE") {
      if (isPlaceholderSummary(nextScoreSummary)) {
        nextScoreSummary = "Live — In Progress";
      }
    } else if (parsed.data.nextStatus === "COMPLETED") {
      const [sportRow] = await tx
        .select({ slug: sports.slug })
        .from(sports)
        .where(eq(sports.id, existing.sportId))
        .limit(1);
      const pairTeams = await loadPairTeams(tx, existing.teamAId, existing.teamBId);
      const teamA = pairTeams.find((t) => t.id === existing.teamAId);
      const teamB = pairTeams.find((t) => t.id === existing.teamBId);
      const teamAShort = teamA?.shortCode ?? existing.teamAShortCode ?? "TEAM A";
      const teamBShort = teamB?.shortCode ?? existing.teamBShortCode ?? "TEAM B";

      const events = await tx
        .select()
        .from(matchEvents)
        .where(and(eq(matchEvents.matchId, matchId), eq(matchEvents.voided, false)))
        .orderBy(asc(matchEvents.seq));

      if (events.length > 0 && sportRow) {
        const derived = reduceMatchEvents(
          sportRow.slug as SportId,
          events.map((e) => ({
            id: e.id,
            seq: e.seq,
            occurredAt: e.occurredAt.toISOString(),
            matchClockMs: e.matchClockMs,
            eventType: e.eventType,
            payloadJson: e.payloadJson,
            voided: e.voided,
          })),
          {
            teamAShort,
            teamBShort,
            ...(existing.configJson as Record<string, unknown>),
          }
        );
        if (derived.summaryText?.trim()) {
          nextScoreSummary = derived.summaryText.trim();
        }
      }

      if (isPlaceholderSummary(nextScoreSummary) || nextScoreSummary === "Live — In Progress") {
        const winnerId =
          parsed.data.winnerTeamId !== undefined ? parsed.data.winnerTeamId : existing.winnerTeamId;
        const winnerTeam =
          winnerId === existing.teamAId ? teamA : winnerId === existing.teamBId ? teamB : null;
        if (nextResultNote?.trim()) {
          nextScoreSummary = nextResultNote.trim();
        } else if (winnerTeam) {
          nextScoreSummary = `${winnerTeam.name} Won`;
        } else if (parsed.data.winnerTeamId === null) {
          nextScoreSummary = "Match Tied";
        } else {
          nextScoreSummary = "Completed — Final Score";
        }
      }

      if (!nextResultNote?.trim()) {
        nextResultNote = nextScoreSummary ?? "Completed — Final Score";
      }
    }

    const [row] = await tx
      .update(matches)
      .set({
        status: parsed.data.nextStatus,
        version: existing.version + 1,
        scoreSummary: nextScoreSummary,
        ...(existing.status === "COMPLETED" && parsed.data.nextStatus === "LIVE"
          ? { verifiedBy: null, verifiedAt: null }
          : {}),
        ...(parsed.data.winnerTeamId !== undefined ? { winnerTeamId: parsed.data.winnerTeamId } : {}),
        ...(parsed.data.motmPlayerProfileId !== undefined
          ? { motmPlayerProfileId: parsed.data.motmPlayerProfileId }
          : {}),
        ...(nextResultNote ? { resultNote: nextResultNote } : {}),
      })
      .where(and(eq(matches.id, matchId), eq(matches.version, parsed.data.expectedVersion)))
      .returning();

    if (row) {
      if (
        parsed.data.nextStatus === "COMPLETED" &&
        parsed.data.motmPlayerProfileId &&
        existing.matchCategory !== "EXHIBITION" &&
        existing.tournamentId
      ) {
        await tx
          .update(playerMatchStats)
          .set({ isMvp: false })
          .where(eq(playerMatchStats.matchId, matchId));
        const matchTeamIds = [existing.teamAId, existing.teamBId].filter(
          (tid): tid is number => typeof tid === "number"
        );
        let mvpTeamId: number | null = null;
        if (matchTeamIds.length > 0) {
          const [rosterEntry] = await tx
            .select({ teamId: teamRosters.teamId })
            .from(teamRosters)
            .where(
              and(
                inArray(teamRosters.teamId, matchTeamIds),
                eq(teamRosters.playerProfileId, parsed.data.motmPlayerProfileId)
              )
            )
            .limit(1);
          mvpTeamId = rosterEntry?.teamId ?? null;
        }
        mvpTeamId =
          mvpTeamId ?? parsed.data.winnerTeamId ?? existing.winnerTeamId ?? existing.teamAId;
        if (mvpTeamId) {
          await tx
            .insert(playerMatchStats)
            .values({
              matchId,
              playerProfileId: parsed.data.motmPlayerProfileId,
              teamId: mvpTeamId,
              sportId: existing.sportId,
              statsJson: { motm: true },
              isMvp: true,
              verified: false,
            })
            .onConflictDoUpdate({
              target: [playerMatchStats.matchId, playerMatchStats.playerProfileId],
              set: { isMvp: true },
            });
        }
      }
      if (
        existing.tournamentId &&
        existing.matchCategory !== "EXHIBITION" &&
        (parsed.data.nextStatus === "COMPLETED" ||
          (existing.status === "COMPLETED" && parsed.data.nextStatus === "LIVE"))
      ) {
        await recomputeStandingsForTournamentSport(tx, existing.tournamentId, existing.sportId);
      }
      await recordAuditLog(tx, req.actor!.id, `MATCH_STATUS_${parsed.data.nextStatus}`, "matches", matchId, {
        from: existing.status,
        to: parsed.data.nextStatus,
      });
    }
    return row ?? null;
  });

  if (!updated) {
    res.status(409).json({ error: "Concurrent update conflict." });
    return;
  }

  invalidateMatchCache(matchId);
  invalidateBootstrapCache();
  const liveCountRows = await db.select({ id: matches.id }).from(matches).where(eq(matches.status, "LIVE"));
  broadcastSse("MATCH_STATUS", {
    matchId,
    status: updated.status,
    version: updated.version,
    hasLiveMatches: liveCountRows.length > 0,
  });
  broadcastSse("NAV_UPDATED", { hasLiveMatches: liveCountRows.length > 0 });

  res.json({ match: updated });
});

router.post("/:id/walkover", requireAuth, async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }

  const schema = z.object({
    winnerSide: z.enum(["A", "B"]),
    reason: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid walkover payload." });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);

    if (!match) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }

    const [club] = await tx
      .select({ id: sportsClubs.id })
      .from(sportsClubs)
      .where(eq(sportsClubs.sportId, match.sportId))
      .limit(1);

    const isAuthorized =
      canScoreMatch(req.actor, match.scorerUserId) ||
      Boolean(club && canDecideClubInduction(req.actor, club.id));
    if (!isAuthorized) {
      return {
        ok: false as const,
        status: 403,
        error: "Only Sports Secretary, Faculty Advisor, Club Secretary, or assigned Match Scorer can declare a walkover.",
      };
    }

    const pairTeams = await loadPairTeams(tx, match.teamAId, match.teamBId);
    const teamA = pairTeams.find((t) => t.id === match.teamAId);
    const teamB = pairTeams.find((t) => t.id === match.teamBId);
    const winnerName =
      parsed.data.winnerSide === "A"
        ? teamA?.name ?? match.customTeamAName ?? "Team A"
        : teamB?.name ?? match.customTeamBName ?? "Team B";
    const winnerTeamId = parsed.data.winnerSide === "A" ? match.teamAId : match.teamBId;
    const note = parsed.data.reason?.trim() || `${winnerName} won by walkover`;

    const prevCfg = (match.configJson as Record<string, unknown>) ?? {};
    const nextCfg = {
      ...prevCfg,
      walkover: true,
      walkoverWinnerSide: parsed.data.winnerSide,
      clockRunning: false,
    };

    const [updated] = await tx
      .update(matches)
      .set({
        status: "COMPLETED",
        winnerTeamId,
        scoreSummary: "Walkover",
        resultNote: note,
        configJson: nextCfg,
        version: match.version + 1,
      })
      .where(and(eq(matches.id, matchId), eq(matches.version, match.version)))
      .returning();

    if (!updated) {
      return { ok: false as const, status: 409, error: "Concurrent match update conflict." };
    }

    if (match.tournamentId && match.matchCategory !== "EXHIBITION") {
      await recomputeStandingsForTournamentSport(tx, match.tournamentId, match.sportId);
    }

    await recordAuditLog(tx, req.actor!.id, "MATCH_WALKOVER", "matches", matchId, {
      winnerSide: parsed.data.winnerSide,
      winnerTeamId,
      reason: note,
    });

    return { ok: true as const, updated };
  });

  if (!outcome.ok) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }

  invalidateMatchCache(matchId);
  invalidateBootstrapCache();
  const liveCountRows = await db.select({ id: matches.id }).from(matches).where(eq(matches.status, "LIVE"));
  broadcastSse("MATCH_STATUS", {
    matchId,
    status: "COMPLETED",
    version: outcome.updated.version,
    walkover: true,
    hasLiveMatches: liveCountRows.length > 0,
  });
  broadcastSse("NAV_UPDATED", { hasLiveMatches: liveCountRows.length > 0 });
  res.json({ match: outcome.updated });
});

router.post("/:id/clock", requireAuth, async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }

  const [preMatch] = await db
    .select({ id: matches.id, scorerUserId: matches.scorerUserId })
    .from(matches)
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!preMatch) {
    res.status(404).json({ error: "Match not found." });
    return;
  }
  if (!canScoreMatch(req.actor, preMatch.scorerUserId)) {
    res.status(403).json({
      error: "Only the assigned Match Scorer or Sports Secretary can control the match clock.",
    });
    return;
  }

  const schema = z.object({
    action: z.enum(["START", "PAUSE", "RESET", "ADJUST"]),
    deltaMs: z.number().int().min(-3600000).max(3600000).optional(),
    expectedVersion: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid clock action." });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);

    if (!match) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }
    if (!canScoreMatch(req.actor, match.scorerUserId)) {
      return {
        ok: false as const,
        status: 403,
        error: "Only the assigned Match Scorer or Sports Secretary can control the match clock.",
      };
    }
    if (parsed.data.expectedVersion !== undefined && match.version !== parsed.data.expectedVersion) {
      return {
        ok: false as const,
        status: 409,
        error: "Stale match version detected. Please refresh before continuing.",
      };
    }

    const nowMs = Date.now();
    const prevCfg = (match.configJson as Record<string, unknown>) ?? {};
    const wasRunning = Boolean(prevCfg.clockRunning);
    const prevAnchor = prevCfg.clockAnchorMs ? Number(prevCfg.clockAnchorMs) : null;
    let clockAccumulatedMs = Math.max(0, Number(prevCfg.clockAccumulatedMs ?? 0));
    let clockRunning = wasRunning;
    let clockAnchorMs: number | null = prevAnchor;

    if (parsed.data.action === "START") {
      if (!wasRunning) {
        clockRunning = true;
        clockAnchorMs = nowMs;
      }
    } else if (parsed.data.action === "PAUSE") {
      if (wasRunning && prevAnchor !== null) {
        clockAccumulatedMs += Math.max(0, nowMs - prevAnchor);
      }
      clockRunning = false;
      clockAnchorMs = null;
    } else if (parsed.data.action === "ADJUST") {
      const delta = parsed.data.deltaMs ?? 0;
      if (wasRunning && prevAnchor !== null) {
        const currentElapsed = clockAccumulatedMs + Math.max(0, nowMs - prevAnchor);
        clockAccumulatedMs = Math.max(0, currentElapsed + delta);
        clockAnchorMs = nowMs;
      } else {
        clockAccumulatedMs = Math.max(0, clockAccumulatedMs + delta);
      }
    } else {
      clockRunning = false;
      clockAnchorMs = null;
      clockAccumulatedMs = 0;
    }

    const nextConfig = {
      ...prevCfg,
      clockRunning,
      clockAnchorMs,
      clockAccumulatedMs,
      clockManuallyReset: parsed.data.action === "RESET",
    };

    const [updated] = await tx
      .update(matches)
      .set({
        configJson: nextConfig,
        version: match.version + 1,
      })
      .where(and(eq(matches.id, matchId), eq(matches.version, match.version)))
      .returning();

    if (!updated) {
      return { ok: false as const, status: 409, error: "Concurrent clock update conflict." };
    }

    await recordAuditLog(tx, req.actor!.id, `MATCH_CLOCK_${parsed.data.action}`, "matches", matchId, {
      clockRunning,
      clockAnchorMs,
      clockAccumulatedMs,
    });

    return {
      ok: true as const,
      payload: {
        matchId,
        clockRunning,
        clockAnchorMs,
        clockAccumulatedMs,
        version: updated.version,
      },
    };
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  invalidateMatchCache(matchId);
  broadcastSse("MATCH_CLOCK", result.payload);
  res.json(result.payload);
});

router.post("/:id/events", requireAuth, async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }

  const [preMatch] = await db
    .select({ id: matches.id, scorerUserId: matches.scorerUserId })
    .from(matches)
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!preMatch) {
    res.status(404).json({ error: "Match not found." });
    return;
  }
  if (!canScoreMatch(req.actor, preMatch.scorerUserId)) {
    res.status(403).json({
      error: "Read-only access: Only the assigned Match Scorer or Sports Secretary can score this match.",
    });
    return;
  }

  const schema = z.object({
    eventType: z.string().min(2).max(40),
    payloadJson: z.record(z.string(), z.unknown()).default({}),
    matchClockMs: z.number().int().nonnegative().nullable().optional(),
    expectedVersion: z.number().int().positive().optional(),
    idempotencyKey: z.string().min(4).max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid scoring event payload." });
    return;
  }
  if (!isMatchEventPayloadWithinLimit(parsed.data.payloadJson, MAX_MATCH_EVENT_PAYLOAD_BYTES)) {
    res.status(400).json({
      error: `Scoring event payload exceeds maximum size of ${MAX_MATCH_EVENT_PAYLOAD_BYTES} bytes.`,
    });
    return;
  }

  const idemKey = extractIdempotencyKey(req);
  const idemScope = `MATCH_EVENT:${matchId}`;
  const requestHash = computeRequestPayloadHash(parsed.data);

  const result = await db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);

    if (idemKey) {
      const prior = await findIdempotencyRecord(
        tx,
        idemScope,
        idemKey,
        req.actor!.id,
        requestHash
      );
      if (prior) {
        return {
          ok: true as const,
          replayed: true as const,
          statusCode: prior.statusCode,
          responseJson: prior.responseJson,
        };
      }
    }

    if (!match) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }
    if (!canScoreMatch(req.actor, match.scorerUserId)) {
      return {
        ok: false as const,
        status: 403,
        error: "Read-only access: Only the assigned Match Scorer or Sports Secretary can score this match.",
      };
    }
    if (match.status !== "LIVE") {
      return { ok: false as const, status: 400, error: "Match must be LIVE to record scoring events." };
    }
    if (parsed.data.expectedVersion !== undefined && match.version !== parsed.data.expectedVersion) {
      return {
        ok: false as const,
        status: 409,
        error: "Stale match version detected. Please refresh before scoring.",
      };
    }

    const [sport] = await tx.select().from(sports).where(eq(sports.id, match.sportId)).limit(1);
    if (!sport || !isAllowedMatchEventType(sport.slug, parsed.data.eventType)) {
      return {
        ok: false as const,
        status: 400,
        error: `Invalid eventType '${parsed.data.eventType}' for sport '${sport?.slug ?? "unknown"}'.`,
      };
    }
    const pairTeams = await loadPairTeams(tx, match.teamAId, match.teamBId);
    const teamA = pairTeams.find((t) => t.id === match.teamAId);
    const teamB = pairTeams.find((t) => t.id === match.teamBId);

    const existingEvents = await tx
      .select()
      .from(matchEvents)
      .where(eq(matchEvents.matchId, matchId))
      .orderBy(asc(matchEvents.seq));

    const nextSeq = (existingEvents[existingEvents.length - 1]?.seq ?? 0) + 1;
    const [inserted] = await tx
      .insert(matchEvents)
      .values({
        matchId,
        seq: nextSeq,
        eventType: parsed.data.eventType,
        payloadJson: parsed.data.payloadJson,
        matchClockMs: parsed.data.matchClockMs ?? null,
        createdBy: req.actor!.id,
      })
      .returning();

    const allEvents = [...existingEvents, inserted];
    const prevCfg = (match.configJson as Record<string, unknown>) ?? {};
    const isClockBasedSport = ["football", "chess"].includes(
      sport?.slug ?? ""
    );
    const shouldAutoStartClock =
      isClockBasedSport &&
      !prevCfg.clockRunning &&
      !prevCfg.clockAnchorMs &&
      Number(prevCfg.clockAccumulatedMs ?? 0) === 0 &&
      !prevCfg.clockManuallyReset &&
      !["CLOCK_START", "CLOCK_PAUSE", "CLOCK_RESET"].includes(parsed.data.eventType);

    const nextCfg = shouldAutoStartClock
      ? {
          ...prevCfg,
          clockRunning: true,
          clockAnchorMs: Date.now(),
          clockAccumulatedMs: 0,
        }
      : prevCfg;

    const derived = reduceMatchEvents(
      (sport?.slug as SportId) ?? "cricket",
      allEvents.map((e) => ({
        id: e.id,
        seq: e.seq,
        occurredAt: e.occurredAt.toISOString(),
        matchClockMs: e.matchClockMs,
        eventType: e.eventType,
        payloadJson: e.payloadJson,
        voided: e.voided,
      })),
      {
        teamAShort: teamA?.shortCode ?? match.teamAShortCode ?? "TEAM A",
        teamBShort: teamB?.shortCode ?? match.teamBShortCode ?? "TEAM B",
        ...nextCfg,
      }
    );

    const [updatedMatch] = await tx
      .update(matches)
      .set({
        scoreSummary: derived.summaryText,
        configJson: nextCfg,
        version: match.version + 1,
      })
      .where(and(eq(matches.id, matchId), eq(matches.version, match.version)))
      .returning();

    if (!updatedMatch) {
      return { ok: false as const, status: 409, error: "Concurrent scoring conflict." };
    }

    const autoStartedClock = shouldAutoStartClock
      ? {
          clockRunning: true,
          clockAnchorMs: Number(nextCfg.clockAnchorMs),
          clockAccumulatedMs: 0,
        }
      : null;

    const responseJson = {
      event: inserted,
      derived,
      version: updatedMatch.version,
      clock: autoStartedClock,
    };

    if (idemKey) {
      await saveIdempotencyRecord(tx, {
        scope: idemScope,
        key: idemKey,
        actorUserId: req.actor!.id,
        requestHash,
        statusCode: 201,
        responseJson: responseJson as unknown as Record<string, unknown>,
      });
    }

    return {
      ok: true as const,
      replayed: false as const,
      inserted,
      derived,
      newVersion: updatedMatch.version,
      autoStartedClock,
      responseJson,
    };
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  if (result.replayed) {
    res.status(result.statusCode).json(result.responseJson);
    return;
  }

  if (result.autoStartedClock) {
    broadcastSse("MATCH_CLOCK", {
      matchId,
      ...result.autoStartedClock,
      version: result.newVersion,
    });
  }

  invalidateMatchCache(matchId);
  broadcastSse("MATCH_EVENT", {
    matchId,
    event: result.inserted,
    derived: result.derived,
    scoreSummary: result.derived.summaryText,
    version: result.newVersion,
  });

  res.status(201).json(result.responseJson);
});

router.post("/:id/events/:seq/void", requireAuth, async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  const seq = parsePositiveIntId(req.params.seq);
  if (!matchId || !seq) {
    res.status(400).json({ error: "Invalid match ID or event sequence." });
    return;
  }

  const expectedVersion =
    req.body && typeof req.body === "object" && Number.isInteger(req.body.expectedVersion)
      ? Number(req.body.expectedVersion)
      : undefined;

  const result = await db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);

    if (!match) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }
    if (!canScoreMatch(req.actor, match.scorerUserId)) {
      return {
        ok: false as const,
        status: 403,
        error: "Only the assigned Match Scorer or Sports Secretary can undo events.",
      };
    }
    if (match.status !== "LIVE") {
      return {
        ok: false as const,
        status: 409,
        error: "Cannot void events on a match that is not LIVE. Reopen the match first if correction is required.",
      };
    }
    if (expectedVersion !== undefined && match.version !== expectedVersion) {
      return {
        ok: false as const,
        status: 409,
        error: "Stale match version detected. Please refresh before undoing.",
      };
    }

    const [sport] = await tx.select().from(sports).where(eq(sports.id, match.sportId)).limit(1);
    const pairTeams = await loadPairTeams(tx, match.teamAId, match.teamBId);
    const teamA = pairTeams.find((t) => t.id === match.teamAId);
    const teamB = pairTeams.find((t) => t.id === match.teamBId);

    const [voidedRow] = await tx
      .update(matchEvents)
      .set({ voided: true })
      .where(and(eq(matchEvents.matchId, matchId), eq(matchEvents.seq, seq), eq(matchEvents.voided, false)))
      .returning();

    if (!voidedRow) {
      return { ok: false as const, status: 409, error: "Event already voided or not found." };
    }

    const allEvents = await tx
      .select()
      .from(matchEvents)
      .where(eq(matchEvents.matchId, matchId))
      .orderBy(asc(matchEvents.seq));

    const derived = reduceMatchEvents(
      (sport?.slug as SportId) ?? "cricket",
      allEvents.map((e) => ({
        id: e.id,
        seq: e.seq,
        occurredAt: e.occurredAt.toISOString(),
        matchClockMs: e.matchClockMs,
        eventType: e.eventType,
        payloadJson: e.payloadJson,
        voided: e.voided,
      })),
      {
        teamAShort: teamA?.shortCode ?? "TEAM A",
        teamBShort: teamB?.shortCode ?? "TEAM B",
        ...(match.configJson as Record<string, unknown>),
      }
    );

    const [updatedMatch] = await tx
      .update(matches)
      .set({ scoreSummary: derived.summaryText, version: match.version + 1 })
      .where(and(eq(matches.id, matchId), eq(matches.version, match.version)))
      .returning();

    if (!updatedMatch) {
      return { ok: false as const, status: 409, error: "Concurrent void conflict." };
    }

    await recordAuditLog(tx, req.actor!.id, "VOID_MATCH_EVENT", "match_events", `${matchId}:${seq}`, {});
    return { ok: true as const, derived, newVersion: updatedMatch.version };
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  invalidateMatchCache(matchId);
  broadcastSse("MATCH_EVENT", {
    matchId,
    voidedSeq: seq,
    derived: result.derived,
    scoreSummary: result.derived.summaryText,
    version: result.newVersion,
  });

  res.json({ derived: result.derived, version: result.newVersion });
});

router.patch("/:id/events/:seq", requireAuth, async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  const seq = parsePositiveIntId(req.params.seq);
  if (!matchId || !seq) {
    res.status(400).json({ error: "Invalid match ID or event sequence." });
    return;
  }

  const [preMatch] = await db
    .select({ id: matches.id, scorerUserId: matches.scorerUserId })
    .from(matches)
    .where(eq(matches.id, matchId))
    .limit(1);
  if (!preMatch) {
    res.status(404).json({ error: "Match not found." });
    return;
  }
  if (!canScoreMatch(req.actor, preMatch.scorerUserId)) {
    res.status(403).json({
      error: "Only the assigned Match Scorer or Sports Secretary can edit events.",
    });
    return;
  }

  const schema = z.object({
    payloadJson: z.record(z.string(), z.unknown()),
    matchClockMs: z.number().int().nonnegative().nullable().optional(),
    expectedVersion: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid event edit payload." });
    return;
  }
  if (!isMatchEventPayloadWithinLimit(parsed.data.payloadJson, MAX_MATCH_EVENT_PAYLOAD_BYTES)) {
    res.status(400).json({
      error: `Event payload exceeds ${MAX_MATCH_EVENT_PAYLOAD_BYTES} bytes.`,
    });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);

    if (!match) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }
    if (!canScoreMatch(req.actor, match.scorerUserId)) {
      return {
        ok: false as const,
        status: 403,
        error: "Only the assigned Match Scorer or Sports Secretary can edit events.",
      };
    }
    if (match.status !== "LIVE") {
      return {
        ok: false as const,
        status: 409,
        error: "Cannot edit events on a match that is not LIVE.",
      };
    }
    if (parsed.data.expectedVersion !== undefined && match.version !== parsed.data.expectedVersion) {
      return {
        ok: false as const,
        status: 409,
        error: "Stale match version detected. Please refresh before editing.",
      };
    }

    const [updatedEv] = await tx
      .update(matchEvents)
      .set({
        payloadJson: parsed.data.payloadJson,
        ...(parsed.data.matchClockMs !== undefined ? { matchClockMs: parsed.data.matchClockMs } : {}),
      })
      .where(and(eq(matchEvents.matchId, matchId), eq(matchEvents.seq, seq), eq(matchEvents.voided, false)))
      .returning();

    if (!updatedEv) {
      return { ok: false as const, status: 404, error: "Active event not found." };
    }

    const [sport] = await tx.select().from(sports).where(eq(sports.id, match.sportId)).limit(1);
    const pairTeams = await loadPairTeams(tx, match.teamAId, match.teamBId);
    const teamA = pairTeams.find((t) => t.id === match.teamAId);
    const teamB = pairTeams.find((t) => t.id === match.teamBId);

    const allEvents = await tx
      .select()
      .from(matchEvents)
      .where(eq(matchEvents.matchId, matchId))
      .orderBy(asc(matchEvents.seq));

    let derived;
    try {
      derived = reduceMatchEvents(
        (sport?.slug as SportId) ?? "cricket",
        allEvents.map((e) => ({
          id: e.id,
          seq: e.seq,
          occurredAt: e.occurredAt.toISOString(),
          matchClockMs: e.matchClockMs,
          eventType: e.eventType,
          payloadJson: e.payloadJson,
          voided: e.voided,
        })),
        {
          teamAShort: teamA?.shortCode ?? "TEAM A",
          teamBShort: teamB?.shortCode ?? "TEAM B",
          lineupA: match.lineupAJson,
          lineupB: match.lineupBJson,
          ...(match.configJson as Record<string, unknown>),
        }
      );
    } catch (err) {
      const badErr = new Error((err as Error).message || "Invalid event payload for sport reducer.");
      (badErr as Error & { status?: number }).status = 400;
      throw badErr;
    }

    const [updatedMatch] = await tx
      .update(matches)
      .set({ scoreSummary: derived.summaryText, version: match.version + 1 })
      .where(and(eq(matches.id, matchId), eq(matches.version, match.version)))
      .returning();

    if (!updatedMatch) {
      return { ok: false as const, status: 409, error: "Concurrent edit conflict." };
    }

    await recordAuditLog(tx, req.actor!.id, "EDIT_MATCH_EVENT", "match_events", `${matchId}:${seq}`, {});
    return { ok: true as const, event: updatedEv, derived, newVersion: updatedMatch.version };
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  invalidateMatchCache(matchId);
  broadcastSse("MATCH_EVENT", {
    matchId,
    editedSeq: seq,
    derived: result.derived,
    scoreSummary: result.derived.summaryText,
    version: result.newVersion,
  });

  res.json({ event: result.event, derived: result.derived, version: result.newVersion });
});

router.patch("/:id/lineup", requireAuth, async (req, res) => {
  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }
  const schema = z.object({
    side: z.enum(["A", "B"]),
    playerProfileIds: z.array(z.number().int().positive()),
    overrideReason: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid lineup payload." });
    return;
  }

  const uniqueIds = Array.from(new Set(parsed.data.playerProfileIds));
  if (uniqueIds.length > 0) {
    const excludedIds = await getExcludedNonStudentIds();
    const excludedSet = new Set(excludedIds);
    const validProfiles = await db
      .select({ id: playerProfiles.id, userId: users.id, accountType: users.accountType })
      .from(playerProfiles)
      .innerJoin(users, eq(playerProfiles.userId, users.id))
      .where(inArray(playerProfiles.id, uniqueIds));
    if (
      validProfiles.length !== uniqueIds.length ||
      validProfiles.some((p) => p.accountType !== "STUDENT" || excludedSet.has(p.userId))
    ) {
      res.status(400).json({ error: "All lineup playerProfileIds must belong to active student profiles." });
      return;
    }
  }

  const outcome = await db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);
    if (!match) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }
    if (match.status === "COMPLETED") {
      return { ok: false as const, status: 409, error: "Cannot edit lineup on a completed match." };
    }

    const targetTeamId = parsed.data.side === "A" ? match.teamAId : match.teamBId;
    const team = targetTeamId
      ? (await tx.select().from(teams).where(eq(teams.id, targetTeamId)).limit(1))[0] ?? null
      : null;
    const isTeamCaptain = Boolean(team && team.captainUserId === req.actor!.id);
    const isScorerOrAdmin = canScoreMatch(req.actor, match.scorerUserId);

    if (!isTeamCaptain && !isScorerOrAdmin) {
      return {
        ok: false as const,
        status: 403,
        error: "Only the team Captain, assigned Scorer, or Sports Secretary can update lineup.",
      };
    }

    const [row] = await tx
      .update(matches)
      .set(
        parsed.data.side === "A"
          ? { lineupAJson: uniqueIds }
          : { lineupBJson: uniqueIds }
      )
      .where(eq(matches.id, matchId))
      .returning();

    await recordAuditLog(
      tx,
      req.actor!.id,
      isScorerOrAdmin && !isTeamCaptain ? "LINEUP_GROUND_OVERRIDE" : "MATCH_LINEUP_UPDATED",
      "matches",
      matchId,
      {
        side: parsed.data.side,
        playerCount: uniqueIds.length,
        reason: parsed.data.overrideReason ?? "Match-scoped lineup adjustment",
      }
    );
    return { ok: true as const, match: row };
  });

  if (!outcome.ok) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }

  invalidateMatchCache(matchId);
  broadcastSse("MATCH_LINEUP", {
    matchId,
    side: parsed.data.side,
    playerProfileIds: uniqueIds,
  });
  res.json({ match: outcome.match });
});

router.post("/:id/lineup/members", requireAuth, async (req, res) => {
  if (!hasGlobalSportsAuthority(req.actor)) {
    res.status(403).json({ error: "Only Sports Secretary or Faculty Advisor can modify match-scoped squads." });
    return;
  }

  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }
  const schema = z.object({
    side: z.enum(["A", "B"]),
    action: z.enum(["ADD", "REMOVE"]),
    playerProfileId: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid match lineup member payload." });
    return;
  }

  const excludedIds = await getExcludedNonStudentIds();
  const [profile] = await db
    .select({ id: playerProfiles.id, userId: users.id, accountType: users.accountType })
    .from(playerProfiles)
    .innerJoin(users, eq(playerProfiles.userId, users.id))
    .where(eq(playerProfiles.id, parsed.data.playerProfileId))
    .limit(1);
  if (!profile) {
    res.status(404).json({ error: "Player profile not found." });
    return;
  }
  if (profile.accountType !== "STUDENT" || excludedIds.includes(profile.userId)) {
    res.status(400).json({ error: "Only eligible student accounts can be added to match lineups." });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);
    if (!match) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }
    if (match.status === "COMPLETED") {
      return { ok: false as const, status: 409, error: "Cannot edit lineup on a completed match." };
    }

    const currentList = Array.isArray(
      parsed.data.side === "A" ? match.lineupAJson : match.lineupBJson
    )
      ? [...(parsed.data.side === "A" ? match.lineupAJson : match.lineupBJson)]
      : [];

    const nextList =
      parsed.data.action === "ADD"
        ? Array.from(new Set([...currentList, parsed.data.playerProfileId]))
        : currentList.filter((id) => id !== parsed.data.playerProfileId);

    const [row] = await tx
      .update(matches)
      .set(parsed.data.side === "A" ? { lineupAJson: nextList } : { lineupBJson: nextList })
      .where(eq(matches.id, matchId))
      .returning();

    await recordAuditLog(tx, req.actor!.id, "MATCH_LINEUP_UPDATED", "matches", matchId, {
      side: parsed.data.side,
      action: parsed.data.action,
      playerProfileId: parsed.data.playerProfileId,
    });
    return { ok: true as const, match: row };
  });

  if (!outcome.ok) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }

  invalidateMatchCache(matchId);
  broadcastSse("MATCH_STATUS", { matchId });
  res.json({ match: outcome.match });
});

async function recomputeStandingsForTournamentSport(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  tournamentId: number | null,
  sportId: number
) {
  if (!tournamentId) return;
  const [sport] = await tx.select().from(sports).where(eq(sports.id, sportId)).limit(1);
  const sportSlug = (sport?.slug as SportId) ?? "cricket";

  const sportTeams = await tx
    .select()
    .from(teams)
    .where(and(eq(teams.tournamentId, tournamentId), eq(teams.sportId, sportId)));
  const teamMap = Object.fromEntries(sportTeams.map((t) => [t.id, t]));

  const sportMatches = await tx
    .select()
    .from(matches)
    .where(
      and(
        eq(matches.tournamentId, tournamentId),
        eq(matches.matchCategory, "TOURNAMENT"),
        eq(matches.sportId, sportId),
        eq(matches.status, "COMPLETED")
      )
    );

  const allEvents =
    sportMatches.length > 0
      ? await tx
          .select()
          .from(matchEvents)
          .where(inArray(matchEvents.matchId, sportMatches.map((m) => m.id)))
          .orderBy(asc(matchEvents.seq))
      : [];

  const completedInputs = sportMatches.map((m) => {
    const mEvents = allEvents.filter((e) => e.matchId === m.id);
    const derived = reduceMatchEvents(
      sportSlug,
      mEvents.map((e) => ({
        id: e.id,
        seq: e.seq,
        occurredAt: e.occurredAt.toISOString(),
        matchClockMs: e.matchClockMs,
        eventType: e.eventType,
        payloadJson: e.payloadJson,
        voided: e.voided,
      })),
      {
        teamAShort: (m.teamAId ? teamMap[m.teamAId]?.shortCode : null) ?? m.teamAShortCode ?? "A",
        teamBShort: (m.teamBId ? teamMap[m.teamBId]?.shortCode : null) ?? m.teamBShortCode ?? "B",
        ...(m.configJson as Record<string, unknown>),
      }
    );
    return {
      teamAId: m.teamAId ?? 0,
      teamBId: m.teamBId ?? 0,
      winnerTeamId: m.winnerTeamId,
      sportId: sportSlug,
      derived,
      isWalkover: Boolean((m.configJson as Record<string, unknown> | null)?.walkover),
    };
  });

  const computed = computeStandingsByTrack(sportSlug, sportTeams, completedInputs);

  for (const row of computed) {
    await tx
      .insert(standings)
      .values({
        tournamentId,
        sportId,
        teamId: row.teamId,
        played: row.played,
        won: row.won,
        lost: row.lost,
        drawn: row.drawn,
        points: row.points,
        nrr: row.nrr,
        goalDiff: row.goalDiff,
        goalsFor: row.goalsFor,
        goalsAgainst: row.goalsAgainst,
        setsWon: row.setsWon,
        setsLost: row.setsLost,
        rank: row.rank,
      })
      .onConflictDoUpdate({
        target: [standings.tournamentId, standings.sportId, standings.teamId],
        set: {
          played: row.played,
          won: row.won,
          lost: row.lost,
          drawn: row.drawn,
          points: row.points,
          nrr: row.nrr,
          goalDiff: row.goalDiff,
          goalsFor: row.goalsFor,
          goalsAgainst: row.goalsAgainst,
          setsWon: row.setsWon,
          setsLost: row.setsLost,
          rank: row.rank,
          updatedAt: new Date(),
        },
      });
  }
}

router.patch("/:id", requireAuth, async (req, res) => {
  if (!hasGlobalSportsAuthority(req.actor)) {
    res.status(403).json({ error: "Only Sports Secretary or Faculty Advisor can edit scheduled matches." });
    return;
  }

  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }
  const [existing] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Match not found." });
    return;
  }

  const rawBody = req.body && typeof req.body === "object" ? req.body : {};
  const normalized = {
    ...rawBody,
    scheduledAt: rawBody.scheduledAt ?? rawBody.scheduledTime,
    roundLabel: rawBody.roundLabel ?? rawBody.stage,
  };

  const schema = z.object({
    roundLabel: z.string().trim().min(2).max(80).optional(),
    matchOrder: z.number().int().positive().optional(),
    venue: z.string().trim().min(2).max(160).optional(),
    scheduledAt: z.string().datetime().optional(),
    teamAId: z.number().int().positive().optional(),
    teamBId: z.number().int().positive().optional(),
    scorerUserId: z.number().int().positive().nullable().optional(),
    expectedVersion: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(normalized);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid match update payload." });
    return;
  }

  if (parsed.data.scorerUserId) {
    const [scorerRow] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, parsed.data.scorerUserId))
      .limit(1);
    if (!scorerRow) {
      res.status(404).json({ error: "Assigned scorer user not found." });
      return;
    }
  }

  const nextTeamAId = parsed.data.teamAId ?? existing.teamAId;
  const nextTeamBId = parsed.data.teamBId ?? existing.teamBId;
  if (nextTeamAId === nextTeamBId) {
    res.status(400).json({ error: "Team A and Team B must be different teams." });
    return;
  }

  if (parsed.data.teamAId !== undefined || parsed.data.teamBId !== undefined) {
    if (!existing.tournamentId || !nextTeamAId || !nextTeamBId) {
      res.status(400).json({ error: "Cannot assign tournament teams to an exhibition match." });
      return;
    }
    const pairTeams = await db
      .select()
      .from(teams)
      .where(
        and(
          eq(teams.tournamentId, existing.tournamentId),
          eq(teams.sportId, existing.sportId),
          inArray(teams.id, [nextTeamAId, nextTeamBId])
        )
      );
    if (
      pairTeams.length !== 2 ||
      pairTeams.some((t) => t.submissionStatus !== "APPROVED" && t.submissionStatus !== "LOCKED")
    ) {
      res.status(400).json({ error: "Both teams must be APPROVED for this tournament and sport." });
      return;
    }
  }

  const editOutcome = await db.transaction(async (tx) => {
    const [lockedMatch] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);

    if (!lockedMatch) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }
    if (
      parsed.data.expectedVersion !== undefined &&
      lockedMatch.version !== parsed.data.expectedVersion
    ) {
      return {
        ok: false as const,
        status: 409,
        error: "Match updated concurrently (stale version). Refreshing state.",
      };
    }

    const [row] = await tx
      .update(matches)
      .set({
        ...(parsed.data.roundLabel !== undefined ? { roundLabel: parsed.data.roundLabel } : {}),
        ...(parsed.data.matchOrder !== undefined ? { matchOrder: parsed.data.matchOrder } : {}),
        ...(parsed.data.venue !== undefined ? { venue: parsed.data.venue } : {}),
        ...(parsed.data.scheduledAt !== undefined ? { scheduledAt: new Date(parsed.data.scheduledAt) } : {}),
        ...(parsed.data.teamAId !== undefined ? { teamAId: parsed.data.teamAId } : {}),
        ...(parsed.data.teamBId !== undefined ? { teamBId: parsed.data.teamBId } : {}),
        ...(parsed.data.scorerUserId !== undefined ? { scorerUserId: parsed.data.scorerUserId } : {}),
        version: lockedMatch.version + 1,
      })
      .where(and(eq(matches.id, matchId), eq(matches.version, lockedMatch.version)))
      .returning();

    if (!row) {
      return {
        ok: false as const,
        status: 409,
        error: "Match updated concurrently (stale version). Refreshing state.",
      };
    }

    if (
      lockedMatch.status === "COMPLETED" &&
      (parsed.data.teamAId !== undefined || parsed.data.teamBId !== undefined)
    ) {
      await recomputeStandingsForTournamentSport(tx, lockedMatch.tournamentId, lockedMatch.sportId);
    }

    await recordAuditLog(tx, req.actor!.id, "EDIT_MATCH", "matches", matchId, {
      fields: Object.keys(parsed.data),
    });
    return { ok: true as const, row };
  });

  if (!editOutcome.ok) {
    res.status(editOutcome.status).json({ error: editOutcome.error });
    return;
  }
  const updated = editOutcome.row;

  invalidateMatchCache(matchId);
  broadcastSse("MATCH_STATUS", { matchId, version: updated.version });
  res.json({ match: updated });
});

router.delete("/:id", requireAuth, async (req, res) => {
  if (!hasGlobalSportsAuthority(req.actor)) {
    res.status(403).json({ error: "Only Sports Secretary or Faculty Advisor can delete matches." });
    return;
  }

  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match ID." });
    return;
  }
  const [existing] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
  if (!existing) {
    res.status(404).json({ error: "Match not found." });
    return;
  }

  await db.transaction(async (tx) => {
    await tx.delete(matches).where(eq(matches.id, matchId));
    if (existing.status === "COMPLETED") {
      await recomputeStandingsForTournamentSport(tx, existing.tournamentId, existing.sportId);
    }
    await recordAuditLog(tx, req.actor!.id, "DELETE_MATCH", "matches", matchId, {
      tournamentId: existing.tournamentId,
      sportId: existing.sportId,
      status: existing.status,
    });
  });

  invalidateMatchCache(matchId);
  invalidateBootstrapCache();
  const liveCountRows = await db.select({ id: matches.id }).from(matches).where(eq(matches.status, "LIVE"));
  broadcastSse("MATCH_STATUS", { matchId, deleted: true, hasLiveMatches: liveCountRows.length > 0 });
  broadcastSse("NAV_UPDATED", { hasLiveMatches: liveCountRows.length > 0 });
  res.json({ ok: true });
});

router.post("/:id/verify", requireAuth, async (req, res) => {
  if (!hasGlobalSportsAuthority(req.actor)) {
    res.status(403).json({ error: "Only Sports Secretary or Faculty Advisor can verify match results." });
    return;
  }

  const matchId = parsePositiveIntId(req.params.id);
  if (!matchId) {
    res.status(400).json({ error: "Invalid match id." });
    return;
  }

  const schema = z.object({
    winnerTeamId: z.number().int().positive().nullable(),
    resultNote: z.string().min(2).max(240),
    mvpPlayerProfileId: z.number().int().positive().nullable().optional(),
    expectedVersion: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid verification payload." });
    return;
  }

  const outcome = await db.transaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for("update")
      .limit(1);

    if (!match) {
      return { ok: false as const, status: 404, error: "Match not found." };
    }
    if (parsed.data.expectedVersion !== undefined && match.version !== parsed.data.expectedVersion) {
      return {
        ok: false as const,
        status: 409,
        error: "Match updated concurrently (stale version). Refreshing state.",
      };
    }

    if (
      parsed.data.winnerTeamId !== null &&
      parsed.data.winnerTeamId !== match.teamAId &&
      parsed.data.winnerTeamId !== match.teamBId
    ) {
      return {
        ok: false as const,
        status: 400,
        error: "winnerTeamId must be one of the participating teams in this match.",
      };
    }

    const prevSummary = (match.scoreSummary ?? "").trim().toLowerCase();
    const shouldReplaceSummary =
      prevSummary === "" ||
      prevSummary === "scheduled" ||
      prevSummary === "kickoff scheduled" ||
      prevSummary === "live — in progress";

    await tx
      .update(matches)
      .set({
        status: "COMPLETED",
        winnerTeamId: parsed.data.winnerTeamId,
        ...(parsed.data.mvpPlayerProfileId !== undefined
          ? { motmPlayerProfileId: parsed.data.mvpPlayerProfileId }
          : {}),
        resultNote: parsed.data.resultNote.trim(),
        ...(shouldReplaceSummary ? { scoreSummary: parsed.data.resultNote.trim() } : {}),
        verifiedBy: req.actor!.id,
        verifiedAt: new Date(),
        version: match.version + 1,
      })
      .where(and(eq(matches.id, matchId), eq(matches.version, match.version)));

    if (match.tournamentId && match.matchCategory !== "EXHIBITION") {
      await recomputeStandingsForTournamentSport(tx, match.tournamentId, match.sportId);
    }

    if (parsed.data.mvpPlayerProfileId && match.tournamentId && match.matchCategory !== "EXHIBITION") {
      await tx
        .update(playerMatchStats)
        .set({ isMvp: false })
        .where(eq(playerMatchStats.matchId, matchId));

      const verifyTeamIds = [match.teamAId, match.teamBId].filter(
        (id): id is number => typeof id === "number" && id > 0
      );
      const [mvpRoster] =
        verifyTeamIds.length > 0
          ? await tx
              .select({ teamId: teamRosters.teamId })
              .from(teamRosters)
              .where(
                and(
                  inArray(teamRosters.teamId, verifyTeamIds),
                  eq(teamRosters.playerProfileId, parsed.data.mvpPlayerProfileId)
                )
              )
              .limit(1)
          : [];

      const mvpTeamId = mvpRoster?.teamId ?? parsed.data.winnerTeamId ?? match.teamAId;
      if (mvpTeamId) {
        await tx
          .insert(playerMatchStats)
          .values({
            matchId,
            playerProfileId: parsed.data.mvpPlayerProfileId,
            teamId: mvpTeamId,
            sportId: match.sportId,
            statsJson: { verifiedResult: parsed.data.resultNote },
            isMvp: true,
            verified: true,
          })
          .onConflictDoUpdate({
            target: [playerMatchStats.matchId, playerMatchStats.playerProfileId],
            set: { teamId: mvpTeamId, isMvp: true, verified: true },
          });
      }
    }

    await recordAuditLog(tx, req.actor!.id, "VERIFY_MATCH_RESULT", "matches", matchId, {
      winnerTeamId: parsed.data.winnerTeamId,
      resultNote: parsed.data.resultNote,
    });

    return { ok: true as const };
  });

  if (!outcome.ok) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }

  invalidateMatchCache(matchId);
  invalidateBootstrapCache();
  const liveCountRows = await db.select({ id: matches.id }).from(matches).where(eq(matches.status, "LIVE"));
  broadcastSse("MATCH_STATUS", {
    matchId,
    status: "COMPLETED",
    verified: true,
    hasLiveMatches: liveCountRows.length > 0,
  });
  broadcastSse("NAV_UPDATED", { hasLiveMatches: liveCountRows.length > 0 });

  res.json({ ok: true });
});

export default router;
