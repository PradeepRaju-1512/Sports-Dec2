export const FIXED_COLLEGE = "IIITT" as const;
export const FIXED_COLLEGE_FULL = "Indian Institute of Information Technology Tiruchirappalli" as const;

export type ProgramType = "BTECH" | "MTECH";
export type StudentBatch = "1ST" | "2ND" | "3RD" | "4TH" | "MTECH" | "ALUMNI";
export type GenderTrack = "BOYS" | "GIRLS";
export type SplitMode = "COMBINED" | "SEPARATE_BOYS_GIRLS";

export function maxSemesterForProgram(programType: string): number {
  return programType === "MTECH" ? 4 : 8;
}

export function deriveBatchFromSemester(
  programType: ProgramType | string,
  semester: number
): StudentBatch {
  if (programType === "MTECH") return "MTECH";
  if (semester <= 2) return "1ST";
  if (semester <= 4) return "2ND";
  if (semester <= 6) return "3RD";
  return "4TH";
}

export function defaultSemesterForBatch(batch: StudentBatch | string): number {
  switch (batch) {
    case "1ST":
      return 1;
    case "2ND":
      return 3;
    case "3RD":
      return 5;
    case "4TH":
      return 7;
    case "MTECH":
      return 1;
    default:
      return 1;
  }
}

export interface RolloverStudentInput {
  accountType: string;
  programType: string;
  currentSemester: number;
  lastIncrementedTerm: string | null;
  isGraduated: boolean;
}

export type RolloverOutcome =
  | { action: "SKIP"; reason: "NON_STUDENT" | "ALREADY_ROLLED" | "ALREADY_GRADUATED" }
  | {
      action: "GRADUATE";
      nextSemester: number;
      nextBatch: StudentBatch;
      isGraduated: true;
      lastIncrementedTerm: string;
    }
  | {
      action: "ADVANCE";
      nextSemester: number;
      nextBatch: StudentBatch;
      isGraduated: false;
      lastIncrementedTerm: string;
    };

export function computeSemesterRollover(
  student: RolloverStudentInput,
  term: string
): RolloverOutcome {
  if (student.accountType !== "STUDENT") {
    return { action: "SKIP", reason: "NON_STUDENT" };
  }
  if (student.lastIncrementedTerm === term) {
    return { action: "SKIP", reason: "ALREADY_ROLLED" };
  }
  if (student.isGraduated) {
    return { action: "SKIP", reason: "ALREADY_GRADUATED" };
  }

  const prog: ProgramType = student.programType === "MTECH" ? "MTECH" : "BTECH";
  const current = Math.max(1, student.currentSemester || 1);

  if (prog === "MTECH") {
    if (current <= 2) {
      return {
        action: "ADVANCE",
        nextSemester: 3,
        nextBatch: "MTECH",
        isGraduated: false,
        lastIncrementedTerm: term,
      };
    }
    return {
      action: "GRADUATE",
      nextSemester: 4,
      nextBatch: "ALUMNI",
      isGraduated: true,
      lastIncrementedTerm: term,
    };
  }

  // B.Tech annual progression: 1ST (sem 1-2) -> 2ND (3) -> 3RD (5) -> 4TH (7) -> ALUMNI (8)
  if (current <= 2) {
    return {
      action: "ADVANCE",
      nextSemester: 3,
      nextBatch: "2ND",
      isGraduated: false,
      lastIncrementedTerm: term,
    };
  }
  if (current <= 4) {
    return {
      action: "ADVANCE",
      nextSemester: 5,
      nextBatch: "3RD",
      isGraduated: false,
      lastIncrementedTerm: term,
    };
  }
  if (current <= 6) {
    return {
      action: "ADVANCE",
      nextSemester: 7,
      nextBatch: "4TH",
      isGraduated: false,
      lastIncrementedTerm: term,
    };
  }
  return {
    action: "GRADUATE",
    nextSemester: 8,
    nextBatch: "ALUMNI",
    isGraduated: true,
    lastIncrementedTerm: term,
  };
}
