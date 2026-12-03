import type { z } from 'zod';
import { constraintParams } from '../../shared/constraints.ts';
import type { Model } from './model.ts';
import { DAY, type Plan, type Problem, type Violation, key } from './types.ts';

/**
 * A constraint plugin: Zod params, `compile` adds labelled rows and objective terms to the model,
 * `evaluate` re-checks the same rule on any plan (so a manual edit shows which rule it breaks).
 */
export interface ConstraintPlugin<S extends z.ZodType = z.ZodType> {
  key: keyof typeof constraintParams;
  params: S;
  /** Plain label for the rule as a warning, e.g. "No parent of a child in care". */
  label(params: z.output<S>, problem: Problem): string;
  compile(model: Model, params: z.output<S>, problem: Problem): void;
  evaluate(plan: Plan, params: z.output<S>, problem: Problem): Violation[];
}

const plugin = <S extends z.ZodType>(p: ConstraintPlugin<S>) => p;
const name = (pr: Problem, id: string) => pr.assignees.find((a) => a.id === id)?.name ?? 'Someone';
const sumX = (model: Model, meetingId: string, ids: Iterable<string>): [number, number][] => {
  const t: [number, number][] = [];
  for (const id of ids) {
    const v = model.x(meetingId, id);
    if (v !== undefined) t.push([v, 1]);
  }
  return t;
};
const violation = (v: Omit<Violation, 'hard'> & { hard?: boolean }): Violation => ({ hard: true, ...v });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export const available = plugin({
  key: 'available',
  params: constraintParams.available,
  label: () => 'Unavailable',
  compile(model, _p, pr) {
    for (const m of model.meetings) {
      for (const a of pr.assignees) {
        const v = model.x(m.id, a.id);
        if (v === undefined || !pr.unavailable.has(key(m.id, a.id))) continue;
        model.addRow({ terms: [[v, 1]], lo: null, hi: 0, hard: true, rule: 'Unavailable', plugin: 'available', meetingId: m.id });
      }
    }
  },
  evaluate(plan, _p, pr) {
    const out: Violation[] = [];
    for (const [m, ids] of plan.slots)
      for (const id of ids)
        if (pr.unavailable.has(key(m, id)))
          out.push(
            violation({
              plugin: 'available',
              rule: 'Unavailable',
              meetingId: m,
              assigneeIds: [id],
              message: `${name(pr, id)} is unavailable`,
            }),
          );
    return out;
  },
});

export const slotCount = plugin({
  key: 'slotCount',
  params: constraintParams.slotCount,
  label: () => 'Slots filled',
  compile(model, _p, pr) {
    for (const m of model.meetings) {
      const n = model.open.get(m.id) ?? 0;
      if (n === 0) continue;
      const free = pr.assignees.filter((a) => model.x(m.id, a.id) !== undefined).length;
      model.addRow({
        terms: sumX(
          model,
          m.id,
          pr.assignees.map((a) => a.id),
        ),
        lo: n,
        hi: n,
        hard: true,
        rule: 'Slots filled',
        plugin: 'slotCount',
        meetingId: m.id,
        message: `Needs ${plural(n, 'person')}; the roster has ${free}`,
      });
    }
  },
  evaluate(plan, _p, pr) {
    const out: Violation[] = [];
    for (const [m, ids] of plan.slots) {
      const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
      for (const id of new Set(dup))
        out.push(
          violation({
            plugin: 'slotCount',
            rule: 'Slots filled',
            meetingId: m,
            assigneeIds: [id],
            message: `${name(pr, id)} is in two slots`,
          }),
        );
    }
    return out;
  },
});

function clash(schedules: string[], pr: Problem, meetingId: string, personIds: string[]) {
  return schedules.some((s) => personIds.some((p) => pr.others.get(s)?.get(meetingId)?.has(p)));
}

export const notAssignedIn = plugin({
  key: 'notAssignedIn',
  params: constraintParams.notAssignedIn,
  label: (p, pr) => `Already serving in ${p.schedules.map((s) => pr.scheduleNames.get(s) ?? s).join(' or ') || 'another schedule'}`,
  compile(model, p, pr) {
    const rule = this.label(p, pr);
    for (const m of model.meetings)
      for (const a of pr.assignees) {
        const v = model.x(m.id, a.id);
        if (v === undefined || !clash(p.schedules, pr, m.id, a.personIds)) continue;
        model.addRow({ terms: [[v, 1]], lo: null, hi: 0, hard: true, rule, plugin: 'notAssignedIn', meetingId: m.id });
      }
  },
  evaluate(plan, p, pr) {
    const out: Violation[] = [];
    const rule = this.label(p, pr);
    for (const [m, ids] of plan.slots)
      for (const id of ids) {
        const a = pr.assignees.find((x) => x.id === id);
        if (a && clash(p.schedules, pr, m, a.personIds))
          out.push(
            violation({
              plugin: 'notAssignedIn',
              rule,
              meetingId: m,
              assigneeIds: [id],
              message: `${a.name}: ${rule.toLowerCase()} that night`,
            }),
          );
      }
    return out;
  },
});

