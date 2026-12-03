/** Optional dev sample data: 19 invented people in 6 households, groups, custom fields, notes. Idempotent. Run after `bun run seed`. */
import { Kernel, loadEnv } from '@hct/kernel';
import { and, community, eq, fieldDef, group, groupMember, household, householdMember, note, person } from '@hct/kernel-sdk/db';
import { modules } from './modules.ts';

const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Refusing to seed in production');
const kernel = new Kernel({ env: { ...env, DEVELOPER_EMAIL: env.DEVELOPER_EMAIL ?? 'dev@example.com' }, modules });
const db = kernel.db;
const [c] = await db.select().from(community).limit(1);
if (!c) throw new Error('Run `bun run seed` first');
const communityId = c.id;

const HH: [string, string][] = [
  ['Okafor', '41 Birchwood Ln'],
  ['Lindqvist', '9 Harbor St, Apt 3'],
  ['Moreno', '1180 Quarry Rd'],
  ['Brennan', '214 Elm St'],
  ['Ahmed', '77 Oakmont Ct'],
];
// first, last, household index (-1 none), role, status, email, phone, groups
const P: [string, string, number, 'adult' | 'child', string, string, string, string[]][] = [
  ['Grace', 'Okafor', 0, 'adult', 'member', 'grace.okafor@example.com', '(555) 201-4410', ['Shepherds', 'Worship team', 'Leaders']],
  ['David', 'Okafor', 0, 'adult', 'member', 'david.okafor@example.com', '(555) 201-4411', ['Shepherds', 'Teachers', 'Leaders']],
  ['Eli', 'Okafor', 0, 'child', 'member', '', '', []],
  ['Ruth', 'Okafor', 0, 'child', 'member', '', '', []],
  ['Mark', 'Lindqvist', 1, 'adult', 'member', 'mark.l@example.com', '(555) 340-1182', ['Teachers']],
  ['Sarah', 'Lindqvist', 1, 'adult', 'member', 'sarah.l@example.com', '(555) 340-1183', ['Meal team']],
  ['Noah', 'Lindqvist', 1, 'child', 'member', '', '', []],
  ['Luis', 'Moreno', 2, 'adult', 'member', 'luis.moreno@example.com', '(555) 778-0921', ['Worship team']],
  ['Carmen', 'Moreno', 2, 'adult', 'member', 'carmen.moreno@example.com', '(555) 778-0922', []],
  ['Sofia', 'Moreno', 2, 'child', 'member', '', '', []],
  ['Tom', 'Brennan', 3, 'adult', 'member', 'tom.brennan@example.com', '(555) 612-3307', ['Shepherds', 'Leaders']],
  ['Kate', 'Brennan', 3, 'adult', 'member', 'kate.brennan@example.com', '(555) 612-3308', ['Shepherds']],
  ['Yusuf', 'Ahmed', 4, 'adult', 'visitor', 'yusuf.a@example.com', '(555) 903-2214', []],
  ['Leah', 'Ahmed', 4, 'adult', 'visitor', '', '(555) 903-2215', []],
  ['Priya', 'Patel', -1, 'adult', 'member', 'priya.p@example.com', '(555) 455-0193', ['Worship team']],
  ['Jenny', 'Nguyen', -1, 'adult', 'visitor', 'jenny.n@example.com', '', []],
  ['Walt', 'Baker', -1, 'adult', 'not_attending', 'walt.b@example.com', '', []],
];

const hhIds: string[] = [];
for (const [name, address] of HH) {
  const [ex] = await db
    .select()
    .from(household)
    .where(and(eq(household.communityId, communityId), eq(household.name, name)));
  hhIds.push(ex?.id ?? (await db.insert(household).values({ communityId, name, address }).returning())[0]!.id);
}
const groupIds = new Map<string, string>();
for (const g of ['Shepherds', 'Worship team', 'Teachers', 'Meal team']) {
  const [ex] = await db
    .select()
    .from(group)
    .where(and(eq(group.communityId, communityId), eq(group.name, g)));
  groupIds.set(g, ex?.id ?? (await db.insert(group).values({ communityId, name: g }).returning())[0]!.id);
}
const [leaders] = await db
  .select()
  .from(group)
  .where(and(eq(group.communityId, communityId), eq(group.kind, 'leaders')));
groupIds.set('Leaders', leaders!.id);

const defs = [
  { key: 'childcare_cleared', label: 'Childcare cleared', type: 'boolean' as const, showInDirectory: true, options: [] as string[] },
  { key: 'baptized', label: 'Baptized', type: 'boolean' as const, showInDirectory: false, options: [] },
  { key: 'tshirt', label: 'T-shirt size', type: 'select' as const, showInDirectory: false, options: ['S', 'M', 'L', 'XL'] },
  {
    key: 'gifts',
    label: 'Spiritual gifts',
    type: 'multiselect' as const,
    showInDirectory: false,
    options: ['Teaching', 'Hospitality', 'Mercy', 'Service'],
  },
  { key: 'invited_by', label: 'Invited by', type: 'person' as const, showInDirectory: false, options: [] },
];
for (const [i, d] of defs.entries())
  await db
    .insert(fieldDef)
    .values({ ...d, communityId, position: i })
    .onConflictDoNothing();

const ids: Record<string, string> = {};
for (const [first, last, h, role, status, email, phone, groups] of P) {
  const [ex] = email
    ? await db.select().from(person).where(eq(person.email, email))
    : await db
        .select()
        .from(person)
        .where(and(eq(person.firstName, first), eq(person.lastName, last)));
  const custom = role === 'adult' && status === 'member' ? { childcare_cleared: first.length % 2 === 0, baptized: true, tshirt: 'M' } : {};
  const p =
    ex ??
    (
      await db
        .insert(person)
        .values({
          communityId,
          firstName: first,
          lastName: last,
          email: email || null,
          phone: phone || null,
          status,
          custom,
          birthday: '1988-03-14',
        })
        .returning()
    )[0]!;
  ids[first] = p.id;
  if (h >= 0) await db.insert(householdMember).values({ householdId: hhIds[h]!, personId: p.id, role }).onConflictDoNothing();
  for (const g of groups)
    await db
      .insert(groupMember)
      .values({ groupId: groupIds.get(g)!, personId: p.id })
      .onConflictDoNothing();
}
const [hasNote] = await db.select().from(note).where(eq(note.personId, ids.Grace!));
if (!hasNote)
  await db.insert(note).values([
    {
      communityId,
      personId: ids.Grace!,
      authorId: ids.Tom!,
      body: 'Asked about leading the new D-Group in spring. Wants to talk after Christmas.',
      visibility: 'leaders',
    },
    { communityId, personId: ids.Grace!, authorId: ids.Carmen!, body: 'Welcomed the Ahmeds, offered rides.', visibility: 'community' },
  ]);
console.log(`Sample data ready: ${P.length} people, ${HH.length} households.`);
await kernel.stop();
