import { ORPCError, PageInput, api } from '@hct/kernel-sdk';
import type { ModuleContext, Person } from '@hct/kernel-sdk';
import { and, authAccount, authSession, authUser, desc, eq, invite } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { type ImportReport, ImportRow, NOT_ATTENDING, NoteVisibility, PersonFields, parseBirthday } from '../shared/index.ts';
import { directoryView, syncDirectoryPage } from './page.ts';
import { emailTaken, fullName, isUniqueViolation, mergeCustom, pickCustom, visibleFieldDefs } from './lib.ts';

const id = z.object({ id: z.string() });
const EDIT = 'people.person.edit';

function personDto(
  p: Person,
  hh: Map<string, { id: string; name: string; address: string | null; role: string }>,
  groupsByPerson: Map<string, string[]>,
  defs: Awaited<ReturnType<typeof visibleFieldDefs>>,
  reveal: boolean,
) {
  const h = hh.get(p.id);
  return {
    id: p.id,
    firstName: p.firstName,
    lastName: p.lastName,
    name: fullName(p),
    email: p.email,
    phone: p.phone,
    address: p.address,
    effectiveAddress: p.address ?? h?.address ?? null,
    birthday: reveal ? p.birthday : null,
    gender: reveal ? p.gender : null,
    status: p.status,
    archived: !!p.archivedAt,
    custom: pickCustom(defs, p.custom),
    householdId: h?.id ?? null,
    householdName: h?.name ?? null,
    role: (h?.role ?? null) as 'adult' | 'child' | null,
    groupIds: groupsByPerson.get(p.id) ?? [],
  };
}

const normEmail = (e: string | null | undefined) => e?.trim().toLowerCase() || null;

/** Admins (and church admins) may only be changed by someone who holds the same level. */
async function guardPrivilegedTarget(ctx: ModuleContext, targetId: string) {
  const deny = () => new ORPCError('FORBIDDEN', { message: 'Only an admin can change an admin' });
  if ((await ctx.personCan(targetId, 'church.admin')) && !(await ctx.can('church.admin'))) throw deny();
  if ((await ctx.personCan(targetId, 'admin.manage')) && !(await ctx.can('admin.manage'))) throw deny();
}

async function hasAccount(ctx: ModuleContext, personId: string) {
  return ctx.tx(
    async (tx) => (await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.personId, personId)).limit(1)).length > 0,
  );
}

async function requireStatus(ctx: ModuleContext, status: string | undefined) {
  if (status === undefined) return;
  if (!(await ctx.directory.listStatuses()).some((s) => s.key === status))
    throw new ORPCError('BAD_REQUEST', { message: 'Unknown status' });
}