export const parentPresent = plugin({
  key: 'parentPresent',
  params: constraintParams.parentPresent,
  label: () => 'No parent of a child in care',
  compile(model, _p, pr) {
    for (const m of model.meetings) {
      if (!(pr.inCare.get(m.id) ?? 0) || !(model.open.get(m.id) ?? 0)) continue;
      const parents = pr.parents.get(m.id) ?? new Set<string>();
      if ((pr.fixed.get(m.id) ?? []).some((id) => parents.has(id))) continue;
      const terms = sumX(model, m.id, parents);
      model.addRow({
        terms,
        lo: 1,
        hi: null,
        hard: true,
        rule: 'No parent of a child in care',
        plugin: 'parentPresent',
        meetingId: m.id,
        message: `${plural(terms.length, 'parent')} of ${plural(pr.inCare.get(m.id) ?? 0, 'child')} in care can work this night`,
      });
    }
  },
  evaluate(plan, _p, pr) {
    const out: Violation[] = [];
    for (const [m, ids] of plan.slots) {
      if (!(pr.inCare.get(m) ?? 0) || ids.length < pr.slots) continue;
      const parents = pr.parents.get(m) ?? new Set<string>();
      if (!ids.some((id) => parents.has(id)))
        out.push(
          violation({
            plugin: 'parentPresent',
            rule: 'No parent of a child in care',
            meetingId: m,
            assigneeIds: ids,
            message: 'No worker is a parent of a child in care',
          }),
        );
    }
    return out;
  },
});

const gender = (g: string | null) => (g ?? '?').toLowerCase();

export const pairing = plugin({
  key: 'pairing',
  params: constraintParams.pairing,
  label: (p) => (p.rule === 'sameGender' ? 'Workers are not the same gender' : 'Workers share a household'),
  compile(model, p, pr) {
    const hard = p.strength === 'hard';
    const rule = this.label(p, pr);
    for (const m of model.meetings) {
      const open = model.open.get(m.id) ?? 0;
      if (!open || pr.slots < 2) continue;
      const fixed = (pr.fixed.get(m.id) ?? []).map((id) => pr.assignees.find((a) => a.id === id)).filter((a) => !!a);
      const penalty = hard ? null : model.addVar({ obj: p.weight });
      if (p.rule === 'sameGender') {
        const classes = [...new Set(pr.assignees.map((a) => gender(a.gender)))];
        const z = new Map<string, number>();
        for (const c of classes) {
          const zv = model.addVar({ binary: true, lo: 0, hi: 1 });
          z.set(c, zv);
          const members = pr.assignees.filter((a) => gender(a.gender) === c);
          model.addRow({
            terms: [
              ...sumX(
                model,
                m.id,
                members.map((a) => a.id),
              ),
              [zv, -open],
            ],
            lo: null,
            hi: 0,
            hard: false,
            rule,
            plugin: 'pairing',
            meetingId: m.id,
          });
          if (fixed.some((f) => gender(f.gender) === c))
            model.addRow({ terms: [[zv, 1]], lo: 1, hi: null, hard: false, rule, plugin: 'pairing', meetingId: m.id });
        }
        model.addRow({
          terms: [...z.values()].map((v) => [v, 1] as [number, number]).concat(penalty === null ? [] : [[penalty, -1]]),
          lo: null,
          hi: 1,
          hard,
          rule,
          plugin: 'pairing',
          meetingId: m.id,
          message: 'Not enough available workers of the same gender',
        });
      } else {
        const byHouse = new Map<string, string[]>();
        for (const a of pr.assignees) if (a.householdId) byHouse.set(a.householdId, [...(byHouse.get(a.householdId) ?? []), a.id]);
        for (const [h, ids] of byHouse) {
          if (ids.length < 2) continue;
          const already = fixed.filter((f) => f.householdId === h).length;
          model.addRow({
            terms: [...sumX(model, m.id, ids), ...(penalty === null ? [] : [[penalty, -1] as [number, number]])],
            lo: null,
            hi: 1 - already,
            hard,
            rule,
            plugin: 'pairing',
            meetingId: m.id,
          });
        }
      }
    }
  },
  evaluate(plan, p, pr) {
    const out: Violation[] = [];
    const rule = this.label(p, pr);
    for (const [m, ids] of plan.slots) {
      const as = ids.map((id) => pr.assignees.find((a) => a.id === id)).filter((a) => !!a);
      if (as.length < 2) continue;
      const bad =
        p.rule === 'sameGender'
          ? new Set(as.map((a) => gender(a.gender))).size > 1
          : as.some((a, i) => !!a.householdId && as.findIndex((b) => b.householdId === a.householdId) !== i);
      if (bad)
        out.push(
          violation({
            plugin: 'pairing',
            rule,
            hard: p.strength === 'hard',
            meetingId: m,
            assigneeIds: ids,
            message:
              p.rule === 'sameGender'
                ? `${as.map((a) => a.name).join(' and ')} are not the same gender`
                : `${as.map((a) => a.name).join(' and ')} share a household`,
          }),
        );
    }
    return out;
  },
});

