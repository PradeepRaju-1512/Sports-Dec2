export interface MottMatchInput {
  id: number;
  teamAId: number | null;
  teamBId: number | null;
  motmPlayerProfileId: number | null;
  lineupAJson: number[] | null;
  lineupBJson: number[] | null;
}

export interface MottEventInput {
  matchId: number;
  eventType: string;
  payloadJson: Record<string, unknown> | null;
  voided: boolean;
}

export interface MottContender {
  playerProfileId: number;
  displayName: string;
  teamName: string;
  track: string;
  motmCount: number;
  goals: number;
  assists: number;
  cleanSheets: number;
  yellowCards: number;
  redCards: number;
  runs: number;
  wickets: number;
  fieldingDismissals: number;
  sportActions: number;
  points: number;
}

export function computeMottContendersForSport(params: {
  sportSlug: string;
  completedMatches: MottMatchInput[];
  matchEvents: MottEventInput[];
  mvpByMatchId: Record<number, number>;
  rosterNameMap: Record<number, { name: string; teamId: number }>;
  teamMap: Record<number, { name: string; track?: string | null }>;
}): MottContender[] {
  const { sportSlug, completedMatches, matchEvents, mvpByMatchId, rosterNameMap, teamMap } = params;

  const agg = new Map<number, Omit<MottContender, "points">>();

  const ensureAgg = (pid: number, fallbackTeamId?: number) => {
    if (!agg.has(pid)) {
      const meta = rosterNameMap[pid];
      const resolvedTeamId = meta?.teamId ?? fallbackTeamId;
      const teamRow = resolvedTeamId ? teamMap[resolvedTeamId] : undefined;
      agg.set(pid, {
        playerProfileId: pid,
        displayName: meta?.name ?? `Player #${pid}`,
        teamName: teamRow?.name ?? "Team",
        track: teamRow?.track ?? "COMBINED",
        motmCount: 0,
        goals: 0,
        assists: 0,
        cleanSheets: 0,
        yellowCards: 0,
        redCards: 0,
        runs: 0,
        wickets: 0,
        fieldingDismissals: 0,
        sportActions: 0,
      });
    }
    return agg.get(pid)!;
  };

  for (const m of completedMatches) {
    const motmId = m.motmPlayerProfileId ?? mvpByMatchId[m.id] ?? null;
    if (motmId) {
      ensureAgg(motmId, m.teamAId ?? undefined).motmCount += 1;
    }

    const mEvents = matchEvents.filter((e) => e.matchId === m.id && !e.voided);
    let goalsA = 0;
    let goalsB = 0;
    const ycMap: Record<number, number> = {};
    const appearedA = new Set<number>(Array.isArray(m.lineupAJson) ? m.lineupAJson : []);
    const appearedB = new Set<number>(Array.isArray(m.lineupBJson) ? m.lineupBJson : []);

    for (const ev of mEvents) {
      const p = (ev.payloadJson ?? {}) as Record<string, unknown>;
      const sideTeamId = (p.side === "B" ? m.teamBId : m.teamAId) ?? undefined;

      if (sportSlug === "cricket") {
        if (ev.eventType === "BALL") {
          const batterId = Number(p.batterId ?? 0);
          const bowlerId = Number(p.bowlerId ?? 0);
          const fielderId = Number(p.fielderId ?? 0);
          const extraType = p.extraType ? String(p.extraType) : null;
          const runs = Number(p.runs ?? 0);
          const battingTeamId = (p.side === "B" ? m.teamBId : m.teamAId) ?? undefined;
          const bowlingTeamId = (p.side === "B" ? m.teamAId : m.teamBId) ?? undefined;

          if (batterId > 0 && extraType !== "WD" && extraType !== "B" && extraType !== "LB" && runs > 0) {
            ensureAgg(batterId, battingTeamId).runs += runs;
          }
          if (Boolean(p.wicket)) {
            const wt = String(p.wicketType ?? "BOWLED").toUpperCase();
            if (wt !== "RETIRED_HURT") {
              if (wt !== "RUN_OUT" && bowlerId > 0) {
                ensureAgg(bowlerId, bowlingTeamId).wickets += 1;
              }
              if (fielderId > 0 && (wt === "CAUGHT" || wt === "STUMPED" || wt === "RUN_OUT")) {
                ensureAgg(fielderId, bowlingTeamId).fieldingDismissals += 1;
              }
            }
          }
        }
        continue;
      }

      if (sportSlug === "football") {
        if (ev.eventType === "SUB") {
          const inId = Number(p.playerInId ?? p.inPlayerId ?? p.playerId ?? 0);
          if (inId > 0) {
            if (p.side === "B") appearedB.add(inId);
            else appearedA.add(inId);
          }
        } else if (ev.eventType === "GOAL") {
          const rawSide = p.side === "B" ? "B" : "A";
          const isOwn = p.goalType === "OWN_GOAL" || Boolean(p.ownGoal);
          const scoringSide = isOwn ? (rawSide === "A" ? "B" : "A") : rawSide;
          if (scoringSide === "A") goalsA += 1;
          else goalsB += 1;
          const scorerId = Number(p.scorerId ?? 0);
          const assistId = Number(p.assistId ?? 0);
          if (scorerId > 0 && !isOwn) {
            ensureAgg(scorerId, sideTeamId).goals += 1;
          }
          if (assistId > 0 && !isOwn) {
            ensureAgg(assistId, sideTeamId).assists += 1;
          }
        } else if (ev.eventType === "CARD") {
          const pid = Number(p.playerId ?? 0);
          if (pid > 0) {
            const row = ensureAgg(pid, sideTeamId);
            if (p.card === "YELLOW") {
              ycMap[pid] = (ycMap[pid] ?? 0) + 1;
              row.yellowCards += 1;
              if (ycMap[pid] >= 2) row.redCards += 1;
            } else {
              row.redCards += 1;
            }
          }
        }
        continue;
      }

      // Generic sport-aware attribution for Kabaddi, Kho-Kho, Volleyball, Badminton, TT, Chess, Carrom, Throwball
      if (ev.eventType === "CARD" || ev.eventType === "SANCTION") {
        const pid = Number(p.playerId ?? 0);
        if (pid > 0) {
          const row = ensureAgg(pid, sideTeamId);
          const card = String(p.card ?? "").toUpperCase();
          if (card === "YELLOW") {
            row.yellowCards += 1;
          } else if (card === "RED" || card === "BLACK" || card === "YR_2") {
            row.redCards += 1;
          }
        }
      } else {
        const actorIds = new Set<number>();
        for (const key of ["playerId", "scorerId", "defenderId", "chaserId", "raiderId"]) {
          const val = Number(p[key] ?? 0);
          if (val > 0) actorIds.add(val);
        }
        for (const pid of actorIds) {
          ensureAgg(pid, sideTeamId).sportActions += 1;
        }
      }
    }

    if (sportSlug === "football" && mEvents.length > 0) {
      if (goalsB === 0 && m.teamAId) {
        for (const pid of appearedA) {
          ensureAgg(pid, m.teamAId).cleanSheets += 1;
        }
      }
      if (goalsA === 0 && m.teamBId) {
        for (const pid of appearedB) {
          ensureAgg(pid, m.teamBId).cleanSheets += 1;
        }
      }
    }
  }

  return Array.from(agg.values())
    .map((c) => {
      const points =
        sportSlug === "cricket"
          ? c.motmCount * 10 + c.runs * 1 + c.wickets * 15 + c.fieldingDismissals * 8
          : sportSlug === "football"
          ? c.motmCount * 10 +
            c.goals * 5 +
            c.assists * 3 +
            c.cleanSheets * 3 -
            c.yellowCards * 1 -
            c.redCards * 4
          : c.motmCount * 10 + c.sportActions * 2 - c.yellowCards * 1 - c.redCards * 4;
      return { ...c, points };
    })
    .sort((a, b) => b.points - a.points || b.motmCount - a.motmCount || b.goals - a.goals)
    .slice(0, 12);
}