const nameKey = (a: string, b: string) =>
  `${a} ${b}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '');
const addrKey = (v: string | null | undefined) =>
  (v ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

async function lookups(ctx: ModuleContext) {
  const [households, groups, statuses, defs] = await Promise.all([
    ctx.directory.listHouseholds(),
    ctx.directory.listGroups(),
    ctx.directory.listStatuses(),
    visibleFieldDefs(ctx),
  ]);
  const hh = new Map<string, { id: string; name: string; address: string | null; role: string }>();
  for (const h of households) for (const m of h.members) hh.set(m.personId, { id: h.id, name: h.name, address: h.address, role: m.role });
  const groupsByPerson = new Map<string, string[]>();
  for (const g of groups) for (const pid of g.memberIds) groupsByPerson.set(pid, [...(groupsByPerson.get(pid) ?? []), g.id]);
  return { households, groups, statuses, defs, hh, groupsByPerson };
}

/** Put `personId` into (or take it out of) households as asked. */
async function applyHousehold(
  ctx: ModuleContext,
  personId: string,
  address: string | null,
  choice: { householdId?: string | null; newName?: string | null; role: 'adult' | 'child' } | null,
) {
  const current = await ctx.directory.householdOfPerson(personId);
  const target = choice?.householdId ? await ctx.directory.getHousehold(choice.householdId) : null;
  if (choice?.householdId && !target) throw new ORPCError('NOT_FOUND', { message: 'Household not found' });
  if (choice && choice.householdId && current?.id === choice.householdId) {
    if (current.members.find((m) => m.personId === personId)?.role !== choice.role)
      await ctx.directory.updateHousehold(current.id, {
        members: current.members.map((m) => (m.personId === personId ? { ...m, role: choice.role } : m)),
      });
    return;
  }
  if (current) await ctx.directory.updateHousehold(current.id, { members: current.members.filter((m) => m.personId !== personId) });
  if (!choice) return;
  if (choice.householdId) {
    const h = (await ctx.directory.getHousehold(choice.householdId))!;
    await ctx.directory.updateHousehold(h.id, { members: [...h.members, { personId, role: choice.role }] });
  } else if (choice.newName) {
    await ctx.directory.createHousehold({ name: choice.newName, address, members: [{ personId, role: choice.role }] });
  }
}

export const router = {
  /** Lists for forms and filters: statuses, groups, custom fields this viewer may see, households. */
  meta: api.can('people.access').handler(async ({ context }) => {
    const l = await lookups(context);
    return {
      canEdit: await context.can(EDIT),
      statuses: l.statuses,
      groups: l.groups.map((g) => ({ id: g.id, name: g.name, kind: g.kind })),
      fields: l.defs,
      households: l.households.map((h) => ({ id: h.id, name: h.name, address: h.address })),
    };
  }),

  /** Everyone in the directory (filtering and search happen in the browser; houses of worship are small). */
  list: api.can('people.access').handler(async ({ context }) => {
    const [people, l, editor] = await Promise.all([
      context.directory.listPeople({ includeNotAttending: true, limit: 2000 }),
      lookups(context),
      context.can(EDIT),
    ]);
    return people.map((p) => personDto(p, l.hh, l.groupsByPerson, l.defs, editor || p.id === context.user.personId));
  }),

  stats: api.can('people.access').handler(async ({ context }) => {
    const people = await context.directory.listPeople({ includeNotAttending: true, limit: 5000 });
    const count = (s: string) => people.filter((p) => p.status === s).length;
    return { total: people.filter((p) => p.status !== NOT_ATTENDING).length, visitors: count('visitor') };
  }),

  get: api
    .can('people.access')
    .input(id)
    .handler(async ({ context, input }) => {
      const p = await context.directory.getPerson(input.id);
      const editor = await context.can(EDIT);
      if (!p || (p.archivedAt && !editor)) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
      const l = await lookups(context);
      const household = await context.directory.householdOfPerson(p.id);
      const members = household ? await context.directory.getPeople(household.members.map((m) => m.personId)) : [];
      const notes = await context.notes.listFor(p.id);
      const authors = await context.directory.getPeople([...new Set(notes.map((n) => n.authorId).filter((x): x is string => !!x))]);
      return {
        person: personDto(p, l.hh, l.groupsByPerson, l.defs, editor || p.id === context.user.personId),
        household: household
          ? {
              id: household.id,
              name: household.name,
              address: household.address,
              members: household.members.map((m) => {
                const mp = members.find((x) => x.id === m.personId);
                return { personId: m.personId, name: mp ? fullName(mp) : 'Unknown', role: m.role };
              }),
            }
          : null,
        notes: notes.map((n) => ({
          id: n.id,
          body: n.body,
          visibility: n.visibility,
          createdAt: n.createdAt,
          authorId: n.authorId,
          authorName: n.authorId === context.user.personId ? 'You' : (authors.find((a) => a.id === n.authorId)?.firstName ?? 'Someone'),
          mine: n.authorId === context.user.personId,
        })),
        canEdit: editor,
        isMe: p.id === context.user.personId,
      };
    }),

  create: api
    .can(EDIT)
    .input(PersonFields)
    .handler(async ({ context, input }) => {
      await requireStatus(context, input.status);
      const defs = await visibleFieldDefs(context);
      try {
        const p = await context.directory.createPerson({
          firstName: input.firstName,
          lastName: input.lastName,
          status: input.status ?? 'member',
          email: input.email,
          phone: input.phone,
          address: input.address,
          birthday: input.birthday,
          gender: input.gender,
          custom: mergeCustom(defs, {}, input.custom),
        });
        if (input.household) await applyHousehold(context, p.id, p.address, input.household);
        await syncDirectoryPage(context);
        return { id: p.id };
      } catch (e) {
        if (isUniqueViolation(e)) throw emailTaken();
        throw e;
      }
    }),

  update: api
    .can(EDIT)
    .input(PersonFields.extend({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const cur = await context.directory.getPerson(input.id);
      if (!cur) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
      await requireStatus(context, input.status);
      if (input.email !== undefined && normEmail(input.email) !== normEmail(cur.email)) {
        // The email is the sign-in: changing it for an account holder is an admin's job, and an admin's email only another admin's.
        await guardPrivilegedTarget(context, input.id);
        if ((await hasAccount(context, input.id)) && !(await context.can('admin.manage')))
          throw new ORPCError('FORBIDDEN', { message: 'Only an admin can change the email of someone who has an account' });
      }
      const defs = await visibleFieldDefs(context);
      try {
        await context.directory.updatePerson(input.id, {
          firstName: input.firstName,
          lastName: input.lastName,
          status: input.status ?? cur.status,
          email: input.email,
          phone: input.phone,
          address: input.address,
          birthday: input.birthday,
          gender: input.gender,
          custom: mergeCustom(defs, cur.custom, input.custom),
        });
      } catch (e) {
        if (isUniqueViolation(e)) throw emailTaken();
        throw e;
      }
      if (input.household !== undefined) await applyHousehold(context, input.id, input.address ?? null, input.household);
      await syncDirectoryPage(context);
      return { id: input.id };
    }),

  setStatus: api
    .can(EDIT)
    .input(z.object({ id: z.string(), status: z.string() }))
    .handler(async ({ context, input }) => {
      const statuses = await context.directory.listStatuses();
      if (!statuses.some((s) => s.key === input.status)) throw new ORPCError('BAD_REQUEST', { message: 'Unknown status' });
      if (!(await context.directory.getPerson(input.id))) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
      await guardPrivilegedTarget(context, input.id);
      await context.directory.updatePerson(input.id, { status: input.status });
      await syncDirectoryPage(context);
    }),

  archive: api
    .can(EDIT)
    .input(z.object({ id: z.string(), archived: z.boolean() }))
    .handler(async ({ context, input }) => {
      if (input.id === context.user.personId) throw new ORPCError('BAD_REQUEST', { message: 'You cannot archive yourself' });
      if (!(await context.directory.getPerson(input.id))) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
      await guardPrivilegedTarget(context, input.id);
      await context.directory.archivePerson(input.id, input.archived);
      await syncDirectoryPage(context);
    }),

  /** Sign-in status of one person: shown to house church admins and to the person themselves. */
  signIn: api
    .can('people.access')
    .input(id)
    .handler(async ({ context, input }) => {
      if (input.id !== context.user.personId && !(await context.can('admin.manage'))) return null;
      const p = await context.directory.getPerson(input.id);
      if (!p) return null;
      return context.tx(async (tx) => {
        const [u] = await tx.select().from(authUser).where(eq(authUser.personId, input.id));
        if (!u) {
          const [inv] = await tx.select({ id: invite.id }).from(invite).where(eq(invite.personId, input.id)).limit(1);
          return {
            status: inv ? ('invited' as const) : ('not_invited' as const),
            email: p.email,
            providers: [] as string[],
            lastSignIn: null as Date | null,
          };
        }
        const accounts = await tx.select({ providerId: authAccount.providerId }).from(authAccount).where(eq(authAccount.userId, u.id));
        const [last] = await tx
          .select({ at: authSession.createdAt })
          .from(authSession)
          .where(and(eq(authSession.userId, u.id)))
          .orderBy(desc(authSession.createdAt))
          .limit(1);
        return {
          status: 'active' as const,
          email: p.email,
          providers: accounts.map((a) => (a.providerId === 'credential' ? 'password' : a.providerId)),
          lastSignIn: last?.at ?? null,
        };
      });
    }),

  households: {
    list: api.can('people.access').handler(async ({ context }) => {
      const hs = await context.directory.listHouseholds();
      const people = await context.directory.listPeople({ includeNotAttending: true, limit: 5000 });
      const inHousehold = new Set(hs.flatMap((h) => h.members.map((m) => m.personId)));
      return {
        households: hs.map((h) => ({
          id: h.id,
          name: h.name,
          address: h.address,
          members: h.members.map((m) => {
            const p = people.find((x) => x.id === m.personId);
            return { personId: m.personId, name: p ? fullName(p) : 'Unknown', role: m.role };
          }),
        })),
        alone: people.filter((p) => !inHousehold.has(p.id) && p.status !== NOT_ATTENDING).map((p) => ({ id: p.id, name: fullName(p) })),
      };
    }),
    save: api
      .can(EDIT)
      .input(
        z.object({
          id: z.string().optional(),
          name: z.string().trim().min(1, 'Name is required'),
          address: z.string().trim().nullish(),
          members: z.array(z.object({ personId: z.string(), role: z.enum(['adult', 'child']) })).default([]),
        }),
      )
      .handler(async ({ context, input }) => {
        const address = input.address || null;
        // A person lives in one household: take them out of any other first.
        for (const h of await context.directory.listHouseholds())
          if (h.id !== input.id && h.members.some((m) => input.members.some((x) => x.personId === m.personId)))
            await context.directory.updateHousehold(h.id, {
              members: h.members.filter((m) => !input.members.some((x) => x.personId === m.personId)),
            });
        const saved = input.id
          ? await context.directory.updateHousehold(input.id, { name: input.name, address, members: input.members })
          : await context.directory.createHousehold({ name: input.name, address, members: input.members });
        await syncDirectoryPage(context);
        return saved;
      }),
  },

  notes: {
    add: api
      .can('people.access')
      .input(z.object({ personId: z.string(), body: z.string().trim().min(1), visibility: NoteVisibility.default('private') }))
      .handler(async ({ context, input }) => {
        if (!(await context.directory.getPerson(input.personId))) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
        const n = await context.notes.add(input);
        return { id: n.id };
      }),
    update: api
      .can('people.access')
      .input(z.object({ id: z.string(), body: z.string().trim().min(1).optional(), visibility: NoteVisibility.optional() }))
      .handler(async ({ context, input }) => {
        const { id: noteId, ...patch } = input;
        await context.notes.update(noteId, patch).catch(() => {
          throw new ORPCError('NOT_FOUND', { message: 'Note not found or not yours' });
        });
      }),
    remove: api
      .can('people.access')
      .input(id)
      .handler(async ({ context, input }) => {
        await context.notes.remove(input.id);
      }),
  },

  /** One-time import of the Directory sheet. `dryRun` reports what would happen without writing. */
  importCsv: api
    .can(EDIT)
    .input(z.object({ rows: z.array(ImportRow).max(2000), dryRun: z.boolean().default(false) }))
    .handler(async ({ context, input }): Promise<ImportReport> => {
      const report: ImportReport = { created: 0, skipped: [], duplicates: [], warnings: [], withEmail: 0, invitable: [] };
      const existing = await context.directory.listPeople({ includeArchived: true, includeNotAttending: true, limit: 5000 });
      const seen = new Set(existing.map((p) => normEmail(p.email)).filter((e): e is string => !!e));
      const hhAddress = new Map<string, string>();
      for (const h of await context.directory.listHouseholds())
        for (const m of h.members) if (h.address) hhAddress.set(m.personId, h.address);
      type Known = { phone: string; address: string };
      const names = new Map<string, Known[]>();
      const addKnown = (first: string, last: string, k: Known) => {
        const key = nameKey(first, last);
        names.set(key, [...(names.get(key) ?? []), k]);
      };
      for (const p of existing)
        addKnown(p.firstName, p.lastName, { phone: digits(p.phone), address: addrKey(p.address ?? hhAddress.get(p.id)) });
      let line = 0;
      for (const row of input.rows) {
        line++;
        const firstName = row.first.trim();
        const lastName = row.last.trim();
        const email = row.email.trim().toLowerCase();
        const name = `${firstName} ${lastName}`.trim() || '(no name)';
        if (!firstName && !lastName) {
          report.skipped.push({ line, name, email, reason: 'No name' });
          continue;
        }
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
          report.skipped.push({ line, name, email, reason: 'Email address is not valid' });
          continue;
        }
        if (email && seen.has(email)) {
          report.duplicates.push({ line, name, email, reason: 'Email is already in the directory or earlier in this file' });
          continue;
        }
        if (email && (await context.directory.emailInUse(email))) {
          report.duplicates.push({ line, name, email, reason: 'Email belongs to someone in another house church, or is reserved' });
          continue;
        }
        const phone = digits(row.phone);
        const address = addrKey(row.address);
        const sameName = (names.get(nameKey(firstName, lastName)) ?? []).find(
          (k) => (!!phone && k.phone === phone) || (!!address && k.address === address) || (!phone && !address) || (!k.phone && !k.address),
        );
        if (sameName) {
          report.duplicates.push({
            line,
            name,
            email,
            reason: 'Someone with this name, and the same phone or address, is already in the directory',
          });
          continue;
        }
        const birthday = parseBirthday(row.birthday);
        if (birthday === undefined)
          report.warnings.push({ line, name, message: `Birthday "${row.birthday}" could not be read, so it was left blank` });
        if (!input.dryRun) {
          try {
            const p = await context.directory.createPerson({
              firstName: firstName || lastName,
              lastName: firstName ? lastName : '',
              email: email || null,
              phone: row.phone.trim() || null,
              address: row.address.trim() || null,
              birthday: birthday ?? null,
              status: 'member',
            });
            if (p.email) report.invitable.push(p.id);
          } catch (e) {
            if (isUniqueViolation(e)) {
              report.duplicates.push({ line, name, email, reason: 'Email belongs to someone in another house church' });
              continue;
            }
            if (e instanceof ORPCError) {
              report.skipped.push({ line, name, email, reason: e.message });
              continue;
            }
            throw e;
          }
        }
        if (email) {
          seen.add(email);
          report.withEmail++;
        }
        addKnown(firstName, lastName, { phone, address });
        report.created++;
      }
      if (!input.dryRun) await syncDirectoryPage(context);
      return report;
    }),

  /** The Directory bubble on the house church page. */
  page: {
    get: api
      .page('directory')
      .input(PageInput)
      .handler(({ context }) => directoryView(context, context.viewer.member)),
  },
};