export const fairLoad = plugin({
  key: 'fairLoad',
  params: constraintParams.fairLoad,
  label: () => 'Uneven load',
  compile(model, p, pr) {
    const fixedCount = new Map<string, number>();
    for (const ids of pr.fixed.values()) for (const id of ids) fixedCount.set(id, (fixedCount.get(id) ?? 0) + 1);
    const max = model.addVar({ obj: p.weight });
    const min = model.addVar({ obj: -p.weight / 2 });
    for (const a of pr.assignees) {
      const terms: [number, number][] = [];
      for (const m of model.meetings) {
        const v = model.x(m.id, a.id);
        if (v !== undefined) terms.push([v, 1]);
      }
      if (!terms.length) continue;
      const base = (pr.history.get(a.id) ?? 0) + (fixedCount.get(a.id) ?? 0);
      model.addRow({ terms: [...terms, [max, -1]], lo: null, hi: -base, hard: false, rule: 'Uneven load', plugin: 'fairLoad' });
      model.addRow({
        terms: [...terms.map(([v, c]) => [v, -c] as [number, number]), [min, 1]],
        lo: null,
        hi: base,
        hard: false,
        rule: 'Uneven load',
        plugin: 'fairLoad',
      });
    }
  },
  evaluate: () => [],
});

export const spreadOut = plugin({
  key: 'spreadOut',
  params: constraintParams.spreadOut,
  label: (p) => `Turns within ${plural(p.weeks, 'week')}`,
  compile(model, p, pr) {
    const limit = p.weeks * 7 * DAY;
    const near = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) < limit;
    const fixedDates = new Map<string, Date[]>();
    for (const m of pr.meetings) for (const id of pr.fixed.get(m.id) ?? []) fixedDates.set(id, [...(fixedDates.get(id) ?? []), m.startsAt]);
    for (const a of pr.assignees) {
      const have = [...(pr.priorDates.get(a.id) ?? []), ...(fixedDates.get(a.id) ?? [])];
      const open = model.meetings.filter((m) => model.x(m.id, a.id) !== undefined);
      for (const m of open) {
        const v = model.x(m.id, a.id) as number;
        const n = have.filter((d) => near(d, m.startsAt)).length;
        if (n) model.addObjective(v, p.weight * n);
      }
      for (let i = 0; i < open.length; i++)
        for (let j = i + 1; j < open.length; j++) {
          const mi = open[i];
          const mj = open[j];
          if (!mi || !mj || !near(mi.startsAt, mj.startsAt)) continue;
          const s = model.addVar({ obj: p.weight });
          model.addRow({
            terms: [
              [model.x(mi.id, a.id) as number, 1],
              [model.x(mj.id, a.id) as number, 1],
              [s, -1],
            ],
            lo: null,
            hi: 1,
            hard: false,
            rule: 'Turns close together',
            plugin: 'spreadOut',
          });
        }
    }
  },
  evaluate(plan, p, pr) {
    const limit = p.weeks * 7 * DAY;
    const date = new Map(pr.meetings.map((m) => [m.id, m.startsAt] as const));
    const byAssignee = new Map<string, string[]>();
    for (const [m, ids] of plan.slots) for (const id of ids) byAssignee.set(id, [...(byAssignee.get(id) ?? []), m]);
    const out: Violation[] = [];
    for (const [id, ms] of byAssignee)
      for (let i = 0; i < ms.length; i++)
        for (let j = i + 1; j < ms.length; j++) {
          const a = date.get(ms[i] as string);
          const b = date.get(ms[j] as string);
          if (a && b && Math.abs(a.getTime() - b.getTime()) < limit)
            for (const m of [ms[i] as string, ms[j] as string])
              out.push(
                violation({
                  plugin: 'spreadOut',
                  rule: this.label(p, pr),
                  hard: false,
                  meetingId: m,
                  assigneeIds: [id],
                  message: `${name(pr, id)} serves twice within ${plural(p.weeks, 'week')}`,
                }),
              );
        }
    return out;
  },
});

export const plugins = { available, slotCount, notAssignedIn, parentPresent, pairing, fairLoad, spreadOut } as const;
export type PluginKey = keyof typeof plugins;
