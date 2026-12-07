import { call, fakeContext } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import { router } from '../server/router.ts';

const person = (o: Record<string, unknown>) => ({
  id: 'p',
  firstName: 'A',
  lastName: 'B',
  email: null,
  phone: null,
  address: null,
  birthday: '1980-01-02',
  gender: 'f',
  status: 'member',
  custom: {},
  archivedAt: null,
  ...o,
});

function setup(permissions: string[], people: Record<string, unknown>[], opts: { account?: boolean; privileged?: string[] } = {}) {
  const ctx = fakeContext({ permissions, moduleId: 'people', people: people.map(person) as never });
  const updates: unknown[] = [];
  const archived: string[] = [];
  const d = ctx.directory as unknown as Record<string, unknown>;
  d.updatePerson = async (id: string, patch: unknown) => {
    updates.push({ id, patch });
    return person({ id });
  };
  d.archivePerson = async (id: string) => void archived.push(id);
  ctx.personCan = async (id, perm) => !!opts.privileged?.includes(id) && (perm === 'admin.manage' || perm === 'church.admin');
  (ctx as unknown as { tx: unknown }).tx = async (fn: (tx: unknown) => unknown) =>
    fn({ select: () => ({ from: () => ({ where: () => ({ limit: async () => (opts.account ? [{ id: 'u' }] : []) }) }) }) });
  return { ctx, updates, archived };
}
const upd = (id: string, email: string) => ({ id, firstName: 'A', lastName: 'B', email });

describe('account takeover guards', () => {
  it('a Leader cannot change the email of an account holder', async () => {
    const { ctx, updates } = setup(['people.person.edit'], [{ id: 't', email: 'old@x.org' }], { account: true });
    await expect(call(router.update, upd('t', 'evil@x.org'), { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(updates).toHaveLength(0);
  });
  it('an admin can, and a Leader can still change a person without an account', async () => {
    const a = setup(['admin.manage', 'people.person.edit'], [{ id: 't', email: 'old@x.org' }], { account: true });
    await call(router.update, upd('t', 'new@x.org'), { context: a.ctx });
    expect(a.updates).toHaveLength(1);
    const l = setup(['people.person.edit'], [{ id: 't', email: 'old@x.org' }]);
    await call(router.update, upd('t', 'new@x.org'), { context: l.ctx });
    expect(l.updates).toHaveLength(1);
  });
  it('a Leader cannot change an admin, even without an account', async () => {
    const { ctx, updates, archived } = setup(['people.person.edit'], [{ id: 'boss', email: 'b@x.org' }], { privileged: ['boss'] });
    await expect(call(router.update, upd('boss', 'x@x.org'), { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.archive, { id: 'boss', archived: true }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.setStatus, { id: 'boss', status: 'visitor' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(updates).toHaveLength(0);
    expect(archived).toHaveLength(0);
  });
  it('unknown people are 404, unknown statuses 400', async () => {
    const { ctx } = setup(['people.person.edit'], []);
    await expect(call(router.archive, { id: 'nope', archived: true }, { context: ctx })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(call(router.create, { firstName: 'A', lastName: 'B', status: 'bogus' }, { context: ctx })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
});

describe('private fields', () => {
  const people = [{ id: 'me' }, { id: 'other' }, { id: 'gone', archivedAt: new Date() }];
  it('birthday and gender go to editors and the person themselves only', async () => {
    const plain = setup(['people.access'], people).ctx;
    plain.user = { ...plain.user!, personId: 'me' };
    const list = await call(router.list, undefined, { context: plain });
    expect(list.find((p) => p.id === 'me')?.birthday).toBe('1980-01-02');
    expect(list.find((p) => p.id === 'other')).toMatchObject({ birthday: null, gender: null });
    const editor = setup(['people.access', 'people.person.edit'], people).ctx;
    expect((await call(router.list, undefined, { context: editor })).find((p) => p.id === 'other')?.birthday).toBe('1980-01-02');
  });
  it('archived people are hidden from non-editors', async () => {
    const plain = setup(['people.access'], people).ctx;
    await expect(call(router.get, { id: 'gone' }, { context: plain })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const editor = setup(['people.access', 'people.person.edit'], people).ctx;
    await expect(call(router.get, { id: 'gone' }, { context: editor })).resolves.toBeTruthy();
  });
});

describe('csv import duplicates', () => {
  const row = (o: Record<string, string>) => ({ first: '', last: '', email: '', phone: '', address: '', birthday: '', ...o });
  it('flags same name plus phone or address, and emails held elsewhere', async () => {
    const ctx = setup(
      ['people.person.edit'],
      [{ id: 'x', firstName: 'Grace', lastName: 'Okafor', phone: '555-111-2222', email: 'g@x.org' }],
    ).ctx;
    (ctx.directory as unknown as Record<string, unknown>).emailInUse = async (e: string) => e === 'else@x.org';
    const r = await call(
      router.importCsv,
      {
        dryRun: true,
        rows: [
          row({ first: ' grace', last: 'OKAFOR.', phone: '(555) 111 2222' }),
          row({ first: 'Grace', last: 'Okafor', phone: '999', address: '1 Elm' }),
          row({ first: 'New', last: 'One', email: 'else@x.org' }),
          row({ first: 'Fine', last: 'Person', email: 'fine@x.org' }),
        ],
      },
      { context: ctx },
    );
    expect(r.duplicates.map((d) => d.line)).toEqual([1, 3]);
    expect(r.created).toBe(2);
  });
  it('a reserved-email refusal while writing is a skipped row, not a failure', async () => {
    const ctx = setup(['people.person.edit'], []).ctx;
    const { ORPCError } = await import('@hct/kernel-sdk');
    (ctx.directory as unknown as Record<string, unknown>).createPerson = async () => {
      throw new ORPCError('BAD_REQUEST', { message: 'That email address is reserved' });
    };
    const r = await call(router.importCsv, { rows: [row({ first: 'A', last: 'B', email: 'a@x.org' })] }, { context: ctx });
    expect(r.skipped).toHaveLength(1);
    expect(r.created).toBe(0);
    expect(r.invitable).toEqual([]);
  });
  it('lists new people with an email as invitable, and stores month/day birthdays', async () => {
    const ctx = setup(['people.person.edit'], []).ctx;
    const made: { email: string | null; birthday: string | null }[] = [];
    (ctx.directory as unknown as Record<string, unknown>).createPerson = async (p: { email: string | null; birthday: string | null }) => {
      made.push(p);
      return { id: `p${made.length}`, ...p };
    };
    const rows = [row({ first: 'A', last: 'B', email: 'a@x.org', birthday: '3/14' }), row({ first: 'Kid', last: 'B', birthday: '' })];
    const dry = await call(router.importCsv, { dryRun: true, rows }, { context: ctx });
    expect(dry.invitable).toEqual([]);
    expect(dry.withEmail).toBe(1);
    expect(made).toHaveLength(0);
    const r = await call(router.importCsv, { rows }, { context: ctx });
    expect(r.created).toBe(2);
    expect(r.invitable).toEqual(['p1']);
    expect(r.warnings).toEqual([]);
    expect(made[0]?.birthday).toBe('1604-03-14');
  });
});
