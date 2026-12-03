/**
 * Scoped permissions (one schedule type each). The scope keys Scheduling uses for its four built-in schedule types;
 * any other scope already granted shows up too. `null` = all schedules.
 */
export const KNOWN_SCOPES: { key: string; label: string }[] = [
  { key: 'hosting', label: 'Hosting' },
  { key: 'teaching', label: 'Teaching' },
  { key: 'worship', label: 'Worship' },
  { key: 'childcare', label: 'Childcare' },
];

export const scopeLabel = (key: string | null) => (key === null ? 'All schedules' : (KNOWN_SCOPES.find((s) => s.key === key)?.label ?? key));

/** Coordinator rows: a grant of `permission` (scoped to `scope` when set). Shown only when the permission exists. */
export const RESPONSIBILITIES: { key: string; label: string; permission: string; scope: string | null; hue: string; note?: string }[] = [
  { key: 'hosting', label: 'Hosting', permission: 'scheduling.schedule.manage', scope: 'hosting', hue: 'brick' },
  { key: 'teaching', label: 'Teaching', permission: 'scheduling.schedule.manage', scope: 'teaching', hue: 'olive' },
  { key: 'worship', label: 'Worship', permission: 'scheduling.schedule.manage', scope: 'worship', hue: 'cyan' },
  { key: 'childcare', label: 'Childcare', permission: 'scheduling.schedule.manage', scope: 'childcare', hue: 'rose' },
  { key: 'meals', label: 'Meals and communion items', permission: 'meals.manage', scope: null, hue: 'tomato' },
  { key: 'calendar', label: 'Calendar', permission: 'calendar.manage', scope: null, hue: 'blue' },
];
