/**
 * Validates that the conditional top urgent alert banner strictly contains <= 5 words.
 */
export function validateUrgentBannerWords(text: string): { valid: boolean; wordCount: number } {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  return {
    valid: words.length > 0 && words.length <= 5,
    wordCount: words.length,
  };
}

export interface PurseGuardrailInput {
  remainingPurse: number;
  currentSquadCount: number;
  currentClubCount: number;
  currentNonClubCount: number;
  minSquad: number;
  maxSquad: number;
  minClubQuota: number;
  minNonClubQuota: number;
  clubBasePrice: number;
  nonClubBasePrice: number;
  candidateClass: "CLUB" | "NON_CLUB";
}

/**
 * Computes Max Allowed Bid for a franchise in a single sport without double-counting
 * overlapping mandatory squad & class quotas.
 */
export function computeMaxAllowedBid(input: PurseGuardrailInput): {
  eligible: boolean;
  reason: string | null;
  maxAllowedBid: number;
  requiredReserve: number;
} {
  if (input.currentSquadCount >= input.maxSquad) {
    return {
      eligible: false,
      reason: "Max squad size reached",
      maxAllowedBid: 0,
      requiredReserve: 0,
    };
  }

  // Remaining squad count AFTER acquiring this candidate player
  const afterSquad = input.currentSquadCount + 1;
  const afterClub = input.currentClubCount + (input.candidateClass === "CLUB" ? 1 : 0);
  const afterNonClub = input.currentNonClubCount + (input.candidateClass === "NON_CLUB" ? 1 : 0);

  const slotsStillNeeded = Math.max(0, input.minSquad - afterSquad);
  const clubDeficit = Math.max(0, input.minClubQuota - afterClub);
  const nonClubDeficit = Math.max(0, input.minNonClubQuota - afterNonClub);

  // Check if remaining open slots up to maxSquad can even satisfy class deficits
  const maxRemainingSlots = input.maxSquad - afterSquad;
  if (clubDeficit + nonClubDeficit > maxRemainingSlots) {
    return {
      eligible: false,
      reason: "Would violate mandatory CLUB / NON_CLUB quota",
      maxAllowedBid: 0,
      requiredReserve: 0,
    };
  }

  // Reserve minimum base price for mandatory club deficit + non-club deficit,
  // plus cheapest base price for any extra required general slots beyond those deficits.
  const generalExtraSlots = Math.max(0, slotsStillNeeded - (clubDeficit + nonClubDeficit));
  const minAnyBase = Math.min(input.clubBasePrice, input.nonClubBasePrice);

  const requiredReserve =
    clubDeficit * input.clubBasePrice +
    nonClubDeficit * input.nonClubBasePrice +
    generalExtraSlots * minAnyBase;

  const maxAllowedBid = Math.max(0, input.remainingPurse - requiredReserve);

  return {
    eligible: maxAllowedBid > 0,
    reason: maxAllowedBid <= 0 ? "Insufficient purse after mandatory reserves" : null,
    maxAllowedBid,
    requiredReserve,
  };
}

export const MAX_MATCH_EVENT_PAYLOAD_BYTES = 8192;

export const COMMON_MATCH_EVENT_TYPES = [
  "MATCH_START",
  "PERIOD_END",
  "TIMEOUT",
  "UNDO",
  "CUSTOM_NOTE",
  "CLOCK_START",
  "CLOCK_PAUSE",
  "CLOCK_RESET",
  "CLOCK_NUDGE",
] as const;

export const SPORT_EVENT_TYPE_WHITELIST: Record<string, readonly string[]> = {
  cricket: [
    "BALL",
    "SET_PLAYERS",
    "SWAP_STRIKE",
    "INNINGS_SWITCH",
    "SUPER_OVER_START",
    "SUPER_OVER_SWITCH",
    "TARGET_REVISION",
    "REVISED_TARGET",
  ],
  football: ["PERIOD", "ADDED_TIME", "GOAL", "CARD", "SUB", "PENALTY_SHOOTOUT"],
  volleyball: [
    "SET_CONFIG",
    "POINT",
    "END_SET",
    "TIMEOUT",
    "SET_SERVER",
    "SWAP_SIDES",
    "DISMISS_DECIDER_SWITCH",
    "SET_LINEUP",
    "SUBSTITUTION",
    "SANCTION",
    "LIBERO_SWAP",
    "PHASE",
    "PENALTY_SHOOTOUT",
    "REPLAY_LET",
  ],
  badminton: [
    "SET_FORMAT",
    "SET_TOSS",
    "SET_COURT_POSITIONS",
    "SET_SERVER",
    "SWAP_SIDES",
    "POINT",
    "END_GAME",
    "SHUTTLE_CHANGE",
    "LET_REPLAY",
    "CARD",
    "SANCTION",
    "MATCH_END",
  ],
  table_tennis: [
    "SET_FORMAT",
    "SET_TOSS",
    "SET_DOUBLES_PAIR",
    "SWAP_SIDES",
    "POINT",
    "END_GAME",
    "TIMEOUT",
    "EXPEDITE_TOGGLE",
    "EXPEDITE_SHOT",
    "LET_REPLAY",
    "CARD",
    "SANCTION",
  ],
  throwball: ["POINT", "TIMEOUT", "SET_SERVER", "REPLAY_LET"],
  kabaddi: [
    "RAID_TIMER_START",
    "RAID_TIMER_RESET",
    "SET_TOSS",
    "PERIOD",
    "PHASE",
    "SWAP_SIDES",
    "RAID_COMPLETED",
    "TIMEOUT",
    "SUBSTITUTION",
    "CARD",
    "SANCTION",
    "RAID",
    "EMPTY_RAID",
    "TACKLE",
    "ALL_OUT",
  ],
  kho_kho: [
    "SET_FORMAT",
    "SET_TOSS",
    "TURN_END",
    "TURN_SWITCH",
    "SET_DEFENDER_BATCHES",
    "SET_CHASER_LINEUP",
    "SET_ACTIVE_ATTACKER",
    "DISMISSAL",
    "FOUL",
    "SANCTION",
    "SUBSTITUTION",
  ],
  carrom: ["SET_TOSS", "SET_PLAYERS", "BOARD_RESULT", "FOUL"],
  chess: [
    "BOARD_INITIALIZED",
    "ARMAGEDDON_SPAWNED",
    "MOVE_PLAYED",
    "MOVE",
    "MOVE_UNDONE",
    "POSITION_SYNCED",
    "ILLEGAL_MOVE_LOGGED",
    "CLOCK_BONUS",
    "TIME_CONTROL_SET",
    "MODE_SWITCHED",
    "BOARD_FINISHED",
    "RESULT",
  ],
};

export function isAllowedMatchEventType(sportSlug: string, eventType: string): boolean {
  if ((COMMON_MATCH_EVENT_TYPES as readonly string[]).includes(eventType)) {
    return true;
  }
  const allowed = SPORT_EVENT_TYPE_WHITELIST[sportSlug];
  return Boolean(allowed && allowed.includes(eventType));
}

export function isMatchEventPayloadWithinLimit(
  payloadJson: Record<string, unknown>,
  maxBytes = MAX_MATCH_EVENT_PAYLOAD_BYTES
): boolean {
  try {
    const serialized = JSON.stringify(payloadJson);
    const bytes = new TextEncoder().encode(serialized).length;
    return bytes <= maxBytes;
  } catch {
    return false;
  }
}
