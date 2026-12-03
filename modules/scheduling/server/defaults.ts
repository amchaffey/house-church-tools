import type { ConstraintSpec } from '../shared/constraints.ts';

export interface TypeDefault {
  key: string;
  name: string;
  assigneeKind: 'person' | 'household';
  slots: number;
  constraints: ConstraintSpec[];
  skipKinds: string[];
  setsLocation: boolean;
  hasTopic: boolean;
  hue: string;
  fragmentKey: string;
  fragmentLabel: string;
  fragmentOrder: number;
}

/** The four seeded schedule types. All are plain configuration. */
export const DEFAULT_TYPES: TypeDefault[] = [
  {
    key: 'hosting',
    name: 'Hosting',
    assigneeKind: 'household',
    slots: 1,
    constraints: [
      { plugin: 'available', params: {} },
      { plugin: 'fairLoad', params: { windowWeeks: 26, weight: 10 } },
      { plugin: 'spreadOut', params: { weeks: 4, weight: 3 } },
    ],
    skipKinds: ['offsite'],
    setsLocation: true,
    hasTopic: false,
    hue: 'brick',
    fragmentKey: 'host',
    fragmentLabel: 'HOST',
    fragmentOrder: 20,
  },
  {
    key: 'teaching',
    name: 'Teaching',
    assigneeKind: 'person',
    slots: 1,
    constraints: [
      { plugin: 'available', params: {} },
      { plugin: 'fairLoad', params: { windowWeeks: 26, weight: 10 } },
    ],
    skipKinds: ['prayer', 'game', 'service'],
    setsLocation: false,
    hasTopic: true,
    hue: 'olive',
    fragmentKey: 'topic',
    fragmentLabel: 'TOPIC',
    fragmentOrder: 10,
  },
  {
    key: 'worship',
    name: 'Worship',
    assigneeKind: 'person',
    slots: 1,
    constraints: [
      { plugin: 'available', params: {} },
      { plugin: 'fairLoad', params: { windowWeeks: 26, weight: 10 } },
      { plugin: 'spreadOut', params: { weeks: 2, weight: 3 } },
    ],
    skipKinds: ['game'],
    setsLocation: false,
    hasTopic: false,
    hue: 'cyan',
    fragmentKey: 'worship',
    fragmentLabel: 'WORSHIP',
    fragmentOrder: 30,
  },
  {
    key: 'childcare',
    name: 'Childcare',
    assigneeKind: 'person',
    slots: 2,
    constraints: [
      { plugin: 'available', params: {} },
      { plugin: 'parentPresent', params: {} },
      { plugin: 'pairing', params: { rule: 'sameGender', strength: 'hard', weight: 4 } },
      { plugin: 'pairing', params: { rule: 'differentHouseholds', strength: 'soft', weight: 4 } },
      { plugin: 'notAssignedIn', params: { schedules: ['teaching', 'worship'] } },
      { plugin: 'fairLoad', params: { windowWeeks: 26, weight: 10 } },
    ],
    skipKinds: ['service', 'game', 'no_childcare'],
    setsLocation: false,
    hasTopic: false,
    hue: 'rose',
    fragmentKey: 'childcare',
    fragmentLabel: 'CHILDCARE',
    fragmentOrder: 50,
  },
];
