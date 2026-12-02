import type {
  DerivedMatchState,
  MatchEventRecord,
  MatchReducerConfig,
  SportId,
} from "../types.ts";
import { reduceCricket } from "./cricket.ts";
import { reduceSetSport } from "./courtAndIndoor.ts";
import { reduceVolleyball } from "./volleyball.ts";
import { reduceBadminton } from "./badminton.ts";
import { reduceTableTennis } from "./tableTennis.ts";
import {
  reduceCarrom,
  reduceFootball,
} from "./fieldAndBoard.ts";
import { reduceChess } from "./chess.ts";
import { reduceKabaddi } from "./kabaddi.ts";
import { reduceKhoKho } from "./khoKho.ts";

export function reduceMatchEvents(
  sportId: SportId,
  events: MatchEventRecord[],
  config: MatchReducerConfig = {}
): DerivedMatchState {
  switch (sportId) {
    case "cricket":
      return reduceCricket(events, config);
    case "volleyball":
      return reduceVolleyball(events, config);
    case "badminton":
      return reduceBadminton(events, config);
    case "table_tennis":
      return reduceTableTennis(events, config);
    case "throwball":
      return reduceSetSport(sportId, events, config);
    case "football":
      return reduceFootball(events, config);
    case "kabaddi":
      return reduceKabaddi(events, config);
    case "kho_kho":
      return reduceKhoKho(events, config);
    case "carrom":
      return reduceCarrom(events, config);
    case "chess":
      return reduceChess(events, config);
  }
}
