import type { PMeeting, Problem } from './types.ts';

export interface Row {
  name: string;
  terms: [number, number][];
  lo: number | null;
  hi: number | null;
  /** Hard rows are relaxable in the infeasibility check. Helper rows are not. */
  hard: boolean;
  rule: string;
  plugin: string;
  meetingId?: string;
  message?: string;
}

export interface Var {
  name: string;
  binary: boolean;
  lo: number;
  hi: number | null;
  obj: number;
}

/** The optimization model that constraint plugins add to. */
export class Model {
  vars: Var[] = [];
  rows: Row[] = [];
  private xs = new Map<string, number>();
  /** open slots per meeting after fixed assignments */
  open = new Map<string, number>();

  constructor(
    readonly problem: Problem,
    readonly meetings: PMeeting[],
  ) {
    for (const m of meetings) {
      const fixed = problem.fixed.get(m.id) ?? [];
      const n = Math.max(0, problem.slots - fixed.length);
      this.open.set(m.id, n);
      if (n === 0) continue;
      for (const a of problem.assignees) {
        if (fixed.includes(a.id)) continue;
        // tiny deterministic tie-breaker so equal plans do not always favour the same names
        const h = hash(`${m.id}${a.id}`);
        this.xs.set(`${m.id}|${a.id}`, this.addVar({ binary: true, lo: 0, hi: 1, obj: 0.001 * h }));
      }
    }
  }

  addVar(v: Partial<Var> & { binary?: boolean }): number {
    this.vars.push({ name: `v${this.vars.length}`, binary: false, lo: 0, hi: null, obj: 0, ...v });
    return this.vars.length - 1;
  }

  /** The decision variable "assignee a works meeting m", or undefined when it does not exist. */
  x(meetingId: string, assigneeId: string): number | undefined {
    return this.xs.get(`${meetingId}|${assigneeId}`);
  }

  addRow(row: Omit<Row, 'name'>) {
    this.rows.push({ ...row, name: `r${this.rows.length}` });
  }

  addObjective(varIdx: number, coef: number) {
    const v = this.vars[varIdx];
    if (v) v.obj += coef;
  }

  /** LP text (CPLEX format) for HiGHS. With `elastic`, hard rows get slack variables and the objective only minimizes slack. */
  toLp(elastic: boolean): { text: string; slacks: { name: string; row: Row }[] } {
    const out: string[] = [];
    const vars = this.vars.map((v) => ({ ...v }));
    const slacks: { name: string; row: Row }[] = [];
    const rowLines: string[] = [];
    const extra: string[] = [];
    const term = (c: number, n: string) => `${c < 0 ? '-' : '+'} ${fmt(Math.abs(c))} ${n}`;
    for (const r of this.rows) {
      const terms = r.terms.filter(([, c]) => c !== 0).map(([i, c]) => term(c, vars[i]?.name ?? 'z0'));
      const lhsBase = terms.length ? terms.join(' ') : '+ 0 z0';
      let lhsLo = lhsBase;
      let lhsHi = lhsBase;
      if (elastic && r.hard) {
        if (r.lo !== null) {
          const s = `s${slacks.length}`;
          slacks.push({ name: s, row: r });
          extra.push(s);
          lhsLo += ` + 1 ${s}`;
        }
        if (r.hi !== null) {
          const s = `s${slacks.length}`;
          slacks.push({ name: s, row: r });
          extra.push(s);
          lhsHi += ` - 1 ${s}`;
        }
      }
      if (r.lo !== null && r.hi !== null && r.lo === r.hi && !(elastic && r.hard)) rowLines.push(` ${r.name}: ${lhsBase} = ${fmt(r.lo)}`);
      else {
        if (r.lo !== null) rowLines.push(` ${r.name}l: ${lhsLo} >= ${fmt(r.lo)}`);
        if (r.hi !== null) rowLines.push(` ${r.name}h: ${lhsHi} <= ${fmt(r.hi)}`);
      }
    }
    out.push('Minimize');
    if (elastic) {
      out.push(` obj: ${extra.length ? extra.map((s) => `+ 1000 ${s}`).join(' ') : '+ 0 z0'}`);
    } else {
      const parts = vars.filter((v) => v.obj !== 0).map((v) => term(v.obj, v.name));
      out.push(` obj: ${parts.length ? parts.join(' ') : '+ 0 z0'}`);
    }
    out.push('Subject To', ...(rowLines.length ? rowLines : [' empty: + 0 z0 >= 0']));
    out.push('Bounds', ' z0 = 0');
    for (const v of vars) {
      if (v.binary) continue;
      if (v.lo === 0 && v.hi === null) continue;
      out.push(` ${fmt(v.lo)} <= ${v.name}${v.hi === null ? '' : ` <= ${fmt(v.hi)}`}`);
    }
    const bin = vars.filter((v) => v.binary).map((v) => v.name);
    if (bin.length) out.push('Binary', ` ${bin.join(' ')}`);
    out.push('End');
    return { text: out.join('\n'), slacks };
  }
}

const fmt = (n: number) => String(Number(n.toFixed(6)));

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}
