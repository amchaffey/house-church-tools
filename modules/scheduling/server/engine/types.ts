/** Pure data the engine works on. Built from the database by `loader.ts`; tests build it by hand. */

export interface Assignee {
  id: string;
  name: string;
  kind: 'person' | 'household';
  /** The people this assignee stands for (a person: themselves; a household: its adults). */
  personIds: string[];
  gender: string | null;
  householdId: string | null;
}

export interface PMeeting {
  id: string;
  startsAt: Date;
}

export interface Problem {
  scheduleKey: string;
  scheduleNames: Map<string, string>;
  slots: number;
  /** Meetings in range that need this schedule, in date order. */
  meetings: PMeeting[];
  assignees: Assignee[];
  /** `${meetingId}|${assigneeId}` pairs that are not available. */
  unavailable: Set<string>;
  /** Assignments the solver may not move (published or locked), by meeting. */
  fixed: Map<string, string[]>;
  /** Other schedules' current plan: scheduleKey -> meetingId -> person ids. */
  others: Map<string, Map<string, Set<string>>>;
  /** meetingId -> assignee ids that are an adult in a household with a child in care that night. */
  parents: Map<string, Set<string>>;
  /** meetingId -> number of children in care that night (0 or missing: the parent rule does not apply). */
  inCare: Map<string, number>;
  /** Nights served in the fair-load window outside the planned range. */
  history: Map<string, number>;
  /** Dates served outside the range, for spread-out. */
  priorDates: Map<string, Date[]>;
}

export interface Plan {
  /** meetingId -> assignee ids (all slots: fixed and open). */
  slots: Map<string, string[]>;
}

export interface Violation {
  plugin: string;
  /** Plain label, e.g. "No parent of a child in care". */
  rule: string;
  hard: boolean;
  meetingId: string;
  assigneeIds: string[];
  message: string;
}

export const key = (meetingId: string, assigneeId: string) => `${meetingId}|${assigneeId}`;
export const DAY = 86_400_000;
