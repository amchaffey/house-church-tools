import type { ConstraintSpec } from '../../shared/constraints.ts';
import { Model } from './model.ts';
import { plugins } from './plugins.ts';
import type { PMeeting, Plan, Problem, Violation } from './types.ts';

type Compiled = { plugin: (typeof plugins)[keyof typeof plugins]; params: never };

/** Validate specs against each plugin's Zod params. slotCount is always on. */
export function compileSpecs(specs: ConstraintSpec[]): Compiled[] {
  const list = specs.some((s) => s.plugin === 'slotCount') ? specs : [{ plugin: 'slotCount', params: {} }, ...specs];
  const out: Compiled[] = [];
  for (const s of list) {
    const p = plugins[s.plugin as keyof typeof plugins];
    if (!p) continue;
    out.push({ plugin: p, params: p.params.parse(s.params ?? {}) as never });
  }
  return out;
}

export interface Blocked {
  meetingId: string;
  rules: string[];
  message: string;
}
export interface SolveResult {
  /** meetingId -> newly chosen assignee ids (open slots only) */
  chosen: Map<string, string[]>;
  blocked: Blocked[];
  status: 'optimal' | 'partial' | 'infeasible';
}

let highsPromise: Promise<{ solve(p: string, o?: Record<string, unknown>): any }> | null = null;
async function highs() {
  highsPromise ??= import('highs').then((m) => (m.default as unknown as () => Promise<never>)());
  return highsPromise;
}

function build(problem: Problem, meetings: PMeeting[], specs: Compiled[]) {
  const model = new Model(problem, meetings);
  for (const c of specs) c.plugin.compile(model, c.params as never, problem);
  return model;
}

/** Fill the open slots of the problem's meetings. Meetings that cannot be filled stay open and are reported with the rule that blocks them. */
export interface HighsResult {
  Status: string;
  ObjectiveValue?: number | null;
  Columns?: Record<string, { Primal?: number | null }>;
}

/** 'ok' for Optimal, or a time-limit stop that still has a feasible solution; 'infeasible'; anything else is an error. */
export function checkStatus(res: HighsResult): 'ok' | 'infeasible' {
  if (res.Status === 'Optimal') return 'ok';
  if (res.Status === 'Infeasible') return 'infeasible';
  if (
    res.Status === 'Time limit reached' &&
    typeof res.ObjectiveValue === 'number' &&
    Object.values(res.Columns ?? {}).some((c) => typeof c.Primal === 'number')
  )
    return 'ok';
  throw new Error(`The solver stopped without a plan (${res.Status}). Nothing was changed.`);
}

export async function solve(problem: Problem, specs: ConstraintSpec[], opts: { timeLimit?: number } = {}): Promise<SolveResult> {
  const h = await highs();
  const compiled = compileSpecs(specs);
  let meetings = problem.meetings.filter((m) => problem.slots - (problem.fixed.get(m.id)?.length ?? 0) > 0);
  const blocked: Blocked[] = [];
  for (let round = 0; round <= problem.meetings.length; round++) {
    if (!meetings.length) return { chosen: new Map(), blocked, status: blocked.length ? 'infeasible' : 'optimal' };
    const model = build(problem, meetings, compiled);
    const res = h.solve(model.toLp(false).text, { time_limit: Math.min(opts.timeLimit ?? 5, 5) });
    if (checkStatus(res) === 'ok') {
      const chosen = new Map<string, string[]>();
      for (const m of meetings)
        for (const a of problem.assignees) {
          const v = model.x(m.id, a.id);
          if (v === undefined) continue;
          if ((res.Columns?.[model.vars[v]?.name ?? '']?.Primal ?? 0) > 0.5) chosen.set(m.id, [...(chosen.get(m.id) ?? []), a.id]);
        }
      return { chosen, blocked, status: blocked.length ? 'partial' : 'optimal' };
    }
    // Infeasible: relax every hard row with slack and see which ones need it.
    const { text, slacks } = model.toLp(true);
    const relaxed = h.solve(text, { time_limit: Math.min(opts.timeLimit ?? 5, 5) });
    checkStatus(relaxed);
    const hit = new Map<string, { rules: Set<string>; messages: Set<string> }>();
    for (const s of slacks) {
      if ((relaxed.Columns?.[s.name]?.Primal ?? 0) < 1e-6 || !s.row.meetingId) continue;
      const e = hit.get(s.row.meetingId) ?? { rules: new Set(), messages: new Set() };
      e.rules.add(s.row.rule);
      if (s.row.message) e.messages.add(s.row.message);
      hit.set(s.row.meetingId, e);
    }
    if (!hit.size) {
      for (const m of meetings) blocked.push({ meetingId: m.id, rules: ['Rules conflict'], message: 'The rules cannot all be met' });
      return { chosen: new Map(), blocked, status: 'infeasible' };
    }
    for (const [meetingId, e] of hit)
      blocked.push({ meetingId, rules: [...e.rules], message: [...e.messages].join('. ') || [...e.rules].join(', ') });
    meetings = meetings.filter((m) => !hit.has(m.id));
  }
  return { chosen: new Map(), blocked, status: 'infeasible' };
}

/** Evaluate every constraint on a plan: the labelled warnings behind manual edits. */
export function evaluate(problem: Problem, specs: ConstraintSpec[], plan: Plan): Violation[] {
  const out: Violation[] = [];
  for (const c of compileSpecs(specs)) out.push(...c.plugin.evaluate(plan, c.params as never, problem));
  return out;
}
