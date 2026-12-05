import { call, fakeContext } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import { directorySubtitle, syncDirectoryPage } from '../server/page.ts';
import { router } from '../server/router.ts';

const people = [
  { id: 'p1', firstName: 'Ann', lastName: 'Lee', email: 'ann@x.org', phone: '555-0101', status: 'member' },
  { id: 'p2', firstName: 'Bo', lastName: 'Lee', email: null, phone: null, status: 'member' },
  { id: 'p3', firstName: 'Cy', lastName: 'Ng', email: 'cy@x.org', phone: '555-0103', status: 'member' },
];
const input = { slug: 'x', itemId: 'y' };

function ctxFor(member: boolean, membersOnly = true) {
  const ctx = fakeContext({
    moduleId: 'people',
    people,
    page: {
      viewer: { personId: member ? 'p1' : null, via: member ? 'session' : 'anon', member },
      item: { kind: 'directory' },
      membersOnly,
    },
  });
  ctx.directory.listHouseholds = async () =>
    [
      {
        id: 'h1',
        name: 'Lee household',
        address: '1 Elm St',
        members: [
          { personId: 'p1', role: 'adult' },
          { personId: 'p2', role: 'child' },
        ],
      },
    ] as never;
  return ctx;
}

describe('directory on the house church page', () => {
  it('publishes "N people, M households" (idempotent)', async () => {
    const ctx = ctxFor(true);
    await syncDirectoryPage(ctx);
    await syncDirectoryPage(ctx);
    const items = await ctx.page.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: 'directory', kind: 'directory', section: 'always', subtitle: '3 people, 1 household' });
    expect(directorySubtitle(1, 2)).toBe('1 person, 2 households');
  });

  it('gives members names, households, phone and email', async () => {
    const res = await call(router.page.get, input, { context: ctxFor(true) });
    expect(res.households[0]).toMatchObject({ name: 'Lee household', address: '1 Elm St' });
    expect(res.households[0]!.members[0]).toMatchObject({ name: 'Ann Lee', phone: '555-0101', email: 'ann@x.org' });
    expect(res.alone.map((p) => p.name)).toEqual(['Cy Ng']);
  });

  it('refuses a visitor while Members only, and never gives contact details to a visitor when set to Anyone', async () => {
    await expect(call(router.page.get, input, { context: ctxFor(false) })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    const res = await call(router.page.get, input, { context: ctxFor(false, false) });
    expect(JSON.stringify(res)).not.toMatch(/555-01|@x\.org|Elm St/);
    expect(res.alone[0]!.name).toBe('Cy Ng');
  });
});
