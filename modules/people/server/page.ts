import type { ModuleContext } from '@hct/kernel-sdk';
import { fullName } from './lib.ts';

/** The people shown on the page: active and attending, grouped by household. */
async function load(ctx: ModuleContext) {
  const [people, households] = await Promise.all([ctx.directory.listPeople({ limit: 5000 }), ctx.directory.listHouseholds()]);
  const byId = new Map(people.map((p) => [p.id, p] as const));
  const homes = households.map((h) => ({ h, members: h.members.filter((m) => byId.has(m.personId)) })).filter((x) => x.members.length > 0);
  return { people, byId, homes };
}

/** "42 people, 15 households" */
export const directorySubtitle = (people: number, households: number) =>
  `${people} ${people === 1 ? 'person' : 'people'}, ${households} ${households === 1 ? 'household' : 'households'}`;

/** One Directory button. Idempotent: the sweep and every change to a person or household call it. */
export async function syncDirectoryPage(ctx: ModuleContext): Promise<void> {
  const { people, homes } = await load(ctx);
  await ctx.page.publish({
    key: 'directory',
    kind: 'directory',
    title: 'Directory',
    subtitle: directorySubtitle(people.length, homes.length),
    section: 'always',
  });
}

/**
 * Names and households for anyone who may open the bubble. Phone and email go only to members: a visitor never gets
 * contact details, even when the house church switches the Directory to Anyone.
 */
export async function directoryView(ctx: ModuleContext, member: boolean) {
  const { people, byId, homes } = await load(ctx);
  const person = (id: string, role: 'adult' | 'child' | null) => {
    const p = byId.get(id)!;
    return { id, name: fullName(p), role, phone: member ? p.phone : null, email: member ? p.email : null };
  };
  const inHome = new Set(homes.flatMap((x) => x.members.map((m) => m.personId)));
  return {
    contact: member,
    households: homes
      .map(({ h, members }) => ({
        id: h.id,
        name: h.name,
        address: member ? h.address : null,
        members: members.map((m) => person(m.personId, m.role)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    alone: people
      .filter((p) => !inHome.has(p.id))
      .map((p) => person(p.id, null))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
