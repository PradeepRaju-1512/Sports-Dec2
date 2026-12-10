import { formatClockMs, type MatchEventRecord, type SportId } from "./types.ts";

export interface FormattedTimelineItem {
  seq: number;
  contextLabel: string;
  badge: string;
  badgeTone: "crimson" | "ochre" | "emerald" | "neutral";
  headline: string;
  subline: string;
  voided: boolean;
  rawEvent: MatchEventRecord;
}

export interface TimelineFormatterContext {
  sportId: SportId;
  teamAShort: string;
  teamBShort: string;
  playerNames: Record<number, string>;
}

/**
 * Converts raw match_events into clean, human-readable timeline rows without dumping JSON.
 */
export function formatMatchTimeline(
  events: MatchEventRecord[],
  ctx: TimelineFormatterContext
): FormattedTimelineItem[] {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  let cricketLegalBalls = 0;
  let activeSuperOverIdx = 0;
  let setNumber = 1;

  const teamForSide = (side: unknown) =>
    side === "B" ? ctx.teamBShort : ctx.teamAShort;

  const playerLabel = (id: unknown) => {
    const num = Number(id);
    if (!Number.isFinite(num) || num <= 0) return null;
    return ctx.playerNames[num] ?? `Player #${num}`;
  };

  const items: FormattedTimelineItem[] = ordered.map((ev) => {
    const p = ev.payloadJson ?? {};
    const clockCtx =
      typeof ev.matchClockMs === "number" && ev.matchClockMs > 0
        ? formatClockMs(ev.matchClockMs)
        : null;
    const voided = Boolean(ev.voided);

    if (ev.eventType === "CLOCK_START" || ev.eventType === "CLOCK_PAUSE" || ev.eventType === "CLOCK_RESET") {
      const label =
        ev.eventType === "CLOCK_START"
          ? "Clock Started"
          : ev.eventType === "CLOCK_PAUSE"
          ? "Clock Paused"
          : "Clock Reset";
      return {
        seq: ev.seq,
        contextLabel: clockCtx ?? "Clock",
        badge: "CLK",
        badgeTone: "neutral",
        headline: label,
        subline: "Official match timer event",
        voided,
        rawEvent: ev,
      };
    }

    if (ctx.sportId === "cricket") {
      if (ev.eventType === "TARGET_REVISION" || ev.eventType === "REVISED_TARGET") {
        const revOv = Number(p.revisedOvers ?? 0);
        const revTg = Number(p.revisedTarget ?? 0);
        const reasonText = typeof p.reason === "string" && p.reason.trim() ? p.reason.trim() : "Reduced-overs target revision";
        return {
          seq: ev.seq,
          contextLabel: "DLS / Target",
          badge: "REV",
          badgeTone: "ochre",
          headline: `Revised Target: ${revTg > 0 ? `${revTg} runs` : "Updated"} in ${revOv > 0 ? `${revOv} overs` : "reduced overs"}`,
          subline: reasonText,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "INNINGS_SWITCH") {
        if (!voided) cricketLegalBalls = 0;
        const battingTeam = teamForSide(p.battingSide);
        return {
          seq: ev.seq,
          contextLabel: "Innings",
          badge: "SWITCH",
          badgeTone: "ochre",
          headline: `${battingTeam} takes strike for 2nd Innings`,
          subline: "Innings break",
          voided,
          rawEvent: ev,
        };
      }

      if (ev.eventType === "SUPER_OVER_START" || ev.eventType === "SUPER_OVER_SWITCH") {
        if (!voided) {
          cricketLegalBalls = 0;
          if (ev.eventType === "SUPER_OVER_START") {
            activeSuperOverIdx = Number(p.superOverIndex ?? activeSuperOverIdx + 1);
          }
        }
        const battingTeam = teamForSide(p.battingSide);
        return {
          seq: ev.seq,
          contextLabel: `SO${activeSuperOverIdx || 1}`,
          badge: "SO",
          badgeTone: "crimson",
          headline:
            ev.eventType === "SUPER_OVER_START"
              ? `Super Over ${activeSuperOverIdx || 1} — ${battingTeam} batting`
              : `Super Over ${activeSuperOverIdx || 1} — ${battingTeam} chasing`,
          subline: "Super Over",
          voided,
          rawEvent: ev,
        };
      }

      if (ev.eventType === "SWAP_STRIKE" || ev.eventType === "SET_PLAYERS") {
        return {
          seq: ev.seq,
          contextLabel: activeSuperOverIdx > 0 ? `SO${activeSuperOverIdx}` : "Crease",
          badge: ev.eventType === "SWAP_STRIKE" ? "⇄" : "XI",
          badgeTone: "neutral",
          headline:
            ev.eventType === "SWAP_STRIKE"
              ? "Strike swapped manually"
              : "Crease / Bowler updated",
          subline: "Match control",
          voided,
          rawEvent: ev,
        };
      }

      if (ev.eventType === "BALL") {
        const extraType = (p.extraType as string | null) ?? null;
        const isLegal = extraType !== "WD" && extraType !== "NB";
        const soPrefix = activeSuperOverIdx > 0 ? `SO${activeSuperOverIdx} · ` : "";
        let overLabel = `${soPrefix}${Math.floor(cricketLegalBalls / 6)}.${cricketLegalBalls % 6} ov`;
        if (!voided && isLegal) {
          cricketLegalBalls += 1;
          overLabel = `${soPrefix}${Math.floor((cricketLegalBalls - 1) / 6)}.${((cricketLegalBalls - 1) % 6) + 1} ov`;
        }

        const runs = Number(p.runs ?? 0);
        const isWicket = Boolean(p.wicket);
        const batter = playerLabel(p.batterId);
        const bowler = playerLabel(p.bowlerId);
        const team = teamForSide(p.side);

        let badge = `${runs}`;
        let badgeTone: FormattedTimelineItem["badgeTone"] = "neutral";
        let actionDesc = runs === 0 ? "Dot ball" : runs === 1 ? "1 run" : `${runs} runs`;

        if (isWicket) {
          badge = "W";
          badgeTone = "crimson";
          const wType = String(p.wicketType ?? "OUT").replace(/_/g, " ");
          actionDesc = `Wicket (${wType})`;
        } else if (extraType === "WD") {
          badge = runs > 0 ? `${runs}WD` : "WD";
          badgeTone = "ochre";
          actionDesc = `Wide (+${runs + 1})`;
        } else if (extraType === "NB") {
          badge = runs > 0 ? `${runs}NB` : "NB";
          badgeTone = "ochre";
          actionDesc = `No Ball (+${runs + 1})`;
        } else if (extraType === "LB" || extraType === "B") {
          badge = `${runs}${extraType}`;
          actionDesc = `${extraType === "LB" ? "Leg Bye" : "Bye"} (+${runs})`;
        } else if (runs === 4) {
          badge = "4";
          badgeTone = "ochre";
          actionDesc = "Boundary Four";
        } else if (runs === 6) {
          badge = "6";
          badgeTone = "emerald";
          actionDesc = "Maximum Six";
        }

        const actors = [batter, bowler ? `b. ${bowler}` : null].filter(Boolean).join(" • ");
        return {
          seq: ev.seq,
          contextLabel: overLabel,
          badge,
          badgeTone,
          headline: `${team}: ${actionDesc}`,
          subline: actors || `${team} batting`,
          voided,
          rawEvent: ev,
        };
      }
    }

    if (ctx.sportId === "football") {
      const team = teamForSide(p.side);
      if (ev.eventType === "GOAL") {
        const scorer = playerLabel(p.scorerId);
        const assist = playerLabel(p.assistId);
        const goalType = String(p.goalType ?? "OPEN_PLAY");
        const isOwnGoal = goalType === "OWN_GOAL" || Boolean(p.ownGoal);
        const benefitTeam = isOwnGoal ? teamForSide(p.side === "A" ? "B" : "A") : team;
        const typeLabel =
          goalType === "PENALTY"
            ? "Penalty"
            : goalType === "FREE_KICK"
            ? "Free Kick"
            : isOwnGoal
            ? "Own Goal"
            : "Open Play";
        return {
          seq: ev.seq,
          contextLabel: p.minute ? `${p.minute}'` : clockCtx ?? "Match",
          badge: isOwnGoal ? "OG" : "GOAL",
          badgeTone: isOwnGoal ? "ochre" : "emerald",
          headline: `${isOwnGoal ? "Own Goal" : "Goal"} — ${benefitTeam}${scorer ? ` (${scorer})` : ""}`,
          subline: assist ? `${typeLabel} · Assist: ${assist}` : typeLabel,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "CARD") {
        const card = String(p.card ?? "YELLOW");
        const player = playerLabel(p.playerId);
        const reason = p.reason ? String(p.reason).replace(/_/g, " ") : "";
        return {
          seq: ev.seq,
          contextLabel: p.minute ? `${p.minute}'` : clockCtx ?? "Match",
          badge: card === "RED" ? "RC" : "YC",
          badgeTone: card === "RED" ? "crimson" : "ochre",
          headline: `${card === "RED" ? "Red" : "Yellow"} Card — ${team}${player ? ` (${player})` : ""}`,
          subline: reason || `${team} disciplinary card`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SUB") {
        const outPlayer = playerLabel(p.outId) ?? "Player Off";
        const inPlayer = playerLabel(p.inId) ?? "Player On";
        return {
          seq: ev.seq,
          contextLabel: p.minute ? `${p.minute}'` : clockCtx ?? "Sub",
          badge: "SUB",
          badgeTone: "neutral",
          headline: `Substitution — ${team}`,
          subline: `IN: ${inPlayer} · OUT: ${outPlayer}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "ADDED_TIME") {
        const mins = Number(p.minutes ?? p.minute ?? 0);
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Added",
          badge: `+${mins}'`,
          badgeTone: "ochre",
          headline: `Added Time: +${mins} minute${mins === 1 ? "" : "s"}`,
          subline: "Stoppage time announced",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "PENALTY_SHOOTOUT") {
        const scored = Boolean(p.scored);
        const kicker = playerLabel(p.kickerId);
        return {
          seq: ev.seq,
          contextLabel: `R${Number(p.round ?? 1)}`,
          badge: scored ? "✓" : "✕",
          badgeTone: scored ? "emerald" : "crimson",
          headline: `Shootout ${scored ? "Scored" : "Missed/Saved"} — ${team}`,
          subline: kicker ? `Kicker: ${kicker}` : "Penalty shootout kick",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "PERIOD") {
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Period",
          badge: String(p.period ?? "FT"),
          badgeTone: "ochre",
          headline: `Period switched to ${String(p.period ?? "")}`,
          subline: `${ctx.teamAShort} vs ${ctx.teamBShort}`,
          voided,
          rawEvent: ev,
        };
      }
    }

    if (
      ctx.sportId === "volleyball" ||
      ctx.sportId === "throwball" ||
      ctx.sportId === "badminton" ||
      ctx.sportId === "table_tennis"
    ) {
      const team = teamForSide(p.side);
      if (ev.eventType === "POINT") {
        const tag = typeof p.tag === "string" ? p.tag : null;
        const player = playerLabel(p.playerId);
        const tagLabel =
          tag === "KILL"
            ? "Kill"
            : tag === "ACE"
            ? "Ace"
            : tag === "BLOCK"
            ? "Block"
            : tag === "OPP_ERROR"
            ? "Opp Error"
            : tag === "SERVICE_FAULT"
            ? "Service Fault"
            : tag === "EDGE"
            ? "Edge"
            : tag === "DOUBLE_BOUNCE"
            ? "Double Bounce"
            : null;
        const subParts = [tagLabel, player].filter(Boolean);
        return {
          seq: ev.seq,
          contextLabel: `${ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set"} ${setNumber}`,
          badge: tagLabel ? tagLabel.slice(0, 4).toUpperCase() : "+1",
          badgeTone: p.side === "B" ? "ochre" : "emerald",
          headline: `Rally Point — ${team}`,
          subline: subParts.length > 0 ? subParts.join(" · ") : `${team} wins the rally`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "END_SET" || ev.eventType === "END_GAME") {
        const finishedSet = setNumber;
        if (!voided) setNumber += 1;
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${finishedSet}`,
          badge: unit.toUpperCase(),
          badgeTone: "emerald",
          headline: `${unit} ${finishedSet} Confirmed (${String(p.scoreA ?? 0)}–${String(p.scoreB ?? 0)})`,
          subline: `Winner: ${teamForSide(p.winner)}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_FORMAT") {
        return {
          seq: ev.seq,
          contextLabel: "Setup",
          badge: String(p.discipline ?? "FMT").slice(0, 4),
          badgeTone: "neutral",
          headline: `Format: ${String(p.discipline ?? "")} · Bo${String(p.bestOfGames ?? 3)}`,
          subline: p.targetPoints ? `Target ${String(p.targetPoints)} pts` : "Match format updated",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_TOSS") {
        return {
          seq: ev.seq,
          contextLabel: "Toss",
          badge: "TOSS",
          badgeTone: "neutral",
          headline: `First Serve: ${teamForSide(p.servesFirst)}`,
          subline: "Pre-match toss",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_COURT_POSITIONS" || ev.eventType === "SET_DOUBLES_PAIR") {
        return {
          seq: ev.seq,
          contextLabel: "Setup",
          badge: "PAIR",
          badgeTone: "neutral",
          headline: `Doubles Court Alignment — ${team}`,
          subline: "Service/receiver positions updated",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SHUTTLE_CHANGE") {
        return {
          seq: ev.seq,
          contextLabel: `Game ${setNumber}`,
          badge: "SHU",
          badgeTone: "neutral",
          headline: "Shuttlecock Changed",
          subline: "New shuttle in play",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "LET_REPLAY") {
        return {
          seq: ev.seq,
          contextLabel: `Game ${setNumber}`,
          badge: "LET",
          badgeTone: "neutral",
          headline: "Let / Rally Replayed",
          subline: "No point awarded",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "CARD") {
        const card = String(p.card ?? "YELLOW");
        return {
          seq: ev.seq,
          contextLabel: `Game ${setNumber}`,
          badge: card === "BLACK" ? "BLK" : card === "RED" ? "RC" : card.slice(0, 3),
          badgeTone: card === "YELLOW" ? "ochre" : "crimson",
          headline: `${card.replace(/_/g, " ")} Card — ${team}`,
          subline: "Official conduct sanction",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "MATCH_END") {
        return {
          seq: ev.seq,
          contextLabel: "Final",
          badge: "END",
          badgeTone: "crimson",
          headline: `Match Ended (${String(p.reason ?? "RETIRED")})`,
          subline: `Winner: ${teamForSide(p.winnerSide)}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "EXPEDITE_TOGGLE") {
        return {
          seq: ev.seq,
          contextLabel: `Game ${setNumber}`,
          badge: "EXP",
          badgeTone: "ochre",
          headline: `Expedite System ${p.active ? "Activated" : "Disabled"}`,
          subline: "1-serve alternation · 13-shot rule",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "TIMEOUT") {
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${setNumber}`,
          badge: "T/O",
          badgeTone: "neutral",
          headline: `Timeout called by ${team}`,
          subline: "30s tactical break",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_SERVER") {
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${setNumber}`,
          badge: "SRV",
          badgeTone: "neutral",
          headline: `Serve assigned to ${team}`,
          subline: "Manual serve toggle",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SWAP_SIDES") {
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${setNumber}`,
          badge: "SWAP",
          badgeTone: "neutral",
          headline: "Court Sides Swapped",
          subline: `${ctx.teamAShort} ⇄ ${ctx.teamBShort}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_LINEUP") {
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${setNumber}`,
          badge: "XI6",
          badgeTone: "neutral",
          headline: `Starting 6 Set — ${team}`,
          subline: p.liberoId ? `Libero: ${playerLabel(p.liberoId) ?? ""}` : "6-position rotation",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SUBSTITUTION") {
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        const outP = playerLabel(p.outPlayerId) ?? "Player";
        const inP = playerLabel(p.inPlayerId) ?? "Sub";
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${setNumber}`,
          badge: "SUB",
          badgeTone: "ochre",
          headline: `Substitution — ${team}`,
          subline: `${outP} → ${inP}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "LIBERO_SWAP") {
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        const outP = playerLabel(p.outPlayerId) ?? "Player";
        const inP = playerLabel(p.inPlayerId) ?? "Libero";
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${setNumber}`,
          badge: "LIB",
          badgeTone: "emerald",
          headline: `Libero Swap — ${team}`,
          subline: `${outP} ⇄ ${inP}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SANCTION") {
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        const card = String(p.card ?? "YELLOW");
        const target = playerLabel(p.playerId);
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${setNumber}`,
          badge: card === "YELLOW" ? "YC" : card === "RED" ? "RC" : card.slice(0, 3),
          badgeTone: card === "YELLOW" ? "ochre" : "crimson",
          headline: `${card} Sanction — ${team}`,
          subline:
            card === "RED"
              ? `${target ? `${target} · ` : ""}+1 pt & serve to opponent`
              : target ?? "Team bench sanction",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "REPLAY_LET") {
        const unit = ctx.sportId === "badminton" || ctx.sportId === "table_tennis" ? "Game" : "Set";
        return {
          seq: ev.seq,
          contextLabel: `${unit} ${setNumber}`,
          badge: "LET",
          badgeTone: "neutral",
          headline: "Rally Replay / Let",
          subline: typeof p.reason === "string" && p.reason ? p.reason : "No point awarded",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "PHASE") {
        return {
          seq: ev.seq,
          contextLabel: "Phase",
          badge: p.phase === "PENALTIES" ? "PEN" : "SET",
          badgeTone: "ochre",
          headline: `Phase: ${String(p.phase ?? "SET_PLAY")}`,
          subline: `${ctx.teamAShort} vs ${ctx.teamBShort}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "PENALTY_SHOOTOUT") {
        const scored = Boolean(p.scored);
        const kicker = playerLabel(p.playerId);
        return {
          seq: ev.seq,
          contextLabel: "Penalties",
          badge: scored ? "✓" : "✕",
          badgeTone: scored ? "emerald" : "crimson",
          headline: `Shootout ${scored ? "Scored" : "Missed"} — ${team}`,
          subline: kicker ?? "Penalty shootout",
          voided,
          rawEvent: ev,
        };
      }
    }

    if (ctx.sportId === "kabaddi") {
      const team = teamForSide(p.side);
      if (ev.eventType === "RAID_COMPLETED") {
        const rSide = p.raidingSide === "B" ? "B" : "A";
        const rTeam = teamForSide(rSide);
        const dTeam = teamForSide(rSide === "A" ? "B" : "A");
        const raider = playerLabel(p.raiderId);
        const tackler = playerLabel(p.tacklerId);
        const touch = Number(p.touchPoints ?? 0);
        const bonus = p.bonusPoint ? 1 : 0;
        const allOut = Boolean(p.allOut);
        const raiderOut = Boolean(p.raiderOut);
        const superTackle = Boolean(p.superTackle);
        const defPts = Number(p.defendingPoints ?? 0);
        const techPts = Number(p.technicalPoints ?? 0);
        const raidTotal = touch + bonus + (allOut ? 2 : 0);

        if (p.outcome === "EMPTY" && !raiderOut && techPts === 0) {
          return {
            seq: ev.seq,
            contextLabel: clockCtx ?? "Raid",
            badge: "0",
            badgeTone: "neutral",
            headline: `Empty Raid — ${rTeam}`,
            subline: raider ? `Raider: ${raider}` : "No points scored",
            voided,
            rawEvent: ev,
          };
        }

        const badge = raiderOut && raidTotal === 0
          ? `+${defPts || (superTackle ? 2 : 1)}`
          : `+${Math.max(raidTotal, techPts)}`;
        const headline = raiderOut
          ? `${superTackle ? "Super Tackle" : "Raider Tackled"} — ${dTeam}${raidTotal > 0 ? ` (+${raidTotal} ${rTeam})` : ""}`
          : allOut
          ? `ALL-OUT (+2 Lona) — ${rTeam}`
          : touch + bonus >= 3
          ? `Super Raid (+${raidTotal}) — ${rTeam}`
          : `Raid Points (+${Math.max(raidTotal, techPts)}) — ${rTeam}`;

        const subParts = [
          raider ? `Raider: ${raider}` : null,
          tackler ? `Tackler: ${tackler}` : null,
          bonus ? "Bonus +1" : null,
          allOut ? "All-Out +2" : null,
          techPts > 0 ? `Tech +${techPts}` : null,
        ].filter(Boolean);

        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Raid",
          badge,
          badgeTone: raiderOut ? "crimson" : raidTotal >= 3 || allOut ? "emerald" : "ochre",
          headline,
          subline: subParts.join(" · ") || "Atomic raid completed",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "PHASE" || ev.eventType === "PERIOD") {
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Phase",
          badge: String(p.phase ?? p.period ?? "PH"),
          badgeTone: "ochre",
          headline: `Phase: ${String(p.phase ?? p.period ?? "")}`,
          subline: `${ctx.teamAShort} vs ${ctx.teamBShort}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_TOSS") {
        return {
          seq: ev.seq,
          contextLabel: "Toss",
          badge: "TOSS",
          badgeTone: "neutral",
          headline: `First Raid: ${teamForSide(p.firstRaidingSide)}`,
          subline: p.tossWinnerSide ? `Toss won by ${teamForSide(p.tossWinnerSide)}` : "Court & raid choice",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "CLOCK_NUDGE") {
        const sec = Math.round(Number(p.deltaMs ?? 0) / 1000);
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Clock",
          badge: sec >= 0 ? `+${sec}s` : `${sec}s`,
          badgeTone: "neutral",
          headline: `Clock Adjusted (${sec >= 0 ? `+${sec}s` : `${sec}s`})`,
          subline: "Manual match clock nudge",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "TIMEOUT") {
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "T/O",
          badge: "T/O",
          badgeTone: "neutral",
          headline: `Timeout — ${team}`,
          subline: "30s tactical break",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SUBSTITUTION") {
        const outP = playerLabel(p.outPlayerId) ?? "Player";
        const inP = playerLabel(p.inPlayerId) ?? "Sub";
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Sub",
          badge: "SUB",
          badgeTone: "ochre",
          headline: `Substitution — ${team}`,
          subline: `${outP} → ${inP}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "CARD" || ev.eventType === "SANCTION") {
        const card = String(p.card ?? "GREEN");
        const target = playerLabel(p.playerId);
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Card",
          badge: card === "RED" ? "RC" : card === "YELLOW" ? "YC" : "GC",
          badgeTone: card === "RED" ? "crimson" : card === "YELLOW" ? "ochre" : "emerald",
          headline: `${card} Card — ${team}`,
          subline:
            card === "GREEN"
              ? target ?? "Official warning"
              : `${target ? `${target} · ` : ""}+1 tech pt to opponent`,
          voided,
          rawEvent: ev,
        };
      }
      const pts = Number(p.points ?? 1) + Number(p.bonus ?? 0);
      if (ev.eventType === "RAID") {
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Raid",
          badge: `+${pts}`,
          badgeTone: pts >= 3 ? "emerald" : "ochre",
          headline: `${pts >= 3 ? "Super Raid" : "Successful Raid"} — ${team}`,
          subline: `${pts} point${pts > 1 ? "s" : ""} awarded`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "TACKLE") {
        const superT = Boolean(p.superTackle);
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Tackle",
          badge: superT ? "+2" : "+1",
          badgeTone: "crimson",
          headline: `${superT ? "Super Tackle" : "Tackle"} — ${team}`,
          subline: `${team} defense holds`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "ALL_OUT") {
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "All Out",
          badge: "+2",
          badgeTone: "emerald",
          headline: `All-Out Bonus — ${team}`,
          subline: "Opposing side cleared (+2 pts)",
          voided,
          rawEvent: ev,
        };
      }
    }

    if (ctx.sportId === "kho_kho") {
      const team = teamForSide(p.side);
      if (ev.eventType === "DISMISSAL") {
        const defender = playerLabel(p.defenderId);
        const chaser = playerLabel(p.chaserId);
        const clockLbl = typeof p.turnClockLabel === "string" ? p.turnClockLabel : clockCtx ?? "Chase";
        return {
          seq: ev.seq,
          contextLabel: clockLbl,
          badge: "+1",
          badgeTone: "emerald",
          headline: `Defender Out (${String(p.method ?? "TOUCH").replace(/_/g, " ")}) — ${team}`,
          subline: [
            defender ? `Out: ${defender}` : null,
            chaser ? `Chaser: ${chaser}` : null,
          ]
            .filter(Boolean)
            .join(" · ") || `${team} scores dismissal`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "TURN_SWITCH") {
        return {
          seq: ev.seq,
          contextLabel: `T${String(p.turn ?? "") || "Switch"}`,
          badge: "TURN",
          badgeTone: "ochre",
          headline: `Turn ${String(p.turn ?? "Switched")}`,
          subline: `Chasing: ${teamForSide(p.chasingSide)}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "TURN_END") {
        return {
          seq: ev.seq,
          contextLabel: "00:00",
          badge: "HOOT",
          badgeTone: "crimson",
          headline: "Turn Ended — Hooter Locked",
          subline: "Rest countdown started",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_TOSS") {
        return {
          seq: ev.seq,
          contextLabel: "Toss",
          badge: "TOSS",
          badgeTone: "neutral",
          headline: `First Chase: ${teamForSide(p.firstChasingSide)}`,
          subline: p.tossWinnerSide ? `Toss won by ${teamForSide(p.tossWinnerSide)}` : "Role assignment",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_FORMAT") {
        return {
          seq: ev.seq,
          contextLabel: "Setup",
          badge: `${String(p.turnMinutes ?? 9)}M`,
          badgeTone: "neutral",
          headline: `Turn Format: ${String(p.turnMinutes ?? 9)}:00`,
          subline: p.maxSubs ? `Max subs: ${String(p.maxSubs)}` : "Match format updated",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "CLOCK_NUDGE") {
        const sec = Math.round(Number(p.deltaMs ?? 0) / 1000);
        return {
          seq: ev.seq,
          contextLabel: "Clock",
          badge: sec >= 0 ? `+${sec}s` : `${sec}s`,
          badgeTone: "neutral",
          headline: `Turn Clock Adjusted (${sec >= 0 ? `+${sec}s` : `${sec}s`})`,
          subline: "Manual timer nudge",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "FOUL") {
        const chaser = playerLabel(p.chaserId);
        const rawFoul = String(p.foulType ?? "FOUL");
        const foulLabel =
          rawFoul === "EARLY_GET_UP"
            ? "Early Get-Up"
            : rawFoul
                .toLowerCase()
                .replace(/_/g, " ")
                .replace(/\b\w/g, (c) => c.toUpperCase());
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Foul",
          badge: "FOUL",
          badgeTone: "ochre",
          headline: `Chaser Foul (${foulLabel}) — ${team}`,
          subline: chaser ? `Player: ${chaser}` : "No points awarded",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SANCTION") {
        const card = String(p.card ?? "YELLOW");
        const target = playerLabel(p.playerId);
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Card",
          badge: card === "RED" ? "RC" : "YC",
          badgeTone: card === "RED" ? "crimson" : "ochre",
          headline: `${card} Card — ${team}`,
          subline: target ?? "Official sanction",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SUBSTITUTION") {
        const outP = playerLabel(p.outPlayerId) ?? "Player";
        const inP = playerLabel(p.inPlayerId) ?? "Sub";
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Sub",
          badge: "SUB",
          badgeTone: "ochre",
          headline: `Substitution — ${team}`,
          subline: `${outP} → ${inP}`,
          voided,
          rawEvent: ev,
        };
      }
    }

    if (ctx.sportId === "carrom") {
      const team = teamForSide(p.side);
      if (ev.eventType === "SET_TOSS") {
        const wTeam = teamForSide(p.whiteSide);
        return {
          seq: ev.seq,
          contextLabel: "Toss",
          badge: "W/B",
          badgeTone: "neutral",
          headline: `${wTeam} takes White (Break)`,
          subline: "White/Black coin assignment",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "SET_PLAYERS") {
        return {
          seq: ev.seq,
          contextLabel: "Lineup",
          badge: "PLY",
          badgeTone: "neutral",
          headline: "Active Carrom Players Updated",
          subline: "1v1 / 2v2 board lineup",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "BOARD_RESULT") {
        const priorBoards = ordered.filter(
          (e) => !e.voided && e.eventType === "BOARD_RESULT" && e.seq < ev.seq
        );
        const boardNo = priorBoards.length + 1;
        let priorWinnerPts = 0;
        const winSide = p.side === "B" ? "B" : "A";
        for (const pb of priorBoards) {
          const pp = pb.payloadJson ?? {};
          if ((pp.side === "B" ? "B" : "A") === winSide) {
            const c = Math.max(0, Math.min(9, Number(pp.points ?? 1)));
            const q = Boolean(pp.queenCovered) && priorWinnerPts < 22 ? 3 : 0;
            priorWinnerPts += c + q;
          }
        }
        const coins = Math.max(0, Math.min(9, Number(p.points ?? 1)));
        const queen = Boolean(p.queenCovered);
        const queenAt22 = queen && priorWinnerPts >= 22;
        const effectiveQueen = queen && !queenAt22 ? 3 : 0;
        const total = coins + effectiveQueen;
        const queenDesc = queenAt22
          ? ", Queen 0 at 22+"
          : effectiveQueen > 0
          ? " + Queen"
          : "";
        return {
          seq: ev.seq,
          contextLabel: `Board ${boardNo}`,
          badge: `+${total}`,
          badgeTone: effectiveQueen > 0 ? "ochre" : "emerald",
          headline: `Board ${boardNo} • ${team} won (+${total} pts: ${coins} ${coins === 1 ? "coin" : "coins"}${queenDesc})`,
          subline: `${total} points scored`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "FOUL") {
        const deducted = Boolean(p.deductPoint);
        return {
          seq: ev.seq,
          contextLabel: "Foul",
          badge: deducted ? "-1" : "DUE",
          badgeTone: "crimson",
          headline: `Due / Foul Coin — ${team}`,
          subline: deducted ? "1 point deducted" : "Penalty coin returned to board",
          voided,
          rawEvent: ev,
        };
      }
    }

    if (ctx.sportId === "chess") {
      const bNo = Number(p.board_no ?? p.boardNo ?? 1);
      if (ev.eventType === "MOVE_PLAYED") {
        return {
          seq: ev.seq,
          contextLabel: `B${bNo}`,
          badge: String(p.san ?? "MV"),
          badgeTone: "neutral",
          headline: `Board ${bNo} — ${String(p.san ?? "")}`,
          subline: `Ply ${String(p.ply ?? "")} (${String(p.from ?? "")}→${String(p.to ?? "")})`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "MOVE_UNDONE") {
        return {
          seq: ev.seq,
          contextLabel: `B${bNo}`,
          badge: "UNDO",
          badgeTone: "ochre",
          headline: `Board ${bNo} — Move Undone`,
          subline: `Reverted to ply ${String(p.reverted_to_ply ?? 0)}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "POSITION_SYNCED") {
        return {
          seq: ev.seq,
          contextLabel: `B${bNo}`,
          badge: "SYNC",
          badgeTone: "neutral",
          headline: `Board ${bNo} — Position Synced`,
          subline: typeof p.note === "string" && p.note ? p.note : "FEN position updated",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "ILLEGAL_MOVE_LOGGED") {
        const who = p.player_color === "b" ? "Black" : "White";
        return {
          seq: ev.seq,
          contextLabel: `B${bNo}`,
          badge: `ILL ${String(p.count ?? 1)}/2`,
          badgeTone: Number(p.count ?? 1) >= 2 ? "crimson" : "ochre",
          headline: `Board ${bNo} — Illegal Move (${who})`,
          subline: Number(p.bonus_seconds ?? 0) > 0 ? `+${String(p.bonus_seconds)}s bonus to opponent` : "Infraction logged",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "MODE_SWITCHED") {
        return {
          seq: ev.seq,
          contextLabel: `B${bNo}`,
          badge: p.mode === "RESULT_ONLY" ? "RES" : "LIVE",
          badgeTone: "neutral",
          headline: `Board ${bNo} Mode: ${p.mode === "RESULT_ONLY" ? "Result-Only" : "Live Board"}`,
          subline: `${ctx.teamAShort} vs ${ctx.teamBShort}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "BOARD_FINISHED") {
        return {
          seq: ev.seq,
          contextLabel: `B${bNo}`,
          badge: String(p.result ?? "END"),
          badgeTone: "emerald",
          headline: `Board ${bNo} Finished: ${String(p.result ?? "")}`,
          subline: String(p.reason ?? "Completed"),
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "BOARD_INITIALIZED" || ev.eventType === "ARMAGEDDON_SPAWNED") {
        return {
          seq: ev.seq,
          contextLabel: `B${bNo}`,
          badge: ev.eventType === "ARMAGEDDON_SPAWNED" ? "ARM" : "INIT",
          badgeTone: "ochre",
          headline: ev.eventType === "ARMAGEDDON_SPAWNED" ? `Board ${bNo} — Armageddon Tiebreak` : `Board ${bNo} Initialized`,
          subline: String(p.time_control ?? "Rapid 15+10"),
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "CLOCK_BONUS" || ev.eventType === "TIME_CONTROL_SET") {
        return {
          seq: ev.seq,
          contextLabel: `B${bNo}`,
          badge: "CLK",
          badgeTone: "neutral",
          headline:
            ev.eventType === "CLOCK_BONUS"
              ? `Board ${bNo} — +${Math.round(Number(p.bonus_seconds ?? 120) / 60)}m Arbiter Bonus`
              : `Board ${bNo} — Time Control: ${String(p.time_control ?? "")}`,
          subline: p.player_color ? `Awarded to ${p.player_color === "b" ? "Black" : "White"}` : "Arbiter control",
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "MOVE") {
        return {
          seq: ev.seq,
          contextLabel: clockCtx ?? "Move",
          badge: "MOVE",
          badgeTone: "neutral",
          headline: `Move played: ${String(p.san ?? "")}`,
          subline: `${ctx.teamAShort} vs ${ctx.teamBShort}`,
          voided,
          rawEvent: ev,
        };
      }
      if (ev.eventType === "RESULT") {
        return {
          seq: ev.seq,
          contextLabel: "Final",
          badge: String(p.result ?? "END"),
          badgeTone: "emerald",
          headline: `Game Concluded: ${String(p.result ?? "")}`,
          subline: String(p.termination ?? "COMPLETED"),
          voided,
          rawEvent: ev,
        };
      }
    }

    return {
      seq: ev.seq,
      contextLabel: clockCtx ?? "Event",
      badge: ev.eventType.slice(0, 6),
      badgeTone: "neutral",
      headline: `${ev.eventType.replace(/_/g, " ")}`,
      subline: p.side ? `Side: ${teamForSide(p.side)}` : `${ctx.teamAShort} vs ${ctx.teamBShort}`,
      voided,
      rawEvent: ev,
    };
  });

  return items.reverse();
}
